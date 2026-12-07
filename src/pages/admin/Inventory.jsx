import { useEffect, useState } from 'react';
import { Boxes, PackagePlus, PackageMinus, ClipboardCheck } from 'lucide-react';
import { api } from '../../api';
import { useToast } from '../../context';
import { money, dateTime, num } from '../../lib/format';
import { PageHeader, Loading, Empty, Modal, Field } from '../../components/ui';

const MODES = {
  receive: { label: 'Receive stock', icon: PackagePlus, hint: 'Add delivered or produced quantity.' },
  loss: { label: 'Record loss', icon: PackageMinus, hint: 'Damaged, expired or used up.' },
  count: { label: 'Stock count', icon: ClipboardCheck, hint: 'Set the actual counted quantity.' },
};

export default function Inventory() {
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [history, setHistory] = useState([]);
  const [tab, setTab] = useState('stock');
  const [adjust, setAdjust] = useState(null);

  const load = () => {
    api.get('/items').then((all) => setItems(all.filter((i) => i.track_stock))).catch((e) => toast(e.message, 'error'));
    api.get('/stock-adjustments').then(setHistory).catch(() => {});
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const value = (items || []).reduce((s, i) => s + Math.max(0, i.stock) * i.cost, 0);
  const low = (items || []).filter((i) => i.stock <= i.low_stock);

  async function save() {
    try {
      await api.post(`/items/${adjust.item.id}/adjust`, { mode: adjust.mode, quantity: Number(adjust.qty), reason: adjust.reason || adjust.mode, note: adjust.note });
      toast('Stock updated');
      setAdjust(null); load();
    } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Inventory" subtitle={items ? `${items.length} tracked items · stock value ${money(value)} · ${low.length} low` : ''} />
      <div className="mb-4 flex gap-1 rounded-lg bg-white p-1 ring-1 ring-slate-200 w-fit">
        {[['stock', 'Stock levels'], ['history', 'History']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${tab === k ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>{l}</button>
        ))}
      </div>
      <div className="card overflow-hidden">
        {tab === 'stock' ? (!items ? <Loading /> : items.length === 0 ? (
          <Empty icon={Boxes} title="No items track stock">Turn on “Track stock” when editing an item.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Item</th><th className="text-right">In stock</th><th className="text-right">Alert at</th><th className="text-right">Value</th><th /></tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td className="font-medium">{i.name}</td>
                    <td className={`text-right tabular-nums ${i.stock <= i.low_stock ? 'font-bold text-red-600' : ''}`}>{num(i.stock)}</td>
                    <td className="text-right tabular-nums text-slate-500">{num(i.low_stock)}</td>
                    <td className="text-right tabular-nums text-slate-500">{money(Math.max(0, i.stock) * i.cost)}</td>
                    <td className="text-right">
                      <div className="flex justify-end gap-1">
                        {Object.entries(MODES).map(([m, d]) => (
                          <button key={m} title={d.label} aria-label={d.label} onClick={() => setAdjust({ item: i, mode: m, qty: '', note: '' })} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"><d.icon size={16} /></button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )) : history.length === 0 ? <Empty icon={Boxes} title="No adjustments yet" /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Date</th><th>Item</th><th>Reason</th><th>Note</th><th>By</th><th className="text-right">Change</th></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="whitespace-nowrap text-slate-500">{dateTime(h.created_at)}</td>
                    <td>{h.item_name}</td>
                    <td className="capitalize">{h.reason}</td>
                    <td className="text-slate-500">{h.note || '—'}</td>
                    <td>{h.employee_name}</td>
                    <td className={`text-right font-semibold tabular-nums ${h.change < 0 ? 'text-red-600' : 'text-brand-700'}`}>{h.change > 0 ? '+' : ''}{num(h.change)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {adjust && (
        <Modal title={`${MODES[adjust.mode].label} · ${adjust.item.name}`} size="sm" onClose={() => setAdjust(null)} footer={
          <button className="btn-primary" disabled={adjust.qty === ''} onClick={save}>Save</button>
        }>
          <p className="mb-3 text-sm text-slate-500">{MODES[adjust.mode].hint} Currently {num(adjust.item.stock)} in stock.</p>
          <Field label={adjust.mode === 'count' ? 'Counted quantity' : 'Quantity'}>
            <input className="input" type="number" step="any" min="0" autoFocus value={adjust.qty} onChange={(e) => setAdjust({ ...adjust, qty: e.target.value })} />
          </Field>
          <Field label="Note" className="mt-3"><input className="input" value={adjust.note} onChange={(e) => setAdjust({ ...adjust, note: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}
