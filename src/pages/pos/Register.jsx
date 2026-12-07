import { useEffect, useMemo, useRef, useState } from 'react';
import { usePrinter } from '../../lib/printer';
import { useOutletContext } from 'react-router-dom';
import {
  Menu, Search, UserPlus, User, Percent, Trash2, Minus, Plus, ClipboardList, Save, X, Printer, Check, Package, Wallet,
} from 'lucide-react';
import { api } from '../../api';
import { useAuth, useToast } from '../../context';
import { money } from '../../lib/format';
import { applyDeals, dealHints } from '../../../shared/deals.js';
import { Modal, Field, Loading, Spinner, Empty } from '../../components/ui';

const CART_KEY = 'saripos_cart';
const emptyCart = () => ({ lines: [], discount_ids: [], customer: null, order_type: null, ticket_id: null, ticket_name: '' });
const lineKey = (l) => [l.item_id, l.variant_id || '', [...l.modifier_ids].sort().join('.'), l.note || ''].join('|');

// Mirrors priceCart on the server: bundle deals first, then ticket discounts on what is left.
export function cartTotals(cart, catalog, settings) {
  const subtotal = cart.lines.reduce((s, l) => s + l.unit_price * l.qty, 0);
  const catOf = Object.fromEntries((catalog?.items || []).map((i) => [i.id, i.category_id]));
  const dealLines = cart.lines.map((l) => ({
    item_id: l.item_id, category_id: catOf[l.item_id] ?? null, qty: l.qty,
    base_price: l.unit_price - (l.modifiers || []).reduce((s, m) => s + (m.price || 0), 0),
  }));
  const deals = applyDeals(dealLines, catalog?.deals);
  const hints = dealHints(dealLines, catalog?.deals);
  const afterDeals = subtotal - deals.reduce((s, d) => s + d.amount, 0);
  const applied = [...deals, ...(catalog?.discounts || []).filter((d) => cart.discount_ids.includes(d.id))
    .map((d) => ({ ...d, amount: d.type === 'percent' ? afterDeals * d.value / 100 : d.value }))];
  const discount = Math.min(subtotal, applied.reduce((s, d) => s + d.amount, 0));
  const net = subtotal - discount;
  const rate = Number(settings.tax_rate || 0) / 100;
  const tax = settings.tax_inclusive ? net - net / (1 + rate) : net * rate;
  const total = settings.tax_inclusive ? net : net + tax;
  return { subtotal, applied, hints, discount, tax, total: Math.round(total * 100) / 100, count: cart.lines.reduce((s, l) => s + l.qty, 0) };
}

export default function Register() {
  const { settings } = useAuth();
  const toast = useToast();
  const { openMenu } = useOutletContext();
  const [catalog, setCatalog] = useState(null);
  const [shift, setShift] = useState(undefined);
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState(() => {
    try { return { ...emptyCart(), ...JSON.parse(localStorage.getItem(CART_KEY)) }; } catch { return emptyCart(); }
  });
  const [dialog, setDialog] = useState(null); // { type, ...data }
  const [showCart, setShowCart] = useState(false); // mobile
  const searchRef = useRef(null);

  useEffect(() => {
    api.get('/catalog').then(setCatalog).catch((e) => toast(e.message, 'error'));
    api.get('/shifts/current').then(setShift).catch(() => setShift(null));
  }, [toast]);
  useEffect(() => { localStorage.setItem(CART_KEY, JSON.stringify(cart)); }, [cart]);

  const totals = useMemo(() => cartTotals(cart, catalog, settings), [cart, catalog, settings]);
  const groupsById = useMemo(() => Object.fromEntries((catalog?.modifier_groups || []).map((g) => [g.id, g])), [catalog]);

  const inCart = useMemo(() => {
    const m = {};
    for (const l of cart.lines) m[l.item_id] = (m[l.item_id] || 0) + l.qty;
    return m;
  }, [cart.lines]);

  const visible = useMemo(() => {
    if (!catalog) return [];
    const q = search.trim().toLowerCase();
    return catalog.items.filter((i) => (category === 'all' || i.category_id === category)
      && (!q || i.name.toLowerCase().includes(q) || i.sku?.toLowerCase() === q || i.barcode === q));
  }, [catalog, category, search]);

  function addLine(line) {
    setCart((c) => {
      const key = lineKey(line);
      const existing = c.lines.find((l) => lineKey(l) === key);
      const lines = existing
        ? c.lines.map((l) => (l === existing ? { ...l, qty: l.qty + line.qty } : l))
        : [...c.lines, { ...line, key: crypto.randomUUID?.() || String(Math.random()) }];
      return { ...c, lines };
    });
  }

  function tapItem(item) {
    if (item.track_stock && item.stock <= 0) toast(`${item.name} is out of stock`, 'error');
    if (item.variants.length || item.modifier_group_ids.length) return setDialog({ type: 'options', item });
    addLine({ item_id: item.id, variant_id: null, modifier_ids: [], modifiers: [], name: item.name, variant_name: null, unit_price: item.price, qty: 1, note: '' });
  }

  function onSearchKey(e) {
    // Barcode scanners type the code then press Enter.
    if (e.key !== 'Enter' || !catalog) return;
    const q = search.trim();
    const hit = catalog.items.find((i) => i.barcode === q || i.sku === q) || (visible.length === 1 ? visible[0] : null);
    if (hit) { tapItem(hit); setSearch(''); }
  }

  /** Takes one off the most recently added line of this item. */
  function removeOne(item) {
    setCart((c) => {
      const idx = c.lines.findLastIndex((l) => l.item_id === item.id);
      if (idx < 0) return c;
      const l = c.lines[idx];
      const lines = l.qty > 1 ? c.lines.map((x, i) => (i === idx ? { ...x, qty: x.qty - 1 } : x)) : c.lines.filter((_, i) => i !== idx);
      return { ...c, lines };
    });
  }

  const updateLine = (key, patch) => setCart((c) => ({ ...c, lines: c.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const removeLine = (key) => setCart((c) => ({ ...c, lines: c.lines.filter((l) => l.key !== key) }));
  const clearCart = () => { setCart(emptyCart()); setShowCart(false); };

  async function saveTicket(name) {
    try {
      const { ticket_id, ticket_name, ...data } = cart;
      await api.post('/tickets', { id: ticket_id, name, data });
      toast(`Ticket “${name}” saved`);
      clearCart();
      setDialog(null);
    } catch (e) { toast(e.message, 'error'); }
  }

  if (!catalog || shift === undefined) return <Loading />;
  const needShift = settings.require_shift && !shift;

  const cartPanel = (
    <CartPanel cart={cart} setCart={setCart} totals={totals} settings={settings} groupsById={groupsById}
      onEditLine={(l) => setDialog({ type: 'line', line: l })} onRemove={removeLine} onClear={clearCart}
      onCustomer={() => setDialog({ type: 'customer' })} onDiscount={() => setDialog({ type: 'discount' })}
      onTickets={() => setDialog({ type: 'tickets' })}
      onSave={() => (cart.ticket_name ? saveTicket(cart.ticket_name) : setDialog({ type: 'save' }))}
      onCharge={() => setDialog({ type: 'pay' })} onCloseMobile={() => setShowCart(false)} disabled={needShift} />
  );

  return (
    <div className="flex h-full">
      {/* Left: items */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2.5">
          <button onClick={openMenu} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Menu"><Menu size={20} /></button>
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input ref={searchRef} className="input pl-9" placeholder="Search items or scan barcode" value={search}
              onChange={(e) => setSearch(e.target.value)} onKeyDown={onSearchKey} />
          </div>
        </div>
        <div className="scroll-thin flex gap-2 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">
          <CatTab active={category === 'all'} onClick={() => setCategory('all')} color="#0f172a">All items</CatTab>
          {catalog.categories.map((c) => (
            <CatTab key={c.id} active={category === c.id} onClick={() => setCategory(c.id)} color={c.color}>{c.name}</CatTab>
          ))}
        </div>

        {needShift ? (
          <OpenShiftPanel onOpened={setShift} />
        ) : (
          <div className="scroll-thin flex-1 overflow-y-auto p-3">
            {visible.length === 0 ? (
              <Empty icon={Package} title={catalog.items.length ? 'No items match' : 'No items yet'}>
                {catalog.items.length ? 'Try a different search or category.' : 'Add your menu in Back office → Items.'}
              </Empty>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(130px,1fr))] sm:gap-2.5">
                {visible.map((i) => <ItemTile key={i.id} item={i} inCart={inCart[i.id]} onAdd={() => tapItem(i)} onRemove={() => removeOne(i)} />)}
              </div>
            )}
          </div>
        )}

        {/* Mobile cart bar */}
        <button onClick={() => setShowCart(true)} disabled={!cart.lines.length}
          className="m-2 flex items-center justify-between rounded-xl bg-brand-600 px-5 py-3.5 font-semibold text-white disabled:bg-slate-300 lg:hidden">
          <span>{totals.count} item{totals.count === 1 ? '' : 's'}</span>
          <span>View ticket · {money(totals.total)}</span>
        </button>
      </section>

      {/* Right: ticket */}
      <aside className="hidden w-[380px] shrink-0 border-l border-slate-200 bg-white lg:flex">{cartPanel}</aside>
      {showCart && <div className="fixed inset-0 z-40 flex bg-white lg:hidden">{cartPanel}</div>}

      {dialog?.type === 'options' && (
        <ItemOptionsDialog item={dialog.item} groupsById={groupsById} onClose={() => setDialog(null)}
          onAdd={(line) => { addLine(line); setDialog(null); }} />
      )}
      {dialog?.type === 'line' && (
        <LineDialog line={dialog.line} onClose={() => setDialog(null)}
          onSave={(patch) => { updateLine(dialog.line.key, patch); setDialog(null); }}
          onRemove={() => { removeLine(dialog.line.key); setDialog(null); }} />
      )}
      {dialog?.type === 'discount' && (
        <DiscountDialog discounts={catalog.discounts} selected={cart.discount_ids} onClose={() => setDialog(null)}
          onChange={(ids) => setCart((c) => ({ ...c, discount_ids: ids }))} />
      )}
      {dialog?.type === 'customer' && (
        <CustomerDialog current={cart.customer} onClose={() => setDialog(null)}
          onSelect={(cu) => { setCart((c) => ({ ...c, customer: cu })); setDialog(null); }} />
      )}
      {dialog?.type === 'tickets' && (
        <TicketsDialog onClose={() => setDialog(null)} hasCart={cart.lines.length > 0}
          onOpen={(t) => { setCart({ ...emptyCart(), ...t.data, ticket_id: t.id, ticket_name: t.name }); setDialog(null); }} />
      )}
      {dialog?.type === 'save' && <SaveTicketDialog onClose={() => setDialog(null)} onSave={saveTicket} />}
      {dialog?.type === 'pay' && (
        <PaymentDialog cart={cart} totals={totals} settings={settings} onClose={() => setDialog(null)}
          onPaid={(sale) => {
            clearCart();
            setDialog({ type: 'done', sale });
            // Refresh stock levels.
            api.get('/catalog').then(setCatalog).catch(() => {});
          }} />
      )}
      {dialog?.type === 'done' && <DoneDialog sale={dialog.sale} onClose={() => { setDialog(null); searchRef.current?.focus(); }} />}
    </div>
  );
}

function CatTab({ active, onClick, color, children }) {
  return (
    <button onClick={onClick} style={active ? { background: color, borderColor: color } : { borderColor: color }}
      className={`shrink-0 rounded-full border-2 px-4 py-1.5 text-sm font-semibold transition ${active ? 'text-white' : 'bg-white text-slate-700'}`}>
      {children}
    </button>
  );
}

function ItemTile({ item, inCart, onAdd, onRemove }) {
  const from = item.variants.length ? Math.min(...item.variants.map((v) => v.price)) : item.price;
  const out = item.track_stock && item.stock <= 0;
  return (
    <div className={`relative flex flex-col overflow-hidden rounded-xl bg-white shadow-sm ring-1 ${inCart ? 'ring-2 ring-brand-600' : 'ring-slate-200 hover:ring-slate-300'}`}>
      <button onClick={onAdd} className="flex flex-1 flex-col text-left transition active:scale-[0.97]">
      {item.image ? (
        <img src={item.image} alt="" className="aspect-[3/2] w-full object-cover sm:aspect-[4/3]" />
      ) : (
        <div className="flex aspect-[3/2] w-full items-center justify-center text-2xl font-bold text-white/90 sm:aspect-[4/3] sm:text-3xl" style={{ background: item.color }}>
          {item.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
        </div>
      )}
      <div className="flex flex-1 flex-col p-2 sm:p-2.5">
        <span className="line-clamp-2 text-[13px] font-semibold leading-tight text-slate-800 sm:text-sm">{item.name}</span>
        <span className="mt-auto pt-1 text-sm tabular-nums text-slate-500">{item.variants.length > 1 ? 'from ' : ''}{money(from)}</span>
        {item.track_stock && <span className={`text-xs ${out ? 'font-semibold text-red-600' : item.stock <= item.low_stock ? 'text-amber-600' : 'text-slate-400'}`}>{out ? 'Out of stock' : `${item.stock} in stock`}</span>}
      </div>
      </button>
      {inCart > 0 ? (
        <div className="flex h-10 items-stretch border-t border-brand-100 bg-brand-50">
          <button onClick={onRemove} className="flex flex-1 items-center justify-center text-brand-800 active:bg-brand-100" aria-label={`One less ${item.name}`}><Minus size={18} strokeWidth={2.5} /></button>
          <span className="flex min-w-8 items-center justify-center text-base font-bold tabular-nums text-brand-800" aria-live="polite">{inCart}</span>
          <button onClick={onAdd} className="flex flex-1 items-center justify-center text-brand-800 active:bg-brand-100" aria-label={`One more ${item.name}`}><Plus size={18} strokeWidth={2.5} /></button>
        </div>
      ) : (
        <button onClick={onAdd} className="flex h-10 items-center justify-center border-t border-slate-100 text-slate-500 active:bg-slate-100" aria-label={`Add ${item.name}`}><Plus size={18} strokeWidth={2.5} /></button>
      )}
    </div>
  );
}

function CartPanel({ cart, setCart, totals, settings, onEditLine, onRemove, onClear, onCustomer, onDiscount, onTickets, onSave, onCharge, onCloseMobile, disabled }) {
  return (
    <div className="flex w-full flex-col">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5">
        <button onClick={onCloseMobile} className="rounded-lg p-1.5 hover:bg-slate-100 lg:hidden" aria-label="Back"><X size={20} /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-slate-900">{cart.ticket_name || 'Current ticket'}</p>
          <p className="text-xs text-slate-500">{totals.count} item{totals.count === 1 ? '' : 's'}</p>
        </div>
        <button onClick={onTickets} className="btn-ghost btn-sm" title="Open tickets"><ClipboardList size={16} /> Tickets</button>
        {cart.lines.length > 0 && <button onClick={onClear} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Clear ticket" aria-label="Clear ticket"><Trash2 size={16} /></button>}
      </div>

      <div className="flex gap-2 border-b border-slate-200 px-4 py-2">
        {settings.order_types?.length > 0 && (
          <select className="input py-1.5" value={cart.order_type || ''} onChange={(e) => setCart((c) => ({ ...c, order_type: e.target.value || null }))}>
            <option value="">Order type…</option>
            {settings.order_types.map((o) => <option key={o}>{o}</option>)}
          </select>
        )}
        <button onClick={onCustomer} className={`btn-secondary btn-sm shrink-0 ${cart.customer ? 'ring-brand-500 text-brand-700' : ''}`}>
          {cart.customer ? <><User size={15} /> <span className="max-w-24 truncate">{cart.customer.name}</span></> : <><UserPlus size={15} /> Customer</>}
        </button>
      </div>

      <div className="scroll-thin flex-1 overflow-y-auto">
        {cart.lines.length === 0 ? (
          <p className="px-6 py-16 text-center text-sm text-slate-400">Tap an item to add it to the ticket.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {cart.lines.map((l) => (
              <li key={l.key} className="group flex items-start gap-2 px-4 py-2.5 hover:bg-slate-50">
                <button onClick={() => onEditLine(l)} className="min-w-0 flex-1 text-left">
                  <p className="text-sm font-medium text-slate-800">{l.name}{l.variant_name && <span className="text-slate-500"> · {l.variant_name}</span>}</p>
                  {l.modifiers.length > 0 && <p className="text-xs text-slate-500">{l.modifiers.map((m) => m.name).join(', ')}</p>}
                  {l.note && <p className="text-xs italic text-amber-700">“{l.note}”</p>}
                  <p className="text-xs text-slate-400">{money(l.unit_price)} each</p>
                </button>
                <div className="flex items-center gap-1">
                  <button onClick={() => (l.qty > 1 ? setCart((c) => ({ ...c, lines: c.lines.map((x) => (x.key === l.key ? { ...x, qty: x.qty - 1 } : x)) })) : onRemove(l.key))}
                    className="rounded-md p-1 text-slate-500 ring-1 ring-slate-200 hover:bg-white" aria-label="Decrease"><Minus size={14} /></button>
                  <span className="w-7 text-center text-sm font-semibold tabular-nums">{l.qty}</span>
                  <button onClick={() => setCart((c) => ({ ...c, lines: c.lines.map((x) => (x.key === l.key ? { ...x, qty: x.qty + 1 } : x)) }))}
                    className="rounded-md p-1 text-slate-500 ring-1 ring-slate-200 hover:bg-white" aria-label="Increase"><Plus size={14} /></button>
                </div>
                <span className="w-20 text-right text-sm font-semibold tabular-nums">{money(l.unit_price * l.qty)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-slate-200 px-4 py-3 text-sm">
        <Line l="Subtotal" r={money(totals.subtotal)} />
        {totals.hints.map((h) => (
          <p key={h.id} className="mb-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800">Add {h.need} more for “{h.name}”</p>
        ))}
        {totals.applied.map((d) => (
          <Line key={d.id} l={<span className="text-brand-700">{d.name}{d.type === 'percent' ? ` (${d.value}%)` : ''}</span>} r={<span className="text-brand-700">-{money(d.amount)}</span>} />
        ))}
        {settings.tax_rate > 0 && <Line l={<span className="text-slate-500">{settings.tax_name} {settings.tax_rate}%{settings.tax_inclusive ? ' (included)' : ''}</span>} r={<span className="text-slate-500">{money(totals.tax)}</span>} />}
        <div className="mt-1 flex items-baseline justify-between">
          <span className="text-base font-bold">Total</span>
          <span className="text-2xl font-bold tabular-nums">{money(totals.total)}</span>
        </div>
        <div className="mt-3 grid grid-cols-[auto_auto_1fr] gap-2">
          <button onClick={onDiscount} disabled={!cart.lines.length} className="btn-secondary px-3" title="Discounts" aria-label="Discounts"><Percent size={18} /></button>
          <button onClick={onSave} disabled={!cart.lines.length} className="btn-secondary" title="Save as open ticket"><Save size={18} /> Save</button>
          <button onClick={onCharge} disabled={!cart.lines.length || disabled} className="btn-primary py-3 text-base">Charge {money(totals.total)}</button>
        </div>
      </div>
    </div>
  );
}

const Line = ({ l, r }) => <div className="flex justify-between py-0.5"><span>{l}</span><span className="tabular-nums">{r}</span></div>;

function ItemOptionsDialog({ item, groupsById, onClose, onAdd }) {
  const [variantId, setVariantId] = useState(item.variants[0]?.id ?? null);
  const [mods, setMods] = useState([]);
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const groups = item.modifier_group_ids.map((id) => groupsById[id]).filter(Boolean);
  const variant = item.variants.find((v) => v.id === variantId);
  const allOpts = groups.flatMap((g) => g.options);
  const chosen = allOpts.filter((o) => mods.includes(o.id));
  const unit = (variant ? variant.price : item.price) + chosen.reduce((s, o) => s + o.price, 0);
  const missing = groups.filter((g) => g.required && !g.options.some((o) => mods.includes(o.id)));

  function toggle(g, o) {
    setMods((m) => {
      if (m.includes(o.id)) return m.filter((x) => x !== o.id);
      const without = g.multiple ? m : m.filter((x) => !g.options.some((go) => go.id === x));
      return [...without, o.id];
    });
  }

  return (
    <Modal title={item.name} onClose={onClose} footer={
      <>
        <div className="mr-auto flex items-center gap-2">
          <button className="btn-secondary px-3" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease"><Minus size={16} /></button>
          <span className="w-8 text-center font-semibold">{qty}</span>
          <button className="btn-secondary px-3" onClick={() => setQty((q) => q + 1)} aria-label="Increase"><Plus size={16} /></button>
        </div>
        <button className="btn-primary" disabled={missing.length > 0} onClick={() => onAdd({
          item_id: item.id, variant_id: variant?.id ?? null, variant_name: variant?.name ?? null, name: item.name,
          modifier_ids: chosen.map((o) => o.id), modifiers: chosen.map(({ id, name, price }) => ({ id, name, price })),
          unit_price: unit, qty, note: note.trim(),
        })}>Add · {money(unit * qty)}</button>
      </>
    }>
      {item.variants.length > 0 && (
        <div className="mb-5">
          <p className="label">Size / variant</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {item.variants.map((v) => (
              <button key={v.id} onClick={() => setVariantId(v.id)}
                className={`rounded-xl border-2 px-3 py-3 text-left transition ${variantId === v.id ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:border-slate-300'}`}>
                <span className="block text-sm font-semibold">{v.name}</span>
                <span className="text-sm text-slate-500">{money(v.price)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.id} className="mb-5">
          <p className="label">{g.name} {g.required ? <span className="text-red-600">· required</span> : <span className="font-normal normal-case">· {g.multiple ? 'choose any' : 'choose one'}</span>}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {g.options.map((o) => {
              const on = mods.includes(o.id);
              return (
                <button key={o.id} onClick={() => toggle(g, o)}
                  className={`flex items-center justify-between rounded-xl border-2 px-3 py-2.5 text-left text-sm transition ${on ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:border-slate-300'}`}>
                  <span className="font-medium leading-tight">{o.name}</span>
                  <span className="ml-2 shrink-0 whitespace-nowrap text-xs text-slate-500">{o.price ? `+${money(o.price)}` : ''}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <Field label="Note (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. less ice, extra hot" /></Field>
    </Modal>
  );
}

function LineDialog({ line, onClose, onSave, onRemove }) {
  const [qty, setQty] = useState(line.qty);
  const [note, setNote] = useState(line.note || '');
  return (
    <Modal title={line.name + (line.variant_name ? ` · ${line.variant_name}` : '')} size="sm" onClose={onClose} footer={
      <>
        <button className="btn-ghost mr-auto text-red-600" onClick={onRemove}><Trash2 size={16} /> Remove</button>
        <button className="btn-primary" onClick={() => onSave({ qty: Math.max(1, Number(qty) || 1), note: note.trim() })}>Save</button>
      </>
    }>
      <Field label="Quantity">
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" onClick={() => setQty((q) => Math.max(1, Number(q) - 1))} aria-label="Decrease"><Minus size={16} /></button>
          <input className="input text-center" type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
          <button className="btn-secondary px-3" onClick={() => setQty((q) => Number(q) + 1)} aria-label="Increase"><Plus size={16} /></button>
        </div>
      </Field>
      <Field label="Note" className="mt-4"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

function DiscountDialog({ discounts, selected, onChange, onClose }) {
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <Modal title="Discounts" size="sm" onClose={onClose} footer={<button className="btn-primary" onClick={onClose}>Done</button>}>
      {discounts.length === 0 ? <p className="text-sm text-slate-500">No discounts yet. Create them in Back office → Discounts.</p> : (
        <div className="space-y-2">
          {discounts.map((d) => {
            const on = selected.includes(d.id);
            return (
              <button key={d.id} onClick={() => toggle(d.id)}
                className={`flex w-full items-center justify-between rounded-xl border-2 px-4 py-3 text-left ${on ? 'border-brand-600 bg-brand-50' : 'border-slate-200'}`}>
                <span className="font-medium">{d.name}</span>
                <span className="flex items-center gap-2 text-sm text-slate-500">{d.type === 'percent' ? `${d.value}%` : money(d.value)} {on && <Check size={16} className="text-brand-600" />}</span>
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

function CustomerDialog({ current, onSelect, onClose }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', email: '' });
  const toast = useToast();
  useEffect(() => {
    const t = setTimeout(() => api.get(`/customers?q=${encodeURIComponent(q)}`).then(setList).catch(() => setList([])), 200);
    return () => clearTimeout(t);
  }, [q]);

  async function create(e) {
    e.preventDefault();
    try { onSelect(await api.post('/customers', form)); } catch (err) { toast(err.message, 'error'); }
  }

  return (
    <Modal title={creating ? 'New customer' : 'Customer'} onClose={onClose} footer={
      creating ? <><button className="btn-secondary" onClick={() => setCreating(false)}>Back</button><button form="new-cust" className="btn-primary">Add customer</button></>
        : <>{current && <button className="btn-ghost mr-auto text-red-600" onClick={() => onSelect(null)}>Remove from ticket</button>}<button className="btn-primary" onClick={() => setCreating(true)}><UserPlus size={16} /> New customer</button></>
    }>
      {creating ? (
        <form id="new-cust" onSubmit={create} className="space-y-3">
          <Field label="Name"><input className="input" required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Phone"><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Email"><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        </form>
      ) : (
        <>
          <input className="input mb-3" placeholder="Search name, phone or email" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          {!list ? <Loading /> : list.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No customers found.</p> : (
            <ul className="divide-y divide-slate-100">
              {list.map((c) => (
                <li key={c.id}>
                  <button onClick={() => onSelect(c)} className="flex w-full items-center justify-between px-1 py-2.5 text-left hover:bg-slate-50">
                    <span><span className="block font-medium">{c.name}</span><span className="text-xs text-slate-500">{c.phone || c.email || '—'}</span></span>
                    <span className="text-xs text-slate-500">{c.points > 0 ? `${c.points} pts · ` : ''}{c.visits} visits</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}

function TicketsDialog({ onOpen, onClose, hasCart }) {
  const [list, setList] = useState(null);
  const toast = useToast();
  const load = () => api.get('/tickets').then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title="Open tickets" onClose={onClose}>
      {hasCart && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Opening a ticket replaces the current one. Save the current ticket first if you need it.</p>}
      {!list ? <Loading /> : list.length === 0 ? <Empty icon={ClipboardList} title="No open tickets">Use “Save” to park an order, e.g. for a table or a customer who pays later.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {list.map((t) => {
            const total = t.data.lines.reduce((s, l) => s + l.unit_price * l.qty, 0);
            return (
              <li key={t.id} className="flex items-center gap-3 py-2.5">
                <button onClick={() => onOpen(t)} className="min-w-0 flex-1 text-left">
                  <span className="block font-semibold">{t.name}</span>
                  <span className="text-xs text-slate-500">{t.data.lines.length} lines · {money(total)} · {t.employee_name} · {new Date(t.updated_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                </button>
                <button onClick={async () => { await api.del(`/tickets/${t.id}`); load(); }} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="Delete ticket"><Trash2 size={16} /></button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

function SaveTicketDialog({ onSave, onClose }) {
  const [name, setName] = useState('');
  return (
    <Modal title="Save ticket" size="sm" onClose={onClose} footer={<button className="btn-primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>Save</button>}>
      <Field label="Ticket name" hint="e.g. Table 4, or the customer's name"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && onSave(name.trim())} /></Field>
    </Modal>
  );
}

function PaymentDialog({ cart, totals, settings, onClose, onPaid }) {
  const types = settings.payment_types?.length ? settings.payment_types : ['Cash'];
  const [type, setType] = useState(types[0]);
  const [tendered, setTendered] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const isCash = type.toLowerCase() === 'cash';
  const paid = isCash ? Number(tendered || totals.total) : totals.total;
  const change = paid - totals.total;
  const quick = [...new Set([totals.total, ...[20, 50, 100, 200, 500, 1000].map((b) => Math.ceil(totals.total / b) * b)])].filter((v) => v >= totals.total).sort((a, b) => a - b).slice(0, 5);

  async function pay() {
    setBusy(true);
    try {
      const sale = await api.post('/sales', {
        lines: cart.lines.map((l) => ({ item_id: l.item_id, variant_id: l.variant_id, modifier_ids: l.modifier_ids, qty: l.qty, note: l.note })),
        discount_ids: cart.discount_ids, customer_id: cart.customer?.id, order_type: cart.order_type,
        payment_type: type, amount_paid: paid, note, ticket_id: cart.ticket_id,
      });
      onPaid(sale);
    } catch (e) { toast(e.message, 'error'); setBusy(false); }
  }

  return (
    <Modal title="Payment" onClose={onClose} footer={
      <button className="btn-primary w-full py-3 text-base" disabled={busy || change < -0.001} onClick={pay}>
        {busy ? <Spinner /> : <>Complete sale {isCash && change > 0 ? `· Change ${money(change)}` : ''}</>}
      </button>
    }>
      <div className="mb-5 text-center">
        <p className="text-sm text-slate-500">Total due</p>
        <p className="text-4xl font-bold tabular-nums text-slate-900">{money(totals.total)}</p>
      </div>
      <p className="label">Payment method</p>
      <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {types.map((t) => (
          <button key={t} onClick={() => setType(t)} className={`rounded-xl border-2 py-3 text-sm font-semibold ${type === t ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-600'}`}>{t}</button>
        ))}
      </div>
      {isCash && (
        <>
          <Field label="Cash received">
            <input className="input py-3 text-center text-xl font-semibold" type="number" inputMode="decimal" min="0" step="any" placeholder={totals.total.toFixed(2)}
              value={tendered} onChange={(e) => setTendered(e.target.value)} autoFocus />
          </Field>
          <div className="mt-2 flex flex-wrap gap-2">
            {quick.map((v) => <button key={v} onClick={() => setTendered(String(v))} className="btn-secondary btn-sm">{v === totals.total ? 'Exact' : money(v)}</button>)}
          </div>
          <div className={`mt-4 rounded-xl px-4 py-3 text-center ${change < -0.001 ? 'bg-red-50 text-red-700' : 'bg-slate-50'}`}>
            {change < -0.001 ? `Short by ${money(-change)}` : <>Change: <span className="text-xl font-bold">{money(change)}</span></>}
          </div>
        </>
      )}
      <Field label="Receipt note (optional)" className="mt-4"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {cart.customer && settings.loyalty_percent > 0 && (
        <p className="mt-3 text-xs text-slate-500">{cart.customer.name} will earn {(totals.total * settings.loyalty_percent / 100).toFixed(2)} points.</p>
      )}
    </Modal>
  );
}

function DoneDialog({ sale, onClose }) {
  const { printReceipt, portal, prefs } = usePrinter();
  const [printing, setPrinting] = useState(false);
  const printed = useRef(false);
  const doPrint = async () => {
    setPrinting(true);
    try { await printReceipt(sale); } catch { /* toast shown by printer */ }
    setPrinting(false);
  };
  useEffect(() => {
    if (prefs.auto_print && !printed.current) { printed.current = true; doPrint(); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal size="sm" onClose={onClose} footer={
      <>
        <button className="btn-secondary" onClick={doPrint} disabled={printing}>{printing ? <Spinner /> : <Printer size={16} />} {prefs.auto_print ? 'Print again' : 'Print receipt'}</button>
        <button className="btn-primary" onClick={onClose} autoFocus>New sale</button>
      </>
    }>
      <div className="py-4 text-center">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand-100 text-brand-700"><Check size={30} /></div>
        <p className="text-sm text-slate-500">Receipt #{sale.receipt_no} · {sale.payment_type}</p>
        <p className="mt-1 text-3xl font-bold tabular-nums">{money(sale.total)}</p>
        {sale.change_due > 0 && <p className="mt-3 rounded-xl bg-amber-50 py-3 text-lg font-semibold text-amber-800">Change: {money(sale.change_due)}</p>}
      </div>
      {portal}
    </Modal>
  );
}

function OpenShiftPanel({ onOpened }) {
  const [cash, setCash] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function open(e) {
    e.preventDefault();
    setBusy(true);
    try { onOpened(await api.post('/shifts/open', { opening_cash: Number(cash || 0) })); toast('Shift opened'); }
    catch (err) { toast(err.message, 'error'); setBusy(false); }
  }
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <form onSubmit={open} className="card w-full max-w-sm p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-100 text-brand-700"><Wallet /></div>
        <h2 className="text-lg font-bold">Open a shift to start selling</h2>
        <p className="mb-5 mt-1 text-sm text-slate-500">Count the cash in the drawer and enter the starting amount.</p>
        <input className="input mb-4 py-3 text-center text-xl" type="number" inputMode="decimal" min="0" step="any" placeholder="0.00" value={cash} onChange={(e) => setCash(e.target.value)} autoFocus />
        <button className="btn-primary w-full py-3" disabled={busy}>{busy ? <Spinner /> : 'Open shift'}</button>
      </form>
    </div>
  );
}
