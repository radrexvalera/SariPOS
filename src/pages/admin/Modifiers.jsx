import { useEffect, useState } from 'react';
import { Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { api } from '../../api';
import { useToast } from '../../context';
import { money } from '../../lib/format';
import { PageHeader, Loading, Empty, Modal, Field, Toggle } from '../../components/ui';

export default function Modifiers() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = () => api.get('/modifiers').then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setOpt = (i, k, v) => setEditing({ ...editing, options: editing.options.map((o, j) => (j === i ? { ...o, [k]: v } : o)) });

  async function save() {
    try {
      if (editing.id) await api.put(`/modifiers/${editing.id}`, editing); else await api.post('/modifiers', editing);
      setEditing(null); load(); toast('Modifier saved');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!confirm(`Delete “${editing.name}”?`)) return;
    await api.del(`/modifiers/${editing.id}`);
    setEditing(null); load();
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Modifiers" subtitle="Options like milk type, add-ons, sugar level or toppings" actions={
        <button className="btn-primary" onClick={() => setEditing({ name: '', required: false, multiple: true, options: [{ name: '', price: 0 }] })}><Plus size={16} /> Add modifier</button>
      } />
      <div className="card overflow-hidden">
        {!list ? <Loading /> : list.length === 0 ? <Empty icon={SlidersHorizontal} title="No modifiers yet">Create a modifier, then attach it to items.</Empty> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Options</th><th>Rules</th></tr></thead>
            <tbody>
              {list.map((g) => (
                <tr key={g.id} className="cursor-pointer" onClick={() => setEditing(g)}>
                  <td className="font-medium">{g.name}</td>
                  <td className="text-slate-500">{g.options.map((o) => o.name + (o.price ? ` (+${money(o.price)})` : '')).join(', ')}</td>
                  <td className="whitespace-nowrap text-slate-500">{g.required ? 'Required' : 'Optional'} · {g.multiple ? 'Many' : 'One'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && (
        <Modal title={editing.id ? 'Edit modifier' : 'New modifier'} onClose={() => setEditing(null)} footer={
          <>
            {editing.id && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Delete</button>}
            <button className="btn-primary" onClick={save}>Save</button>
          </>
        }>
          <Field label="Name"><input className="input" autoFocus placeholder="e.g. Milk options" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
          <div className="mt-4 space-y-1">
            <Toggle checked={editing.required} onChange={(v) => setEditing({ ...editing, required: v })} label="Required" hint="The cashier must pick at least one option." />
            <Toggle checked={editing.multiple} onChange={(v) => setEditing({ ...editing, multiple: v })} label="Allow multiple" hint="Off means only one option can be chosen." />
          </div>
          <p className="label mt-5">Options</p>
          <div className="space-y-2">
            {editing.options.map((o, i) => (
              <div key={i} className="grid grid-cols-[1fr_120px_32px] gap-2">
                <input className="input" placeholder="Option name" value={o.name} onChange={(e) => setOpt(i, 'name', e.target.value)} />
                <input className="input" type="number" step="any" placeholder="Price" value={o.price} onChange={(e) => setOpt(i, 'price', e.target.value)} />
                <button className="rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setEditing({ ...editing, options: editing.options.filter((_, j) => j !== i) })} aria-label="Remove option"><X size={16} className="mx-auto" /></button>
              </div>
            ))}
          </div>
          <button className="btn-ghost btn-sm mt-2" onClick={() => setEditing({ ...editing, options: [...editing.options, { name: '', price: 0 }] })}><Plus size={14} /> Add option</button>
        </Modal>
      )}
    </div>
  );
}
