import { useEffect, useState } from 'react';
import { Printer, RotateCcw, Receipt as ReceiptIcon, Search } from 'lucide-react';
import { api, qs } from '../../api';
import { useAuth, useToast } from '../../context';
import { money, dateTime, dayKey, rangeToIso } from '../../lib/format';
import { PageHeader, DateRange, Loading, Empty, Modal, Toggle, Spinner } from '../../components/ui';
import { usePrinter } from '../../lib/printer';
import Receipt from '../../components/Receipt';

export default function Receipts() {
  const { settings, can } = useAuth();
  const [range, setRange] = useState({ from: dayKey(), to: dayKey() });
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [selected, setSelected] = useState(null);
  const [refunding, setRefunding] = useState(false);
  const { printReceipt, portal } = usePrinter();
  const toast = useToast();

  const load = () => {
    setList(null);
    api.get('/sales' + qs({ ...rangeToIso(range.from, range.to), q })).then(setList).catch((e) => toast(e.message, 'error'));
  };
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [range, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (id) => api.get(`/sales/${id}`).then(setSelected).catch((e) => toast(e.message, 'error'));
  const total = (list || []).reduce((s, r) => s + r.total, 0);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Receipts" subtitle={list ? `${list.filter((r) => r.kind === 'sale').length} sales · net ${money(total)}` : ''} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <DateRange value={range} onChange={setRange} />
        <div className="relative min-w-48 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Receipt # or customer" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {list?.offline && (
        <p className="mb-3 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-900">No signal: showing only the sales made on this phone in the last 3 days.</p>
      )}
      <div className="card overflow-hidden">
        {!list ? <Loading /> : list.length === 0 ? <Empty icon={ReceiptIcon} title="No receipts in this period" /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Receipt</th><th>Time</th><th>Cashier</th><th>Customer</th><th>Payment</th><th className="text-right">Total</th></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} onClick={() => open(r.id)} className="cursor-pointer">
                    <td className="font-medium">
                      #{r.receipt_no}
                      {r.kind === 'refund' && <span className="badge ml-2 bg-red-100 text-red-700">Refund</span>}
                      {r.refund_count > 0 && <span className="badge ml-2 bg-amber-100 text-amber-800">Refunded</span>}
                      {r.pending && <span className="badge ml-2 bg-sky-100 text-sky-800">Not uploaded yet</span>}
                    </td>
                    <td className="whitespace-nowrap text-slate-500">{dateTime(r.created_at)}</td>
                    <td>{r.employee_name}</td>
                    <td className="text-slate-500">{r.customer_name || '—'}</td>
                    <td>{r.payment_type}{r.order_type && <span className="text-slate-400"> · {r.order_type}</span>}</td>
                    <td className={`text-right font-semibold tabular-nums ${r.total < 0 ? 'text-red-600' : ''}`}>{money(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && !refunding && (
        <Modal title={`${selected.kind === 'refund' ? 'Refund' : 'Receipt'} #${selected.receipt_no}`} onClose={() => setSelected(null)} footer={
          <>
            {selected.kind === 'sale' && can('manager') && selected.items.some((i) => i.qty > i.refunded_qty) && (
              <button className="btn-secondary mr-auto text-red-600" onClick={() => setRefunding(true)}><RotateCcw size={16} /> Refund</button>
            )}
            <button className="btn-primary" onClick={() => printReceipt(selected).then(() => toast('Sent to printer')).catch(() => {})}><Printer size={16} /> Print</button>
          </>
        }>
          <div className="rounded-lg bg-slate-50 py-4"><Receipt sale={selected} settings={settings} /></div>
          {selected.refunds?.length > 0 && (
            <div className="mt-3 text-sm">
              <p className="label">Refunds</p>
              {selected.refunds.map((r) => (
                <button key={r.id} onClick={() => open(r.id)} className="block text-brand-700 hover:underline">#{r.receipt_no} · {money(r.total)} · {dateTime(r.created_at)}</button>
              ))}
            </div>
          )}
        </Modal>
      )}
      {selected && refunding && (
        <RefundDialog sale={selected} onClose={() => setRefunding(false)} onDone={(refund) => { setRefunding(false); setSelected(refund); load(); toast('Refund recorded'); }} />
      )}
      {portal}
    </div>
  );
}

function RefundDialog({ sale, onClose, onDone }) {
  const [qty, setQty] = useState(() => Object.fromEntries(sale.items.map((i) => [i.id, 0])));
  const [restock, setRestock] = useState(true);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const refundable = sale.items.filter((i) => i.qty > i.refunded_qty);
  const any = Object.values(qty).some((q) => q > 0);

  async function submit() {
    setBusy(true);
    try {
      onDone(await api.post(`/sales/${sale.id}/refund`, {
        lines: Object.entries(qty).filter(([, q]) => q > 0).map(([id, q]) => ({ sale_item_id: id, qty: q })), restock, reason,
      }));
    } catch (e) { toast(e.message, 'error'); setBusy(false); }
  }

  return (
    <Modal title={`Refund #${sale.receipt_no}`} onClose={onClose} footer={
      <>
        <button className="btn-secondary mr-auto" onClick={() => setQty(Object.fromEntries(refundable.map((i) => [i.id, i.qty - i.refunded_qty])))}>Select all</button>
        <button className="btn-danger" disabled={!any || busy} onClick={submit}>{busy ? <Spinner /> : 'Refund'}</button>
      </>
    }>
      <ul className="divide-y divide-slate-100">
        {refundable.map((i) => {
          const max = i.qty - i.refunded_qty;
          return (
            <li key={i.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{i.name}{i.variant_name ? ` · ${i.variant_name}` : ''}</p>
                <p className="text-xs text-slate-500">{money(i.unit_price)} · {max} refundable</p>
              </div>
              <select className="input w-20" value={qty[i.id]} onChange={(e) => setQty({ ...qty, [i.id]: Number(e.target.value) })}>
                {Array.from({ length: max + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 space-y-3">
        <Toggle checked={restock} onChange={setRestock} label="Return items to stock" hint="Only affects items that track stock." />
        <input className="input" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="text-xs text-slate-500">The refund is paid out with the original payment method ({sale.payment_type}). Discounts and tax are refunded in proportion.</p>
      </div>
    </Modal>
  );
}
