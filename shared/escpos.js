// ESC/POS receipt builder shared by the server and the browser.
// A "doc" is a list of simple ops; encode() turns it into printer bytes.
//   { t: 'text', s, align: 'left'|'center'|'right', bold, size: 'normal'|'tall'|'big' }
//   { t: 'lr', l, r, bold }      left text + right-aligned value on one line
//   { t: 'rule' }                dashed line
//   { t: 'feed', n }
import { showTax, taxLabel } from './settings.js';

const ESC = 0x1b, GS = 0x1d;

/** Cheap thermal printers only know ASCII-ish code pages: map what we can, drop the rest. */
export function sanitize(s) {
  return String(s ?? '')
    .replace(/₱/g, 'P').replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e\n]/g, '?');
}

export const columns = (paper) => (Number(paper) === 80 ? 48 : 32);

function wrap(text, width) {
  const out = [];
  for (const raw of sanitize(text).split('\n')) {
    const indent = raw.match(/^ */)[0];
    const w = Math.max(8, width - indent.length);
    let line = '';
    for (const word of raw.trim().split(' ')) {
      if (!line.length) line = word;
      else if (line.length + 1 + word.length <= w) line += ' ' + word;
      else { out.push(indent + line); line = word; }
      while (line.length > w) { out.push(indent + line.slice(0, w)); line = line.slice(w); }
    }
    out.push(indent + line);
  }
  return out;
}

/** Encode a doc into ESC/POS bytes. */
export function encode(doc, { paper = 58, cut = true, drawer = false } = {}) {
  const cols = columns(paper);
  const bytes = [ESC, 0x40, ESC, 0x74, 0x00]; // init, code page PC437
  if (drawer) bytes.push(ESC, 0x70, 0x00, 0x19, 0xfa); // kick cash drawer (pin 2)
  const str = (s) => { for (const ch of s) bytes.push(ch.charCodeAt(0)); };
  const line = (s) => { str(s); bytes.push(0x0a); };
  const align = (a) => bytes.push(ESC, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0);
  const bold = (on) => bytes.push(ESC, 0x45, on ? 1 : 0);
  const size = (sz) => bytes.push(GS, 0x21, sz === 'big' ? 0x11 : sz === 'tall' ? 0x01 : 0x00);

  for (const op of doc) {
    if (op.t === 'text') {
      align(op.align); bold(op.bold); size(op.size);
      for (const l of wrap(op.s, op.size === 'big' ? Math.floor(cols / 2) : cols)) line(l);
      size('normal'); bold(false); align('left');
    } else if (op.t === 'lr') {
      bold(op.bold);
      const r = sanitize(op.r);
      const lines = wrap(op.l, cols);
      const last = lines.pop();
      for (const l of lines) line(l);
      if (last.length + 1 + r.length <= cols) line(last + ' '.repeat(cols - last.length - r.length) + r);
      else { line(last); line(' '.repeat(Math.max(0, cols - r.length)) + r); }
      bold(false);
    } else if (op.t === 'rule') {
      line('-'.repeat(cols));
    } else if (op.t === 'feed') {
      for (let i = 0; i < (op.n || 1); i++) bytes.push(0x0a);
    }
  }
  bytes.push(0x0a, 0x0a, 0x0a);
  if (cut) bytes.push(GS, 0x56, 0x42, 0x00); // feed & partial cut (ignored by printers without a cutter)
  return Uint8Array.from(bytes);
}

/* ---------- Document builders ---------- */

const money = (n, cur) => {
  const v = Number(n || 0);
  return `${v < 0 ? '-' : ''}${cur ?? ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function header(settings) {
  const doc = [{ t: 'text', s: settings.store_name, align: 'center', bold: true, size: 'tall' }];
  for (const s of [settings.address, settings.phone, settings.tin && `TIN: ${settings.tin}`, settings.receipt_header]) {
    if (s) doc.push({ t: 'text', s, align: 'center' });
  }
  return doc;
}

export function receiptDoc(sale, settings) {
  const cur = settings.currency;
  const refund = sale.kind === 'refund';
  const doc = header(settings);
  doc.push({ t: 'rule' });
  if (refund) doc.push({ t: 'text', s: '*** REFUND ***', align: 'center', bold: true });
  doc.push({ t: 'lr', l: `${refund ? 'Refund' : 'Receipt'} #${sale.receipt_no}`, r: sale.order_type || '' });
  doc.push({ t: 'text', s: when(sale.created_at) });
  doc.push({ t: 'text', s: `Cashier: ${sale.employee_name || ''}` });
  if (sale.customer_name) doc.push({ t: 'text', s: `Customer: ${sale.customer_name}` });
  doc.push({ t: 'rule' });
  for (const i of sale.items) {
    const qty = Math.abs(i.qty);
    doc.push({ t: 'lr', l: `${qty} ${i.name}${i.variant_name ? ` (${i.variant_name})` : ''}`, r: money(i.line_total) });
    for (const m of i.modifiers || []) doc.push({ t: 'text', s: `  + ${m.name}${m.price ? ` ${money(m.price)}` : ''}` });
    if (i.note) doc.push({ t: 'text', s: `  "${i.note}"` });
    if (qty > 1) doc.push({ t: 'text', s: `  @ ${money(i.unit_price)}` });
  }
  doc.push({ t: 'rule' });
  doc.push({ t: 'lr', l: 'Subtotal', r: money(sale.subtotal, cur) });
  for (const d of sale.discounts || []) doc.push({ t: 'lr', l: d.name, r: money(-d.amount, cur) });
  if (!sale.discounts?.length && sale.discount_total) doc.push({ t: 'lr', l: 'Discounts', r: money(-sale.discount_total, cur) });
  if (showTax(settings, sale.tax_total)) doc.push({ t: 'lr', l: taxLabel(settings), r: money(sale.tax_total, cur) });
  doc.push({ t: 'text', s: `TOTAL ${money(sale.total, cur)}`, align: 'right', bold: true, size: 'tall' });
  doc.push({ t: 'lr', l: sale.payment_type, r: money(sale.amount_paid, cur) });
  if (sale.change_due > 0) doc.push({ t: 'lr', l: 'Change', r: money(sale.change_due, cur) });
  if (sale.points_earned > 0) doc.push({ t: 'lr', l: 'Points earned', r: String(sale.points_earned) });
  if (sale.note) doc.push({ t: 'text', s: `Note: ${sale.note}` });
  doc.push({ t: 'rule' });
  if (settings.receipt_footer) doc.push({ t: 'text', s: settings.receipt_footer, align: 'center' });
  return doc;
}

export function shiftDoc(shift, settings) {
  const cur = settings.currency;
  const doc = header(settings);
  doc.push({ t: 'text', s: 'SHIFT REPORT', align: 'center', bold: true });
  doc.push({ t: 'rule' });
  doc.push({ t: 'lr', l: 'Opened', r: when(shift.opened_at) });
  doc.push({ t: 'lr', l: 'By', r: shift.opened_by_name || '' });
  if (shift.closed_at) {
    doc.push({ t: 'lr', l: 'Closed', r: when(shift.closed_at) });
    doc.push({ t: 'lr', l: 'By', r: shift.closed_by_name || '' });
  }
  doc.push({ t: 'rule' });
  doc.push({ t: 'lr', l: 'Gross sales', r: money(shift.totals.gross, cur) });
  doc.push({ t: 'lr', l: 'Refunds', r: money(-shift.totals.refunds, cur) });
  doc.push({ t: 'lr', l: 'Discounts', r: money(-shift.totals.discounts, cur) });
  doc.push({ t: 'lr', l: 'Net sales', r: money(shift.totals.net, cur), bold: true });
  if (showTax(settings, shift.totals.taxes)) doc.push({ t: 'lr', l: settings.tax_name || 'Taxes', r: money(shift.totals.taxes, cur) });
  doc.push({ t: 'lr', l: 'Receipts', r: String(shift.totals.receipts) });
  doc.push({ t: 'rule' });
  for (const p of shift.payments) doc.push({ t: 'lr', l: p.payment_type, r: money(p.sales + p.refunds, cur) });
  doc.push({ t: 'rule' });
  const expected = shift.closed_at && shift.expected_cash != null ? shift.expected_cash : shift.expected;
  doc.push({ t: 'lr', l: 'Starting cash', r: money(shift.opening_cash, cur) });
  doc.push({ t: 'lr', l: 'Cash sales', r: money(shift.cash_sales, cur) });
  doc.push({ t: 'lr', l: 'Cash refunds', r: money(shift.cash_refunds, cur) });
  doc.push({ t: 'lr', l: 'Paid in', r: money(shift.cash_in, cur) });
  doc.push({ t: 'lr', l: 'Paid out', r: money(-shift.cash_out, cur) });
  doc.push({ t: 'lr', l: 'Expected cash', r: money(expected, cur), bold: true });
  if (shift.actual_cash != null) {
    doc.push({ t: 'lr', l: 'Actual cash', r: money(shift.actual_cash, cur), bold: true });
    doc.push({ t: 'lr', l: 'Difference', r: money(shift.actual_cash - expected, cur), bold: true });
  }
  return doc;
}

export function testDoc(settings, paper) {
  const cols = columns(paper);
  return [
    { t: 'text', s: settings.store_name || 'SarapPOS', align: 'center', bold: true, size: 'tall' },
    { t: 'text', s: 'Printer test', align: 'center' },
    { t: 'rule' },
    { t: 'text', s: `Paper: ${paper}mm (${cols} characters per line)` },
    { t: 'text', s: '1234567890'.repeat(5).slice(0, cols) },
    { t: 'lr', l: 'Left aligned', r: 'Right' },
    { t: 'text', s: 'Bold text', bold: true },
    { t: 'text', s: 'BIG', size: 'big', align: 'center' },
    { t: 'rule' },
    { t: 'text', s: `Printed ${when(new Date().toISOString())}`, align: 'center' },
    { t: 'text', s: 'If this looks right, you are ready to sell!', align: 'center' },
  ];
}
