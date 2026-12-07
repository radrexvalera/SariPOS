import { showTax } from '../../shared/settings.js';
import { money, dateTime } from '../lib/format';

export function ShiftReport({ shift, settings }) {
  const row = (l, r, bold) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: bold ? 700 : 400 }}><span>{l}</span><span>{r}</span></div>
  );
  const diff = shift.actual_cash != null ? shift.actual_cash - shift.expected : null;
  return (
    <div style={{ width: '72mm', margin: '0 auto', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, color: '#000' }}>
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 14 }}>{settings.store_name}</div>
      <div style={{ textAlign: 'center' }}>SHIFT REPORT</div>
      <hr />
      {row('Opened', dateTime(shift.opened_at))}
      {row('By', shift.opened_by_name)}
      {shift.closed_at && row('Closed', dateTime(shift.closed_at))}
      {shift.closed_at && row('By', shift.closed_by_name)}
      <hr />
      {row('Gross sales', money(shift.totals.gross))}
      {row('Refunds', money(-shift.totals.refunds))}
      {row('Discounts', money(-(shift.totals.discounts)))}
      {row('Net sales', money(shift.totals.net), true)}
      {showTax(settings, shift.totals.taxes) && row(settings.tax_name || 'Taxes', money(shift.totals.taxes))}
      {row('Receipts', shift.totals.receipts)}
      <hr />
      {shift.payments.map((p) => row(p.payment_type, money(p.sales + p.refunds)))}
      <hr />
      {row('Starting cash', money(shift.opening_cash))}
      {row('Cash sales', money(shift.cash_sales))}
      {row('Cash refunds', money(shift.cash_refunds))}
      {row('Paid in', money(shift.cash_in))}
      {row('Paid out', money(-shift.cash_out))}
      {row('Expected cash', money(shift.expected), true)}
      {shift.actual_cash != null && row('Actual cash', money(shift.actual_cash), true)}
      {diff != null && row('Difference', money(diff), true)}
    </div>
  );
}
