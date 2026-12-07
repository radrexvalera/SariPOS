import { showTax, taxLabel } from '../../shared/settings.js';
import { money, dateTime } from '../lib/format';

/** Thermal-printer style receipt (58/80mm friendly). */
export default function Receipt({ sale, settings }) {
  const refund = sale.kind === 'refund';
  return (
    <div style={{ width: '72mm', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12, lineHeight: 1.35, color: '#000', margin: '0 auto' }}>
      <div style={{ textAlign: 'center', marginBottom: 6 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>{settings.store_name}</div>
        {settings.address && <div>{settings.address}</div>}
        {settings.phone && <div>{settings.phone}</div>}
        {settings.tin && <div>TIN: {settings.tin}</div>}
        {settings.receipt_header && <div style={{ marginTop: 4, whiteSpace: 'pre-line' }}>{settings.receipt_header}</div>}
      </div>
      <Rule />
      {refund && <div style={{ textAlign: 'center', fontWeight: 700 }}>*** REFUND ***</div>}
      <Row l={`${refund ? 'Refund' : 'Receipt'} #${sale.receipt_no}`} r={sale.order_type || ''} />
      <div>{dateTime(sale.created_at)}</div>
      <div>Cashier: {sale.employee_name}</div>
      {sale.customer_name && <div>Customer: {sale.customer_name}</div>}
      <Rule />
      {sale.items.map((i) => (
        <div key={i.id} style={{ marginBottom: 3 }}>
          <Row l={`${Math.abs(i.qty)} × ${i.name}${i.variant_name ? ` (${i.variant_name})` : ''}`} r={money(i.line_total, false)} />
          {i.modifiers?.map((m) => <div key={m.id} style={{ paddingLeft: 12 }}>+ {m.name}{m.price ? ` ${money(m.price, false)}` : ''}</div>)}
          {i.note && <div style={{ paddingLeft: 12, fontStyle: 'italic' }}>“{i.note}”</div>}
          {Math.abs(i.qty) > 1 && <div style={{ paddingLeft: 12 }}>@ {money(i.unit_price, false)}</div>}
        </div>
      ))}
      <Rule />
      <Row l="Subtotal" r={money(sale.subtotal)} />
      {sale.discounts?.map((d) => <Row key={d.id} l={`Discount: ${d.name}`} r={`-${money(d.amount)}`} />)}
      {!sale.discounts?.length && sale.discount_total !== 0 && <Row l="Discounts" r={money(-sale.discount_total)} />}
      {showTax(settings, sale.tax_total) && <Row l={taxLabel(settings)} r={money(sale.tax_total)} />}
      <Row l={<b style={{ fontSize: 14 }}>TOTAL</b>} r={<b style={{ fontSize: 14 }}>{money(sale.total)}</b>} />
      <Row l={sale.payment_type} r={money(sale.amount_paid)} />
      {sale.change_due > 0 && <Row l="Change" r={money(sale.change_due)} />}
      {sale.points_earned > 0 && <Row l="Points earned" r={sale.points_earned} />}
      {sale.note && <div style={{ marginTop: 4 }}>Note: {sale.note}</div>}
      <Rule />
      <div style={{ textAlign: 'center', whiteSpace: 'pre-line' }}>{settings.receipt_footer}</div>
    </div>
  );
}

const Row = ({ l, r }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
    <span>{l}</span><span style={{ whiteSpace: 'nowrap' }}>{r}</span>
  </div>
);
const Rule = () => <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />;
