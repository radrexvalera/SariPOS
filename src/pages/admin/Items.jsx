import { useEffect, useMemo, useState } from 'react';
import { Plus, Package, Trash2, Search, ImagePlus, X, Download } from 'lucide-react';
import { api } from '../../api';
import { useToast } from '../../context';
import { money, downloadCsv } from '../../lib/format';
import { PageHeader, Loading, Empty, Modal, Field, Toggle, ColorPicker, Spinner } from '../../components/ui';

const blank = { name: '', category_id: '', price: '', cost: '', sku: '', barcode: '', color: '#64748b', image: null, track_stock: false, stock: '', low_stock: '', active: true, variants: [], modifier_group_ids: [] };

/** Resize an uploaded image to a small square-ish JPEG data URL. */
function readImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 320 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = img.width * s; c.height = img.height * s;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.82));
      URL.revokeObjectURL(img.src);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

export default function Items() {
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [cats, setCats] = useState([]);
  const [groups, setGroups] = useState([]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [editing, setEditing] = useState(null);

  const load = () => api.get('/items').then(setItems).catch((e) => toast(e.message, 'error'));
  useEffect(() => {
    load();
    api.get('/categories').then(setCats);
    api.get('/modifiers').then(setGroups);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const catName = Object.fromEntries(cats.map((c) => [c.id, c.name]));
  const list = useMemo(() => (items || []).filter((i) => (!cat || String(i.category_id) === cat) && (!q || i.name.toLowerCase().includes(q.toLowerCase()) || i.sku === q || i.barcode === q)), [items, q, cat]);

  function exportCsv() {
    downloadCsv('items.csv', [['Name', 'Category', 'Variant', 'Price', 'Cost', 'SKU', 'Barcode', 'Stock'],
      ...(items || []).flatMap((i) => (i.variants.length ? i.variants.map((v) => [i.name, catName[i.category_id] || '', v.name, v.price, v.cost, v.sku || '', '', i.track_stock ? i.stock : ''])
        : [[i.name, catName[i.category_id] || '', '', i.price, i.cost, i.sku || '', i.barcode || '', i.track_stock ? i.stock : '']]))]);
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Items" subtitle="Your menu or product list" actions={
        <>
          <button className="btn-secondary" onClick={exportCsv}><Download size={16} /> Export</button>
          <button className="btn-primary" onClick={() => setEditing(blank)}><Plus size={16} /> Add item</button>
        </>
      } />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative min-w-56 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">All categories</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div className="card overflow-hidden">
        {!items ? <Loading /> : list.length === 0 ? (
          <Empty icon={Package} title={items.length ? 'No items match' : 'No items yet'}>{!items.length && 'Add the products or menu items you sell.'}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Item</th><th>Category</th><th className="text-right">Price</th><th className="text-right">Cost</th><th className="text-right">Margin</th><th className="text-right">Stock</th></tr></thead>
              <tbody>
                {list.map((i) => {
                  const price = i.variants.length ? Math.min(...i.variants.map((v) => v.price)) : i.price;
                  const cost = i.variants.length ? i.variants.find((v) => v.price === price)?.cost : i.cost;
                  return (
                    <tr key={i.id} className="cursor-pointer" onClick={() => setEditing(i)}>
                      <td>
                        <div className="flex items-center gap-3">
                          {i.image ? <img src={i.image} alt="" className="h-9 w-9 rounded-lg object-cover" /> : <span className="h-9 w-9 shrink-0 rounded-lg" style={{ background: i.color }} />}
                          <div>
                            <p className="font-medium">{i.name} {!i.active && <span className="badge ml-1 bg-slate-200 text-slate-600">Hidden</span>}</p>
                            {i.variants.length > 0 && <p className="text-xs text-slate-500">{i.variants.map((v) => v.name).join(' · ')}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="text-slate-500">{catName[i.category_id] || '—'}</td>
                      <td className="text-right tabular-nums">{i.variants.length > 1 && <span className="text-xs text-slate-400">from </span>}{money(price)}</td>
                      <td className="text-right tabular-nums text-slate-500">{money(cost)}</td>
                      <td className="text-right tabular-nums text-slate-500">{price ? `${Math.round(((price - cost) / price) * 100)}%` : '—'}</td>
                      <td className={`text-right tabular-nums ${i.track_stock && i.stock <= i.low_stock ? 'font-semibold text-red-600' : ''}`}>{i.track_stock ? i.stock : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <ItemForm item={editing} cats={cats} groups={groups} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function ItemForm({ item, cats, groups, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ ...blank, ...item, category_id: item.category_id ?? '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const setVariant = (i, k, v) => setF({ ...f, variants: f.variants.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });

  async function save() {
    if (!f.name.trim()) return toast('Item name is required', 'error');
    setBusy(true);
    try {
      const body = { ...f, category_id: f.category_id || null };
      if (item.id) await api.put(`/items/${item.id}`, body); else await api.post('/items', body);
      toast('Item saved');
      onSaved();
    } catch (e) { toast(e.message, 'error'); setBusy(false); }
  }
  async function remove() {
    if (!confirm(`Delete “${item.name}”? Past sales are kept.`)) return;
    await api.del(`/items/${item.id}`);
    toast('Item deleted');
    onSaved();
  }

  return (
    <Modal title={item.id ? 'Edit item' : 'New item'} size="lg" onClose={onClose} footer={
      <>
        {item.id && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Delete</button>}
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save'}</button>
      </>
    }>
      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <div className="space-y-4">
          <Field label="Name"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
          <Field label="Category">
            <select className="input" value={f.category_id} onChange={set('category_id')}>
              <option value="">No category</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
        <div>
          <span className="label">Image</span>
          <label className="relative flex h-[118px] w-[118px] cursor-pointer items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 text-slate-400 hover:border-slate-400" style={!f.image ? { background: f.color + '22' } : undefined}>
            {f.image ? <img src={f.image} alt="" className="h-full w-full object-cover" /> : <ImagePlus />}
            <input type="file" accept="image/*" className="hidden" onChange={async (e) => e.target.files[0] && setF({ ...f, image: await readImage(e.target.files[0]) })} />
          </label>
          {f.image && <button className="mt-1 text-xs text-red-600" onClick={() => setF({ ...f, image: null })}>Remove image</button>}
        </div>
      </div>

      {!f.image && <div className="mt-4"><span className="label">Tile color</span><ColorPicker value={f.color} onChange={set('color')} /></div>}

      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <span className="label mb-0">Sizes / variants</span>
          <button className="btn-ghost btn-sm" onClick={() => setF({ ...f, variants: [...f.variants, { name: '', price: f.price, cost: f.cost, sku: '' }] })}><Plus size={14} /> Add variant</button>
        </div>
        {f.variants.length === 0 ? (
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Price"><input className="input" type="number" step="any" min="0" value={f.price} onChange={set('price')} /></Field>
            <Field label="Cost"><input className="input" type="number" step="any" min="0" value={f.cost} onChange={set('cost')} /></Field>
            <Field label="SKU"><input className="input" value={f.sku || ''} onChange={set('sku')} /></Field>
            <Field label="Barcode"><input className="input" value={f.barcode || ''} onChange={set('barcode')} /></Field>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_100px_100px_100px_32px] gap-2 text-xs font-semibold text-slate-500"><span>Name</span><span>Price</span><span>Cost</span><span>SKU</span><span /></div>
            {f.variants.map((v, i) => (
              <div key={i} className="grid grid-cols-[1fr_100px_100px_100px_32px] gap-2">
                <input className="input" placeholder="e.g. Large" value={v.name} onChange={(e) => setVariant(i, 'name', e.target.value)} />
                <input className="input" type="number" step="any" min="0" value={v.price} onChange={(e) => setVariant(i, 'price', e.target.value)} />
                <input className="input" type="number" step="any" min="0" value={v.cost} onChange={(e) => setVariant(i, 'cost', e.target.value)} />
                <input className="input" value={v.sku || ''} onChange={(e) => setVariant(i, 'sku', e.target.value)} />
                <button className="rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setF({ ...f, variants: f.variants.filter((_, j) => j !== i) })} aria-label="Remove variant"><X size={16} className="mx-auto" /></button>
              </div>
            ))}
          </div>
        )}
      </div>

      {groups.length > 0 && (
        <div className="mt-5">
          <span className="label">Modifiers</span>
          <div className="flex flex-wrap gap-2">
            {groups.map((g) => {
              const on = f.modifier_group_ids.includes(g.id);
              return (
                <button key={g.id} type="button" onClick={() => setF({ ...f, modifier_group_ids: on ? f.modifier_group_ids.filter((x) => x !== g.id) : [...f.modifier_group_ids, g.id] })}
                  className={`rounded-full border-2 px-3 py-1 text-sm font-medium ${on ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-600'}`}>{g.name}</button>
              );
            })}
          </div>
        </div>
      )}

      <div className="mt-5 space-y-3 rounded-xl bg-slate-50 p-4">
        <Toggle checked={f.track_stock} onChange={set('track_stock')} label="Track stock" hint="Decrease stock when sold. Useful for pastries and retail products." />
        {f.track_stock && (
          <div className="grid gap-3 sm:grid-cols-2">
            {!item.id && <Field label="Current stock"><input className="input" type="number" step="any" value={f.stock} onChange={set('stock')} /></Field>}
            <Field label="Low stock alert at"><input className="input" type="number" step="any" min="0" value={f.low_stock} onChange={set('low_stock')} /></Field>
          </div>
        )}
        {item.id && f.track_stock && <p className="text-xs text-slate-500">Current stock: {item.stock}. Use Inventory to receive or count stock.</p>}
        <Toggle checked={f.active} onChange={set('active')} label="Show on register" />
      </div>
    </Modal>
  );
}
