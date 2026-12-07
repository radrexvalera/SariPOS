import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import {
  Plus, LogOut, Copy, KeyRound, Building2, Circle, RefreshCw, ShoppingCart, Mail, Trash2, Pencil, Store as StoreIcon,
} from 'lucide-react';
import { api, qs } from '../../api';
import { account } from '../../lib/supabase';
import { useAuth, useToast } from '../../context';
import { money, num, dayKey, rangeToIso, date, dateTime, setCurrency } from '../../lib/format';
import { Modal, Field, Toggle, Spinner, Loading, Stat, DateRange, Empty } from '../../components/ui';
import { joinLink } from '../Welcome';
import { BUSINESS_TYPES } from '../CreateStore';
import { STATUS } from '../Subscription';

const METHODS = ['GCash', 'Maya', 'Bank transfer', 'Cash', 'Other'];
const TABS = [['stores', 'Stores'], ['payments', 'Payments'], ['plans', 'Plans'], ['settings', 'Settings']];

const StatusBadge = ({ sub }) => {
  const st = STATUS[sub?.status] || STATUS.expired;
  return <span className={`badge ${st.tone}`}>{st.label}</span>;
};

function dueText(sub) {
  if (!sub || sub.status === 'free') return 'Not billed';
  const d = sub.days_left;
  if (sub.status === 'expired') return `Ended ${date(sub.grace_until)}`;
  if (sub.status === 'past_due') return `Due ${date(sub.due_date)} · blocks ${date(sub.grace_until)}`;
  return `${sub.status === 'trial' ? 'Trial ends' : 'Paid until'} ${date(sub.due_date)}${d <= 7 ? ` (${d}d)` : ''}`;
}

/** The SarapPOS operator's console. Only reachable with the platform admin's email account (see App.jsx). */
export default function Platform() {
  const { accountEmail, signOut, store } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('stores');
  const [range, setRange] = useState(() => { const t = new Date(); return { from: dayKey(new Date(t.getFullYear(), t.getMonth(), 1)), to: dayKey(t) }; });
  const [data, setData] = useState(null);
  const [dialog, setDialog] = useState(null);
  const load = () => api.get('/platform/overview' + qs(rangeToIso(range.from, range.to)))
    .then((d) => { setCurrency(d.settings?.currency || '₱'); setData(d); })
    .catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, [range]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-h-full bg-slate-50">
      <header className="flex items-center gap-3 bg-slate-900 px-4 py-3 text-white sm:px-6">
        <img src="/favicon.svg" alt="" className="h-8 w-8" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">SarapPOS · Platform</p>
          <p className="truncate text-xs text-slate-400">{accountEmail}</p>
        </div>
        {store && <Link to="/" className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title={`Open ${store.name}`} aria-label={`Open ${store.name}`}><ShoppingCart size={18} /></Link>}
        <button onClick={() => setDialog({ type: 'password' })} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title="Change password" aria-label="Change password"><KeyRound size={18} /></button>
        <button onClick={signOut} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title="Sign out" aria-label="Sign out"><LogOut size={18} /></button>
      </header>

      <nav className="scroll-thin flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-4 sm:px-6">
        {TABS.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)}
            className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold ${tab === id ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{label}</button>
        ))}
      </nav>

      <main className="mx-auto max-w-6xl space-y-5 p-4 pb-16 sm:p-6">
        {!data ? <Loading /> : (
          <>
            {tab === 'stores' && <Stores data={data} range={range} setRange={setRange} onOpen={(s) => setDialog({ type: 'edit', store: s })} onAdd={() => setDialog({ type: 'add' })} />}
            {tab === 'payments' && <Payments data={data} range={range} setRange={setRange} onChanged={load} />}
            {tab === 'plans' && <Plans data={data} onEdit={(plan) => setDialog({ type: 'plan', plan })} />}
            {tab === 'settings' && <PlatformSettings data={data} onSaved={load} />}
          </>
        )}
      </main>

      {dialog?.type === 'add' && <AddStore data={data} onClose={() => setDialog(null)} onSaved={(s) => { load(); setDialog({ type: 'edit', store: s, fresh: true }); }} />}
      {dialog?.type === 'edit' && <EditStore data={data} store={dialog.store} fresh={dialog.fresh} onClose={() => setDialog(null)}
        onSaved={(s, keepOpen) => { load(); setDialog(keepOpen ? { type: 'edit', store: s } : null); }} />}
      {dialog?.type === 'plan' && <PlanDialog plan={dialog.plan} onClose={() => setDialog(null)} onSaved={() => { load(); setDialog(null); }} />}
      {dialog?.type === 'password' && <PasswordDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

/* ---------- Stores ---------- */
function Stores({ data, range, setRange, onOpen, onAdd }) {
  const [filter, setFilter] = useState('all');
  const stores = data.stores;
  const count = (st) => stores.filter((s) => s.active && s.subscription?.status === st).length;
  const mrr = stores.filter((s) => s.active && s.subscription?.status === 'active').reduce((t, s) => t + (s.subscription.plan?.price || 0), 0);
  const collected = data.payments.reduce((t, p) => t + p.amount, 0);
  const shown = stores.filter((s) => filter === 'all' || (filter === 'suspended' ? !s.active : s.active && s.subscription?.status === filter));
  const chips = [['all', 'All', stores.length], ['trial', 'Trial', count('trial')], ['active', 'Paying', count('active')],
    ['past_due', 'Payment due', count('past_due')], ['expired', 'Ended', count('expired')], ['free', 'Free', count('free')],
    ['suspended', 'Suspended', stores.filter((s) => !s.active).length]].filter(([id, , n]) => id === 'all' || n > 0);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Stores</h1>
          <p className="text-sm text-slate-500">Every store that uses SarapPOS, its subscription, and its sales for the dates below.</p>
        </div>
        <button className="btn-primary" onClick={onAdd}><Plus size={16} /> Add store</button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Monthly recurring" value={money(mrr)} sub={`${count('active')} paying store${count('active') === 1 ? '' : 's'}`} />
        <Stat label="On free trial" value={num(count('trial'), 0)} />
        <Stat label="Payment due / ended" value={num(count('past_due') + count('expired'), 0)} tone={count('past_due') + count('expired') ? 'bad' : undefined} />
        <Stat label="Collected (dates below)" value={money(collected)} sub={`${data.payments.length} payment${data.payments.length === 1 ? '' : 's'}`} />
      </div>

      <DateRange value={range} onChange={setRange} />

      <div className="flex flex-wrap gap-2">
        {chips.map(([id, label, n]) => (
          <button key={id} onClick={() => setFilter(id)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${filter === id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{label} <span className="opacity-60">{n}</span></button>
        ))}
      </div>

      {stores.length === 0 ? (
        <div className="card"><Empty icon={Building2} title="No stores yet">Stores appear here when businesses sign up, or when you add one.</Empty></div>
      ) : (
        <div className="card divide-y divide-slate-100 overflow-hidden">
          <div className="hidden grid-cols-[1fr_9rem_12rem_7rem_9rem] gap-4 bg-slate-50 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid">
            <span>Store</span><span>Plan</span><span>Subscription</span><span className="text-right">Net sales</span><span>Last sale</span>
          </div>
          {shown.map((s) => (
            <button key={s.id} onClick={() => onOpen(s)}
              className={`grid w-full grid-cols-2 gap-x-4 gap-y-1 px-5 py-3.5 text-left hover:bg-slate-50 md:grid-cols-[1fr_9rem_12rem_7rem_9rem] md:items-center ${s.active ? '' : 'opacity-60'}`}>
              <span className="col-span-2 min-w-0 md:col-span-1">
                <span className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                  {s.name}
                  {!s.active && <span className="badge bg-slate-200 text-slate-600">Suspended</span>}
                  {s.active && s.stats?.shift_open && <span className="badge bg-brand-100 text-brand-800"><Circle size={8} className="fill-current" /> Open</span>}
                </span>
                <span className="block truncate text-xs text-slate-500">{s.owners?.[0]?.email || '—'}{s.contact_phone ? ` · ${s.contact_phone}` : ''}{s.signup ? ' · signed up' : ''}</span>
              </span>
              <span className="text-sm text-slate-700">{s.subscription?.plan?.name || '—'}{s.subscription?.plan ? <span className="block text-xs text-slate-500">{money(s.subscription.plan.price)}/mo</span> : null}</span>
              <span className="text-right text-sm md:text-left"><StatusBadge sub={s.subscription} /><span className="mt-0.5 block text-xs text-slate-500">{dueText(s.subscription)}</span></span>
              <span className="text-sm tabular-nums md:text-right"><span className="text-slate-500 md:hidden">Net </span>{money(s.stats?.net || 0)}</span>
              <span className="text-right text-xs text-slate-500 md:text-left">{s.stats?.last_sale_at ? dateTime(s.stats.last_sale_at) : 'No sales yet'}</span>
            </button>
          ))}
          {shown.length === 0 && <p className="px-5 py-6 text-center text-sm text-slate-500">No stores in this group.</p>}
        </div>
      )}
    </>
  );
}

function AddStore({ data, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: '', business_type: 'restaurant', owner_name: '', owner_email: '', pin: '', contact_phone: '', notes: '',
    plan_id: data.settings.default_plan_id || '', trial_days: data.settings.trial_days, billing_exempt: false, seed_sample: false, ph_statutory: true,
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));

  async function save() {
    setBusy(true);
    try { const s = await api.post('/platform/stores', f); toast(`${s.name} added`); onSaved(s); } catch (e) { toast(e.message, 'error'); setBusy(false); }
  }
  return (
    <Modal title="Add store" onClose={onClose} footer={<button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Create store'}</button>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-500">For a business you set up yourself. Businesses can also sign up on their own from the SarapPOS home page.</p>
        <Field label="Store name"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
        <div>
          <span className="label">Type of business</span>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {BUSINESS_TYPES.map((t) => (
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
          <Field label="Owner's PIN" hint="4–8 digits, for the register."><input className="input" inputMode="numeric" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })} /></Field>
          <Field label="Plan">
            <select className="input" value={f.plan_id} onChange={set('plan_id')}>
              {data.plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}/mo{p.active ? '' : ' (hidden)'}</option>)}
            </select>
          </Field>
          <Field label="Free trial (days)"><input className="input" type="number" min="0" max="365" value={f.trial_days} onChange={set('trial_days')} /></Field>
        </div>
        <Field label="Notes (only you see these)"><textarea className="input" rows={2} value={f.notes} onChange={set('notes')} /></Field>
        <div className="space-y-1 rounded-xl bg-slate-50 p-3">
          <Toggle checked={f.billing_exempt} onChange={set('billing_exempt')} label="Never bill this store" hint="For your own store, a partner or a demo." />
          {f.business_type === 'coffee' && <Toggle checked={f.seed_sample} onChange={set('seed_sample')} label="Start with a sample coffee menu" />}
          <Toggle checked={f.ph_statutory} onChange={set('ph_statutory')} label="Philippine payroll deductions" hint="SSS, PhilHealth, Pag-IBIG and withholding tax." />
        </div>
      </div>
    </Modal>
  );
}

function EditStore({ data, store, fresh, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: store.name, contact_name: store.contact_name || '', contact_phone: store.contact_phone || '', notes: store.notes || '', active: store.active,
    plan_id: store.plan_id || '', trial_ends: store.trial_ends || '', billing_exempt: store.billing_exempt,
  });
  const plan = data.plans.find((p) => p.id === f.plan_id);
  const [pay, setPay] = useState({ months: 1, amount: plan?.price ?? '', method: 'GCash', reference: '', note: '' });
  const [qr, setQr] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState('');
  const [code, setCode] = useState(store.join_code);
  const link = joinLink(code);
  useEffect(() => { QRCode.toDataURL(link, { margin: 1, width: 360 }).then(setQr).catch(() => {}); }, [link]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const payments = useMemo(() => data.payments.filter((p) => p.store_id === store.id), [data.payments, store.id]);

  async function run(key, fn, ok) {
    setBusy(key);
    try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message, 'error'); return null; } finally { setBusy(''); }
  }
  const save = async () => { const s = await run('save', () => api.put(`/platform/stores/${store.id}`, f), 'Store saved'); if (s) onSaved(s); };
  async function recordPayment() {
    const s = await run('pay', () => api.post(`/platform/stores/${store.id}/payments`, { ...pay, amount: Number(pay.amount) }), 'Payment recorded');
    if (s) onSaved(s, true);
  }
  async function resetPin() {
    const r = await run('pin', () => api.post(`/platform/stores/${store.id}/owner-pin`, { pin }));
    if (r) { toast(`New PIN set for ${r.owner}`); setPin(''); }
  }
  async function rotate() {
    if (!window.confirm('Make a new link? The old QR code and link stop working for new devices. Devices already linked keep working.')) return;
    const r = await run('code', () => api.post(`/platform/stores/${store.id}/join-code`), 'New link made');
    if (r) setCode(r.join_code);
  }
  const copy = () => navigator.clipboard?.writeText(link).then(() => toast('Link copied'), () => toast(link));

  return (
    <Modal title={store.name} onClose={onClose} footer={<button className="btn-primary" onClick={save} disabled={!!busy}>{busy === 'save' ? <Spinner /> : 'Save'}</button>}>
      <div className="space-y-5">
        <section className="rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-slate-900">Subscription</p>
            <StatusBadge sub={store.subscription} />
            <span className="text-sm text-slate-500">{dueText(store.subscription)}</span>
          </div>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <Field label="Plan">
              <select className="input" value={f.plan_id} onChange={set('plan_id')}>
                <option value="">No plan</option>
                {data.plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}/mo</option>)}
              </select>
            </Field>
            <Field label="Trial ends"><input className="input" type="date" value={f.trial_ends} onChange={set('trial_ends')} /></Field>
            <Field label="Paid until"><input className="input bg-slate-50" value={store.paid_until ? date(store.paid_until) : '—'} readOnly /></Field>
          </div>
          <div className="mt-2"><Toggle checked={f.billing_exempt} onChange={set('billing_exempt')} label="Never bill this store" /></div>

          {!f.billing_exempt && (
            <div className="mt-4 rounded-xl bg-slate-50 p-3">
              <p className="label">Record a payment</p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field label="Months">
                  <select className="input" value={pay.months} onChange={(e) => { const m = Number(e.target.value); setPay({ ...pay, months: m, amount: plan ? plan.price * m : pay.amount }); }}>
                    {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </Field>
                <Field label="Amount"><input className="input" type="number" min="0" step="any" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
                <Field label="Paid by">
                  <select className="input" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
                </Field>
                <Field label="Reference no."><input className="input" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button className="btn-primary btn-sm" onClick={recordPayment} disabled={!!busy || pay.amount === ''}>{busy === 'pay' ? <Spinner /> : 'Record payment'}</button>
                <span className="text-xs text-slate-500">Extends paid-until by {pay.months} month{pay.months === 1 ? '' : 's'}, from the end of the current period (or today if it has passed).</span>
              </div>
            </div>
          )}
          {store.last_payment && (
            <p className="mt-3 text-xs text-slate-500">Last payment: {money(store.last_payment.amount)} on {date(store.last_payment.created_at)} for {date(store.last_payment.period_from)} – {date(store.last_payment.period_to)}{store.last_payment.method ? ` (${store.last_payment.method})` : ''}.</p>
          )}
          {payments.length > 1 && <p className="mt-1 text-xs text-slate-500">{payments.length} payments in the selected dates: see the Payments tab.</p>}
        </section>

        <section className="flex flex-col items-center gap-4 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-start">
          {qr ? <img src={qr} alt={`QR code for ${link}`} className="h-36 w-36 shrink-0 rounded-lg bg-white p-1 ring-1 ring-slate-200" /> : <div className="h-36 w-36 shrink-0" />}
          <div className="w-full min-w-0 text-sm sm:flex-1">
            <p className="font-semibold text-slate-900">{fresh ? 'Store created. Open it on the store’s phone:' : 'Link a phone or tablet to this store'}</p>
            <p className="mt-1 text-slate-600">Scan the QR code with the phone’s camera, or open the link. Staff then log in with their PIN. Keep this code private.</p>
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
          <Field label="Contact person"><input className="input" value={f.contact_name} onChange={set('contact_name')} /></Field>
          <Field label="Contact phone"><input className="input" type="tel" value={f.contact_phone} onChange={set('contact_phone')} /></Field>
          <Field label="Created"><input className="input bg-slate-50" value={`${date(store.created_at)}${store.signup ? ' · self sign-up' : ''}`} readOnly /></Field>
        </div>
        <Field label="Notes (only you see these)"><textarea className="input" rows={2} value={f.notes} onChange={set('notes')} /></Field>
        <Toggle checked={f.active} onChange={set('active')} label="Store is active" hint="Turn off to suspend the store right away, whatever its subscription. Its data is kept." />

        <section className="rounded-xl border border-slate-200 p-3 text-sm">
          <p className="label">Owner account</p>
          {(store.owners || []).length === 0 ? <p className="text-slate-500">No active owner.</p> : store.owners.map((o) => (
            <p key={o.email || o.name} className="flex flex-wrap items-center gap-2">
              <b>{o.name}</b>
              {o.email ? <span className="flex items-center gap-1 text-slate-500"><Mail size={13} /> {o.email}</span> : <span className="text-amber-700">no email</span>}
              {o.has_login ? <span className="badge bg-brand-100 text-brand-800">Signed up</span> : <span className="badge bg-amber-100 text-amber-800">Not signed up yet</span>}
            </p>
          ))}
          <p className="mt-2 text-xs text-slate-500">Owner forgot their register PIN?</p>
          <div className="mt-1 flex gap-2">
            <input className="input max-w-40" inputMode="numeric" placeholder="New PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} />
            <button className="btn-secondary" onClick={resetPin} disabled={pin.length < 4 || !!busy}>{busy === 'pin' ? <Spinner /> : 'Set owner PIN'}</button>
          </div>
        </section>
      </div>
    </Modal>
  );
}

/* ---------- Payments ---------- */
function Payments({ data, range, setRange, onChanged }) {
  const toast = useToast();
  const total = data.payments.reduce((t, p) => t + p.amount, 0);
  async function remove(p) {
    if (!window.confirm(`Delete the ${money(p.amount)} payment from ${p.store_name}? Their paid-until date moves back.`)) return;
    try { await api.del(`/platform/payments/${p.id}`); toast('Payment deleted'); onChanged(); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <>
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Payments</h1>
        <p className="text-sm text-slate-500">Subscription payments you recorded. Record new ones from a store’s page.</p>
      </div>
      <DateRange value={range} onChange={setRange} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Collected" value={money(total)} sub={`${data.payments.length} payment${data.payments.length === 1 ? '' : 's'}`} />
      </div>
      <div className="card divide-y divide-slate-100 overflow-hidden">
        {data.payments.length === 0 ? <p className="px-5 py-6 text-center text-sm text-slate-500">No payments in these dates.</p> : data.payments.map((p) => (
          <div key={p.id} className="flex items-center gap-3 px-5 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900">{p.store_name}</p>
              <p className="truncate text-xs text-slate-500">{dateTime(p.created_at)} · {p.months} mo · {date(p.period_from)} – {date(p.period_to)}{p.method ? ` · ${p.method}` : ''}{p.reference ? ` · ${p.reference}` : ''}</p>
            </div>
            <span className="text-sm font-semibold tabular-nums">{money(p.amount)}</span>
            <button className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => remove(p)} title="Delete" aria-label={`Delete payment from ${p.store_name}`}><Trash2 size={16} /></button>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---------- Plans ---------- */
function Plans({ data, onEdit }) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Plans</h1>
          <p className="text-sm text-slate-500">What stores pay per month. Hidden plans stay on the stores that have them but cannot be chosen at sign-up.</p>
        </div>
        <button className="btn-primary" onClick={() => onEdit({ name: '', price: '', description: '', active: true, hris: true, sort: data.plans.length + 1 })}><Plus size={16} /> Add plan</button>
      </div>
      <div className="card divide-y divide-slate-100 overflow-hidden">
        {data.plans.map((p) => (
          <button key={p.id} onClick={() => onEdit(p)} className={`flex w-full items-center gap-3 px-5 py-3.5 text-left hover:bg-slate-50 ${p.active ? '' : 'opacity-60'}`}>
            <StoreIcon size={18} className="shrink-0 text-slate-400" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 font-semibold text-slate-900">{p.name}{p.hris ? <span className="badge bg-sky-100 text-sky-800">HRIS</span> : <span className="badge bg-slate-100 text-slate-600">POS only</span>}{!p.active && <span className="badge bg-slate-200 text-slate-600">Hidden</span>}{p.id === data.settings.default_plan_id && <span className="badge bg-brand-100 text-brand-800">Default</span>}</span>
              {p.description && <span className="block truncate text-xs text-slate-500">{p.description}</span>}
            </span>
            <span className="text-right text-sm"><b className="tabular-nums">{money(p.price)}</b>/mo<span className="block text-xs text-slate-500">{p.stores} store{p.stores === 1 ? '' : 's'}</span></span>
            <Pencil size={14} className="text-slate-400" />
          </button>
        ))}
      </div>
    </>
  );
}

function PlanDialog({ plan, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ ...plan, description: plan.description || '' });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await (f.id ? api.put(`/platform/plans/${f.id}`, f) : api.post('/platform/plans', f)); toast('Plan saved'); onSaved(); } catch (e) { toast(e.message, 'error'); setBusy(false); }
  }
  return (
    <Modal title={f.id ? f.name : 'Add plan'} size="sm" onClose={onClose} footer={<button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save'}</button>}>
      <div className="space-y-4">
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Price per month"><input className="input" type="number" min="0" step="any" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        <Field label="Description (shown at sign-up)"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Order"><input className="input max-w-24" type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} /></Field>
        <Toggle checked={f.hris} onChange={(v) => setF({ ...f, hris: v })} label="Includes HRIS" hint="Face time clock, attendance and payroll. Without it the store gets the register, back office and staff PINs." />
        <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="Can be chosen at sign-up" />
        {f.id && <p className="text-xs text-slate-500">A new price applies to future payments. Recorded payments do not change.</p>}
      </div>
    </Modal>
  );
}

/* ---------- Settings ---------- */
function PlatformSettings({ data, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(data.settings);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  async function save() {
    setBusy(true);
    try { await api.put('/platform/settings', f); toast('Settings saved'); onSaved(); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  return (
    <>
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Settings</h1>
        <p className="text-sm text-slate-500">How sign-up, trials and billing work for every store.</p>
      </div>
      <section className="card space-y-4 p-5 sm:p-6">
        <Toggle checked={f.signups_open} onChange={set('signups_open')} label="Businesses can sign up on their own" hint="Off: only you can add stores." />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Free trial (days)"><input className="input" type="number" min="0" max="365" value={f.trial_days} onChange={set('trial_days')} /></Field>
          <Field label="Grace period (days)" hint="After the due date, before the store is blocked."><input className="input" type="number" min="0" max="90" value={f.grace_days} onChange={set('grace_days')} /></Field>
          <Field label="Plan for new stores">
            <select className="input" value={f.default_plan_id || ''} onChange={set('default_plan_id')}>
              {data.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Currency symbol"><input className="input" value={f.currency} maxLength={4} onChange={set('currency')} /></Field>
          <Field label="Time zone" hint="Due dates change at midnight here."><input className="input" value={f.timezone} onChange={set('timezone')} /></Field>
        </div>
        <Field label="How to pay (shown to store owners)" hint="E.g. your GCash number and name, bank account, and where to send the receipt.">
          <textarea className="input" rows={4} value={f.payment_instructions} onChange={set('payment_instructions')} placeholder={'GCash: 0917 123 4567 (Juan D.)\nSend a screenshot of the receipt to billing@example.com'} />
        </Field>
        <div className="flex justify-end"><button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save settings'}</button></div>
      </section>
    </>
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
