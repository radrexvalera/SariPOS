import { useEffect, useState } from 'react';
import { Plus, Tags, Trash2 } from 'lucide-react';
import { api } from '../../api';
import { useToast } from '../../context';
import { PageHeader, Loading, Empty, Modal, Field, ColorPicker } from '../../components/ui';

export default function Categories() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = () => api.get('/categories').then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    try {
      if (editing.id) await api.put(`/categories/${editing.id}`, editing); else await api.post('/categories', editing);
      setEditing(null); load(); toast('Category saved');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!confirm(`Delete “${editing.name}”? Its items will become uncategorized.`)) return;
    await api.del(`/categories/${editing.id}`);
    setEditing(null); load();
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Categories" subtitle="Group items into tabs on the register" actions={
        <button className="btn-primary" onClick={() => setEditing({ name: '', color: '#64748b', sort: (list?.length || 0) + 1 })}><Plus size={16} /> Add category</button>
      } />
      <div className="card overflow-hidden">
        {!list ? <Loading /> : list.length === 0 ? <Empty icon={Tags} title="No categories yet" /> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Items</th><th>Order</th></tr></thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="cursor-pointer" onClick={() => setEditing(c)}>
                  <td><span className="mr-3 inline-block h-3 w-3 rounded-full align-middle" style={{ background: c.color }} />{c.name}</td>
                  <td className="text-slate-500">{c.item_count}</td>
                  <td className="text-slate-500">{c.sort}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && (
        <Modal title={editing.id ? 'Edit category' : 'New category'} size="sm" onClose={() => setEditing(null)} footer={
          <>
            {editing.id && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Delete</button>}
            <button className="btn-primary" onClick={save}>Save</button>
          </>
        }>
          <div className="space-y-4">
            <Field label="Name"><input className="input" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="Display order"><input className="input" type="number" value={editing.sort} onChange={(e) => setEditing({ ...editing, sort: e.target.value })} /></Field>
            <div><span className="label">Color</span><ColorPicker value={editing.color} onChange={(color) => setEditing({ ...editing, color })} /></div>
          </div>
        </Modal>
      )}
    </div>
  );
}
