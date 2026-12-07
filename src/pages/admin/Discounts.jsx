import { useEffect, useState } from 'react';
import { Plus, Percent, Trash2, Layers } from 'lucide-react';
import { api } from '../../api';
import { useToast } from '../../context';
import { money } from '../../lib/format';
import { PageHeader, Loading, Empty, Modal, Field, Toggle } from '../../components/ui';

export default function Discounts() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = () => api.get('/discounts').then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    try {
      if (editing.id) await api.put(`/discounts/${editing.id}`, editing); else await api.post('/discounts', editing);
      setEditing(null); load(); toast('Discount saved');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!confirm(`Delete “${editing.name}”?`)) return;
    await api.del(`/discounts/${editing.id}`);
    setEditing(null); load();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 pb-16">
      <Deals />
      <div>
      <PageHeader title="Discounts" subtitle="Chosen by the cashier and applied to the whole ticket" actions={
        <button className="btn-primary" onClick={() => setEditing({ name: '', type: 'percent', value: '', active: true })}><Plus size={16} /> Add discount</button>
      } />
      <div className="card overflow-hidden">
        {!list ? <Loading /> : list.length === 0 ? <Empty icon={Percent} title="No discounts yet" /> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Value</th><th>Status</th></tr></thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id} className="cursor-pointer" onClick={() => setEditing({ ...d, active: !!d.active })}>
                  <td className="font-medium">{d.name}</td>
                  <td>{d.type === 'percent' ? `${d.value}%` : money(d.value)}</td>
                  <td>{d.active ? <span className="badge bg-brand-100 text-brand-800">Active</span> : <span className="badge bg-slate-200 text-slate-600">Off</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      </div>
      {editing && (
        <Modal title={editing.id ? 'Edit discount' : 'New discount'} size="sm" onClose={() => setEditing(null)} footer={
          <>
            {editing.id && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Delete</button>}
            <button className="btn-primary" onClick={save}>Save</button>
          </>
        }>
          <div className="space-y-4">
            <Field label="Name"><input className="input" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Type">
                <select className="input" value={editing.type} onChange={(e) => setEditing({ ...editing, type: e.target.value })}>
                  <option value="percent">Percentage</option>
                  <option value="amount">Fixed amount</option>
                </select>
              </Field>
              <Field label="Value"><input className="input" type="number" step="any" min="0" value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })} /></Field>
            </div>
            <Toggle checked={editing.active} onChange={(v) => setEditing({ ...editing, active: v })} label="Available at the register" />
          </div>
        </Modal>
      )}
    </div>
  );
}

function Deals() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [items, setItems] = useState([]);
  const [cats, setCats] = useState([]);
  const [editing, setEditing] = useState(null);
  const load = () => api.get('/deals').then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => {
    load();
    api.get('/items').then((l) => setItems(l.filter((i) => i.active))).catch(() => {});
    api.get('/categories').then(setCats).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (d) => [
    ...d.category_ids.map((id) => cats.find((c) => c.id === id)?.name).filter(Boolean).map((n) => `All ${n}`),
    ...d.item_ids.map((id) => items.find((i) => i.id === id)?.name).filter(Boolean),
  ];
  const regular = (d) => {
    // The cheapest way the customer could otherwise buy the bundle, for a sanity check.
    const prices = items.filter((i) => d.item_ids.includes(i.id) || d.category_ids.includes(i.category_id)).map((i) => i.price);
    return prices.length ? Math.min(...prices) * d.qty : null;
  };

  async function save() {
    try {
      const body = { ...editing, qty: Number(editing.qty), price: Number(editing.price) };
      if (editing.id) await api.put(`/deals/${editing.id}`, body); else await api.post('/deals', body);
      setEditing(null); load(); toast('Deal saved');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!confirm(`Delete “${editing.name}”?`)) return;
    await api.del(`/deals/${editing.id}`);
    setEditing(null); load();
  }
  const toggleIn = (key, id) => setEditing((e) => ({ ...e, [key]: e[key].includes(id) ? e[key].filter((x) => x !== id) : [...e[key], id] }));
  const covered = (i) => editing.category_ids.includes(i.category_id);

  return (
    <div>
      <PageHeader title="Bundle deals" subtitle="Mix and match, like “any 3 skewers for ₱100”. Applied automatically at the register." actions={
        <button className="btn-primary" onClick={() => setEditing({ name: '', qty: 3, price: '', item_ids: [], category_ids: [], active: true })}><Plus size={16} /> Add deal</button>
      } />
      <div className="card overflow-hidden">
        {!list ? <Loading /> : list.length === 0 ? (
          <Empty icon={Layers} title="No bundle deals">Customers get the bundle price automatically once the ticket has enough eligible items.</Empty>
        ) : (
          <table className="table">
            <thead><tr><th>Deal</th><th>Applies to</th><th>Status</th></tr></thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id} className="cursor-pointer" onClick={() => setEditing({ ...d })}>
                  <td><p className="font-medium">{d.name}</p><p className="text-xs text-slate-500">Any {d.qty} for {money(d.price)}</p></td>
                  <td className="max-w-xs truncate text-sm text-slate-600">{nameOf(d).join(', ') || '—'}</td>
                  <td>{d.active ? <span className="badge bg-brand-100 text-brand-800">Active</span> : <span className="badge bg-slate-200 text-slate-600">Off</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && (
        <Modal title={editing.id ? 'Edit bundle deal' : 'New bundle deal'} onClose={() => setEditing(null)} footer={
          <>
            {editing.id && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Delete</button>}
            <button className="btn-primary" onClick={save}>Save</button>
          </>
        }>
          <div className="space-y-4">
            <Field label="Name (shown on the receipt)"><input className="input" autoFocus placeholder="3 for ₱100" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Number of items"><input className="input" type="number" min="2" step="1" value={editing.qty} onChange={(e) => setEditing({ ...editing, qty: e.target.value })} /></Field>
              <Field label="Bundle price"><input className="input" type="number" min="0" step="any" value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} /></Field>
            </div>
            {cats.length > 0 && (
              <div>
                <p className="label">Whole categories</p>
                <p className="mb-2 text-xs text-slate-500">Every item in these categories counts, including items you add later.</p>
                <div className="flex flex-wrap gap-2">
                  {cats.map((c) => {
                    const on = editing.category_ids.includes(c.id);
                    return <button key={c.id} type="button" onClick={() => toggleIn('category_ids', c.id)}
                      className={`rounded-full border-2 px-3 py-1 text-sm font-medium ${on ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-600'}`}>{c.name}</button>;
                  })}
                </div>
              </div>
            )}
            <div>
              <p className="label">Individual items</p>
              <div className="scroll-thin max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl ring-1 ring-slate-200">
                {items.map((i) => {
                  const viaCat = covered(i);
                  const on = viaCat || editing.item_ids.includes(i.id);
                  return (
                    <label key={i.id} className={`flex items-center gap-3 px-3 py-2 text-sm ${viaCat ? 'text-slate-400' : 'cursor-pointer hover:bg-slate-50'}`}>
                      <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={on} disabled={viaCat} onChange={() => toggleIn('item_ids', i.id)} />
                      <span className="flex-1">{i.name}</span>
                      <span className="tabular-nums text-slate-500">{money(i.price)}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            {editing.price !== '' && regular(editing) != null && regular(editing) <= Number(editing.price) && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                {editing.qty} of the cheapest eligible item already cost {money(regular(editing))}, so the deal won't save anything on those. Set single-item prices above the bundle price ÷ {editing.qty}.
              </p>
            )}
            <Toggle checked={editing.active} onChange={(v) => setEditing({ ...editing, active: v })} label="Active" />
          </div>
        </Modal>
      )}
    </div>
  );
}
