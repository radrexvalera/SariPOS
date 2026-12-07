// Sale and shift math for the register. Pure functions, used by the app and
// the tests. The sale a device builds here is uploaded as-is by sync_sale
// (0011_offline.sql), which checks that the numbers add up the same way:
//   subtotal = sum of round(unit_price × qty, 2)
//   total    = subtotal − discount_total (+ tax when prices exclude tax)
import { applyDeals, dealHints } from './deals.js';
import { taxRate } from './settings.js';

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Totals for a cart: bundle deals first, then ticket discounts on what is left.
 * cart: {lines: [{item_id, unit_price, qty, modifiers}], discount_ids}
 * catalog: {items, deals, discounts}
 */
export function cartTotals(cart, catalog, settings) {
  const lineTotals = cart.lines.map((l) => round2(l.unit_price * l.qty));
  const subtotal = round2(lineTotals.reduce((s, x) => s + x, 0));
  const catOf = Object.fromEntries((catalog?.items || []).map((i) => [i.id, i.category_id]));
  const dealLines = cart.lines.map((l) => ({
    item_id: l.item_id, category_id: catOf[l.item_id] ?? null, qty: l.qty,
    base_price: l.unit_price - (l.modifiers || []).reduce((s, m) => s + (m.price || 0), 0),
  }));
  const deals = applyDeals(dealLines, catalog?.deals).map((d) => ({ ...d, amount: round2(d.amount) }));
  const hints = dealHints(dealLines, catalog?.deals);
  const afterDeals = subtotal - deals.reduce((s, d) => s + d.amount, 0);
  const applied = [...deals, ...(catalog?.discounts || []).filter((d) => (cart.discount_ids || []).includes(d.id))
    .map((d) => ({ ...d, amount: round2(d.type === 'percent' ? afterDeals * d.value / 100 : d.value) }))];
  const discount = round2(Math.min(subtotal, applied.reduce((s, d) => s + d.amount, 0)));
  const net = round2(subtotal - discount);
  const rate = taxRate(settings) / 100;
  const inclusive = settings?.tax_inclusive ?? true;
  const tax = inclusive ? round2(net - net / (1 + rate)) : round2(net * rate);
  const total = inclusive ? net : round2(net + tax);
  return { subtotal, applied, hints, discount, tax, total, count: cart.lines.reduce((s, l) => s + l.qty, 0) };
}

/**
 * The sale record a device keeps and uploads (same fields as the server's get_sale).
 * p: {id, receipt_no, created_at, cart, totals, settings, user, shift_id, payment_type, amount_paid, note}
 */
export function buildSale(p) {
  const { cart, totals, settings } = p;
  const cash = String(p.payment_type || 'Cash').toLowerCase() === 'cash';
  const paid = cash ? round2(Math.max(Number(p.amount_paid ?? totals.total), totals.total)) : totals.total;
  const items = cart.lines.map((l, i) => ({
    id: `${p.id}-${i + 1}`, line_no: i + 1, item_id: l.item_id, variant_id: l.variant_id || null, variant_name: l.variant_name || null,
    name: l.name, modifiers: l.modifiers || [], note: l.note || null, qty: l.qty,
    unit_price: round2(l.unit_price), line_total: round2(l.unit_price * l.qty), refunded_qty: 0,
  }));
  const discounts = totals.applied.map((d) => ({
    id: d.id, ...(d.deal_id ? { deal_id: d.deal_id } : {}), name: d.name, type: d.type, ...(d.value != null ? { value: d.value } : {}), amount: d.amount,
  }));
  const loyalty = Number(settings?.loyalty_percent || 0);
  return {
    id: p.id, receipt_no: p.receipt_no, kind: 'sale', created_at: p.created_at,
    shift_id: p.shift_id || null, employee_id: p.user?.id || null, employee_name: p.user?.name || null,
    customer_id: cart.customer?.id || null, customer_name: cart.customer?.name || null,
    order_type: cart.order_type || null, note: p.note || null, ticket_id: cart.ticket_id || null,
    items, lines: items, discounts,
    subtotal: totals.subtotal, discount_total: totals.discount, tax_total: totals.tax, total: totals.total,
    payment_type: p.payment_type || 'Cash', amount_paid: paid, change_due: round2(paid - totals.total),
    points_earned: cart.customer ? round2(totals.total * loyalty / 100) : 0,
    refunds: [],
  };
}

/** What sync_sale needs from a local sale. */
export const salePayload = (s) => ({
  id: s.id, receipt_no: s.receipt_no, created_at: s.created_at, employee_id: s.employee_id, shift_id: s.shift_id,
  customer_id: s.customer_id, order_type: s.order_type, note: s.note, ticket_id: s.ticket_id,
  lines: s.items.map((l) => ({ item_id: l.item_id, variant_id: l.variant_id, variant_name: l.variant_name, name: l.name, modifiers: l.modifiers, note: l.note, qty: l.qty, unit_price: l.unit_price })),
  discounts: s.discounts, subtotal: s.subtotal, discount_total: s.discount_total, tax_total: s.tax_total, total: s.total,
  payment_type: s.payment_type, amount_paid: s.amount_paid,
});

/**
 * A device's shift summary, worked out from what the device recorded
 * (same fields as the server's shift_summary).
 * shift: {id, opened_at, opening_cash, opened_by_name, baseline?}
 *   baseline: totals already on the server when this device took over a shift
 *   opened before offline mode (the same fields, added on top).
 * sales: sales and refunds of this shift; movements: cash in/out of this shift.
 */
export function shiftSummary(shift, sales = [], movements = []) {
  const b = shift.baseline || {};
  const isCash = (s) => String(s.payment_type).toLowerCase() === 'cash';
  const sum = (list, f) => round2(list.reduce((t, x) => t + Number(f(x) || 0), 0));
  const saleRows = sales.filter((s) => s.kind !== 'refund');
  const refundRows = sales.filter((s) => s.kind === 'refund');
  const pay = {};
  for (const p of b.payments || []) pay[p.payment_type] = { ...p };
  for (const s of sales) {
    const p = pay[s.payment_type] || (pay[s.payment_type] = { payment_type: s.payment_type, sales: 0, refunds: 0, count: 0 });
    if (s.kind === 'refund') p.refunds = round2(p.refunds + s.total); else p.sales = round2(p.sales + s.total);
    p.count += 1;
  }
  const cash_sales = round2((b.cash_sales || 0) + sum(saleRows.filter(isCash), (s) => s.total));
  const cash_refunds = round2((b.cash_refunds || 0) + sum(refundRows.filter(isCash), (s) => s.total));
  const cash_in = round2((b.cash_in || 0) + sum(movements.filter((m) => m.type === 'in'), (m) => m.amount));
  const cash_out = round2((b.cash_out || 0) + sum(movements.filter((m) => m.type === 'out'), (m) => m.amount));
  const bt = b.totals || {};
  return {
    id: shift.id, opened_at: shift.opened_at, opened_by_name: shift.opened_by_name || null, closed_at: shift.closed_at || null,
    opening_cash: Number(shift.opening_cash || 0), actual_cash: shift.actual_cash ?? null, notes: shift.notes || null,
    payments: Object.values(pay).sort((x, y) => x.payment_type.localeCompare(y.payment_type)),
    movements: [...(b.movements || []), ...movements],
    cash_sales, cash_refunds, cash_in, cash_out,
    expected: round2(Number(shift.opening_cash || 0) + cash_sales + cash_refunds + cash_in - cash_out),
    totals: {
      gross: round2((bt.gross || 0) + sum(saleRows, (s) => s.subtotal)),
      refunds: round2((bt.refunds || 0) - sum(refundRows, (s) => s.total)),
      discounts: round2((bt.discounts || 0) + sum(sales, (s) => s.discount_total)),
      taxes: round2((bt.taxes || 0) + sum(sales, (s) => s.tax_total)),
      net: round2((bt.net || 0) + sum(sales, (s) => s.total)),
      receipts: (bt.receipts || 0) + saleRows.length,
    },
  };
}
