import { useEffect, useState } from 'react';
import { Plus, Users, Trash2, Search } from 'lucide-react';
import { api } from '../../api';
import { useAuth, useToast } from '../../context';
import { money, date, num } from '../../lib/format';
import { PageHeader, Loading, Empty, Modal, Field } from '../../components/ui';

export default function Customers() {
  const toast = useToast();
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = () => api.get(`/customers?q=${encodeURIComponent(q)}`).then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    try {
      if (editing.id) await api.put(`/customers/${editing.id}`, editing); else await api.post('/customers', editing);
      setEditing(null); load(); toast('Customer saved');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!confirm(`Delete “${editing.name}”? Their past receipts are kept.`)) return;
    try { await api.del(`/customers/${editing.id}`); setEditing(null); load(); } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Customers" actions={<button className="btn-primary" onClick={() => setEditing({ name: '', phone: '', email: '', notes: '' })}><Plus size={16} /> Add customer</button>} />
      <div className="relative mb-4">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input className="input pl-9" placeholder="Search name, phone or email" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="card overflow-hidden">
        {!list ? <Loading /> : list.length === 0 ? <Empty icon={Users} title="No customers" /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Name</th><th>Contact</th><th className="text-right">Visits</th><th className="text-right">Total spent</th><th className="text-right">Points</th><th>Last visit</th></tr></thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} className="cursor-pointer" onClick={() => setEditing(c)}>
                    <td className="font-medium">{c.name}</td>
                    <td className="text-slate-500">{[c.phone, c.email].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="text-right tabular-nums">{c.visits}</td>
                    <td className="text-right tabular-nums">{money(c.total_spent)}</td>
                    <td className="text-right tabular-nums">{num(c.points)}</td>
                    <td className="text-slate-500">{date(c.last_visit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && (
        <Modal title={editing.id ? 'Edit customer' : 'New customer'} size="sm" onClose={() => setEditing(null)} footer={
          <>
            {editing.id && can('manager') && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Delete</button>}
            <button className="btn-primary" onClick={save}>Save</button>
          </>
        }>
          <div className="space-y-3">
            <Field label="Name"><input className="input" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="Phone"><input className="input" value={editing.phone || ''} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} /></Field>
            <Field label="Email"><input className="input" type="email" value={editing.email || ''} onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></Field>
            <Field label="Notes"><textarea className="input" rows={3} value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
