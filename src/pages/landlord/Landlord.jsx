import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Plus, LogOut, Store, Coffee, UtensilsCrossed, ShoppingBasket, Scissors, Copy, KeyRound, Building2, Circle, RefreshCw, ShoppingCart, Mail,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, qs } from '../../api';
import { account } from '../../lib/supabase';
import { useAuth, useToast } from '../../context';
import { joinLink } from '../Welcome';
import { money, num, dayKey, rangeToIso, dateTime, setCurrency } from '../../lib/format';
import { Modal, Field, Toggle, Spinner, Loading, Stat, DateRange, Empty } from '../../components/ui';

const TYPES = [
  { id: 'coffee', label: 'Coffee shop', icon: Coffee },
  { id: 'restaurant', label: 'Food / Restaurant', icon: UtensilsCrossed },
  { id: 'retail', label: 'Retail / Sari-sari', icon: ShoppingBasket },
  { id: 'services', label: 'Salon / Services', icon: Scissors },
  { id: 'other', label: 'Other', icon: Store },
];
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ'’]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

/** The landlord's console. Only reachable with the landlord's email account (see App.jsx). */
export default function Landlord() {
  const { accountEmail, signOut, store } = useAuth();
  useEffect(() => { setCurrency('₱'); }, []);
  return <Console email={accountEmail} ownStore={store} onLogout={signOut} />;
}

function Console({ email, ownStore, onLogout }) {
  const toast = useToast();
  const [range, setRange] = useState(() => { const t = new Date(); return { from: dayKey(new Date(t.getFullYear(), t.getMonth(), 1)), to: dayKey(t) }; });
  const [stores, setStores] = useState(null);
  const [dialog, setDialog] = useState(null);
  const load = () => api.get('/landlord/stores' + qs(rangeToIso(range.from, range.to))).then(setStores).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, [range]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = (stores || []).filter((s) => s.active);
  const sum = (k) => active.reduce((t, s) => t + (s.stats?.[k] || 0), 0);

  return (
    <div className="min-h-full bg-slate-50">
      <header className="flex items-center gap-3 bg-slate-900 px-4 py-3 text-white sm:px-6">
        <img src="/favicon.svg" alt="" className="h-8 w-8" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">SariPOS · Landlord</p>
          <p className="truncate text-xs text-slate-400">{email}</p>
        </div>
        {ownStore && <Link to="/" className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title={`Open ${ownStore.name}`} aria-label={`Open ${ownStore.name}`}><ShoppingCart size={18} /></Link>}
        <button onClick={() => setDialog({ type: 'password' })} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title="Change password" aria-label="Change password"><KeyRound size={18} /></button>
        <button onClick={onLogout} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title="Log out" aria-label="Log out"><LogOut size={18} /></button>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 p-4 pb-16 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Stores</h1>
            <p className="text-sm text-slate-500">Sales are net of refunds. Percentage rent is computed from net sales.</p>
          </div>
          <button className="btn-primary" onClick={() => setDialog({ type: 'add' })}><Plus size={16} /> Add store</button>
        </div>
        <DateRange value={range} onChange={setRange} />

        {!stores ? <Loading /> : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Net sales" value={money(sum('net'))} sub={`${active.length} active store${active.length === 1 ? '' : 's'}`} />
              <Stat label="Tickets" value={num(sum('tickets'), 0)} />
              <Stat label="Refunds" value={money(sum('refunds'))} />
              <Stat label="Percentage rent due" value={money(sum('rent_due'))} />
            </div>

            {stores.length === 0 ? (
              <div className="card"><Empty icon={Building2} title="No stores yet">Add your first store. Each store gets its own menu, staff, sales and payroll.</Empty></div>
            ) : (
              <div className="card divide-y divide-slate-100 overflow-hidden">
                <div className="hidden grid-cols-[1fr_8rem_6rem_8rem_9rem] gap-4 bg-slate-50 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid">
                  <span>Store</span><span className="text-right">Net sales</span><span className="text-right">Tickets</span><span className="text-right">Rent due</span><span>Last sale</span>
                </div>
                {stores.map((s) => (
                  <button key={s.id} onClick={() => setDialog({ type: 'edit', store: s })}
                    className={`grid w-full grid-cols-2 gap-x-4 gap-y-1 px-5 py-3.5 text-left hover:bg-slate-50 md:grid-cols-[1fr_8rem_6rem_8rem_9rem] md:items-center ${s.active ? '' : 'opacity-60'}`}>
                    <span className="col-span-2 min-w-0 md:col-span-1">
                      <span className="flex items-center gap-2 font-semibold text-slate-900">
                        {s.name}
                        {!s.active && <span className="badge bg-slate-200 text-slate-600">Suspended</span>}
                        {s.active && s.stats?.shift_open && <span className="badge bg-brand-100 text-brand-800"><Circle size={8} className="fill-current" /> Open</span>}
                      </span>
                      <span className="block truncate text-xs text-slate-500">{s.owners?.[0]?.email || s.slug}{s.contact_name ? ` · ${s.contact_name}` : ''}{s.contact_phone ? ` · ${s.contact_phone}` : ''}</span>
                    </span>
                    <span className="text-sm tabular-nums md:text-right"><span className="text-slate-500 md:hidden">Net </span>{money(s.stats?.net || 0)}</span>
                    <span className="text-right text-sm tabular-nums"><span className="text-slate-500 md:hidden">Tickets </span>{num(s.stats?.tickets || 0, 0)}</span>
                    <span className="text-sm tabular-nums md:text-right"><span className="text-slate-500 md:hidden">Rent </span>{s.rent_percent ? <>{money(s.stats?.rent_due || 0)} <span className="text-xs text-slate-400">({s.rent_percent}%)</span></> : <span className="text-slate-400">—</span>}</span>
                    <span className="text-right text-xs text-slate-500 md:text-left">{s.stats?.last_sale_at ? dateTime(s.stats.last_sale_at) : 'No sales yet'}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {dialog?.type === 'add' && <AddStore onClose={() => setDialog(null)} onSaved={(s) => { load(); setDialog({ type: 'edit', store: s, fresh: true }); }} />}
      {dialog?.type === 'edit' && <EditStore store={dialog.store} fresh={dialog.fresh} onClose={() => setDialog(null)} onSaved={() => { load(); setDialog(null); }} />}
      {dialog?.type === 'password' && <PasswordDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function AddStore({ onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', slug: '', business_type: 'restaurant', owner_name: '', owner_email: '', pin: '', contact_phone: '', rent_percent: '', seed_sample: false, ph_statutory: true });
  const [slugTouched, setSlugTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const slug = slugTouched ? f.slug : slugify(f.name);

  async function save() {
    setBusy(true);
    try { const s = await api.post('/landlord/stores', { ...f, slug }); toast(`${s.name} added`); onSaved(s); } catch (e) { toast(e.message, 'error'); setBusy(false); }
  }
  return (
    <Modal title="Add store" onClose={onClose} footer={<button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Create store'}</button>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Store name"><input className="input" value={f.name} onChange={set('name')} placeholder="Ciudadz's Ihaw" autoFocus /></Field>
          <Field label="Short name" hint="Letters, numbers and dashes. Used in reports.">
            <input className="input" value={slug} autoCapitalize="none" onChange={(e) => { setSlugTouched(true); setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }); }} />
          </Field>
        </div>
        <div>
          <span className="label">Type of business</span>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {TYPES.map((t) => (
              <button type="button" key={t.id} onClick={() => setF({ ...f, business_type: t.id })}
                className={`flex flex-col items-center gap-1 rounded-xl border-2 p-2.5 text-center text-xs font-semibold ${f.business_type === t.id ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-slate-200 text-slate-600'}`}>
                <t.icon size={20} /> {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner's name"><input className="input" value={f.owner_name} onChange={set('owner_name')} /></Field>
          <Field label="Owner's email" hint="They create their account with this email for full owner access."><input className="input" type="email" autoCapitalize="none" value={f.owner_email} onChange={set('owner_email')} /></Field>
          <Field label="Owner's phone (optional)"><input className="input" type="tel" value={f.contact_phone} onChange={set('contact_phone')} /></Field>
          <Field label="Owner's PIN" hint="4–8 digits, for the register. They can change it later."><input className="input" inputMode="numeric" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })} /></Field>
          <Field label="Percentage rent (optional)" hint="Your share of their net sales, in %."><input className="input" type="number" min="0" max="100" step="any" value={f.rent_percent} onChange={set('rent_percent')} /></Field>
        </div>
        <div className="space-y-1 rounded-xl bg-slate-50 p-3">
          {f.business_type === 'coffee' && <Toggle checked={f.seed_sample} onChange={set('seed_sample')} label="Start with a sample coffee menu" />}
          <Toggle checked={f.ph_statutory} onChange={set('ph_statutory')} label="Philippine payroll deductions" hint="SSS, PhilHealth, Pag-IBIG and withholding tax." />
        </div>
      </div>
    </Modal>
  );
}

function EditStore({ store, fresh, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ ...store, rent_percent: store.rent_percent || '' });
  const [qr, setQr] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState('');
  const [code, setCode] = useState(store.join_code);
  const link = joinLink(code);
  useEffect(() => { QRCode.toDataURL(link, { margin: 1, width: 360 }).then(setQr).catch(() => {}); }, [link]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));

  async function save() {
    setBusy('save');
    try { await api.put(`/landlord/stores/${store.id}`, f); toast('Store saved'); onSaved(); } catch (e) { toast(e.message, 'error'); setBusy(''); }
  }
  async function resetPin() {
    setBusy('pin');
    try { const r = await api.post(`/landlord/stores/${store.id}/owner-pin`, { pin }); toast(`New PIN set for ${r.owner}`); setPin(''); } catch (e) { toast(e.message, 'error'); }
    setBusy('');
  }
  async function rotate() {
    if (!window.confirm('Make a new link? The old QR code and link stop working for new devices. Devices already linked keep working.')) return;
    setBusy('code');
    try { setCode((await api.post(`/landlord/stores/${store.id}/join-code`)).join_code); toast('New link made'); } catch (e) { toast(e.message, 'error'); }
    setBusy('');
  }
  const copy = () => navigator.clipboard?.writeText(link).then(() => toast('Link copied'), () => toast(link));

  return (
    <Modal title={store.name} onClose={onClose} footer={<button className="btn-primary" onClick={save} disabled={!!busy}>{busy === 'save' ? <Spinner /> : 'Save'}</button>}>
      <div className="space-y-5">
        <section className="flex flex-col items-center gap-4 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-start">
          {qr ? <img src={qr} alt={`QR code for ${link}`} className="h-36 w-36 shrink-0 rounded-lg bg-white p-1 ring-1 ring-slate-200" /> : <div className="h-36 w-36 shrink-0" />}
          <div className="w-full min-w-0 text-sm sm:flex-1">
            <p className="font-semibold text-slate-900">{fresh ? 'Store created. Open it on the tenant’s phone:' : 'Open this store on a phone or tablet'}</p>
            <p className="mt-1 text-slate-600">Scan the QR code with the phone’s camera, or open the link, or type the code <b className="font-mono">{code}</b>. The device stays linked; staff log in with their PIN. Keep this code private.</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-white px-2 py-1 text-xs ring-1 ring-slate-200">{link}</code>
              <button className="btn-secondary btn-sm" onClick={copy}><Copy size={14} /> Copy</button>
            </div>
            <button className="mt-2 flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800" onClick={rotate} disabled={!!busy}>
              <RefreshCw size={12} /> Make a new link (stops the old one)
            </button>
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Store name"><input className="input" value={f.name} onChange={set('name')} /></Field>
          <Field label="Percentage rent (%)"><input className="input" type="number" min="0" max="100" step="any" value={f.rent_percent} onChange={set('rent_percent')} /></Field>
          <Field label="Contact person"><input className="input" value={f.contact_name || ''} onChange={set('contact_name')} /></Field>
          <Field label="Contact phone"><input className="input" type="tel" value={f.contact_phone || ''} onChange={set('contact_phone')} /></Field>
        </div>
        <Field label="Notes"><textarea className="input" rows={2} value={f.notes || ''} onChange={set('notes')} placeholder="Stall number, lease dates…" /></Field>
        <Toggle checked={f.active} onChange={set('active')} label="Store is active" hint="Suspending blocks the register and time clock for this store. Its data is kept." />

        <section className="rounded-xl border border-slate-200 p-3 text-sm">
          <p className="label">Owner account</p>
          {(store.owners || []).length === 0 ? <p className="text-slate-500">No active owner.</p> : store.owners.map((o) => (
            <p key={o.email || o.name} className="flex flex-wrap items-center gap-2">
              <b>{o.name}</b>
              {o.email ? <span className="flex items-center gap-1 text-slate-500"><Mail size={13} /> {o.email}</span> : <span className="text-amber-700">no email</span>}
              {o.has_login ? <span className="badge bg-brand-100 text-brand-800">Signed up</span> : <span className="badge bg-amber-100 text-amber-800">Not signed up yet</span>}
            </p>
          ))}
          <p className="mt-1 text-xs text-slate-500">The owner creates an account on the sign-in page with that email, and gets full access to their store.</p>
        </section>

        <section className="border-t border-slate-200 pt-4">
          <p className="label">Owner forgot their PIN?</p>
          <div className="flex gap-2">
            <input className="input max-w-40" inputMode="numeric" placeholder="New PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} />
            <button className="btn-secondary" onClick={resetPin} disabled={pin.length < 4 || !!busy}>{busy === 'pin' ? <Spinner /> : 'Set owner PIN'}</button>
          </div>
        </section>
      </div>
    </Modal>
  );
}

function PasswordDialog({ onClose }) {
  const toast = useToast();
  const [f, setF] = useState({ password: '', password2: '' });
  async function save() {
    if (f.password.length < 8) return toast('Use at least 8 characters', 'error');
    if (f.password !== f.password2) return toast('The new passwords do not match', 'error');
    const { error } = await account.auth.updateUser({ password: f.password });
    if (error) return toast(error.message, 'error');
    toast('Password changed');
    onClose();
  }
  return (
    <Modal title="Change password" size="sm" onClose={onClose} footer={<button className="btn-primary" onClick={save}>Save</button>}>
      <div className="space-y-4">
        <Field label="New password" hint="At least 8 characters."><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Field label="Repeat new password"><input className="input" type="password" autoComplete="new-password" value={f.password2} onChange={(e) => setF({ ...f, password2: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
