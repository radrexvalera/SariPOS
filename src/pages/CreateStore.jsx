import { useEffect, useState } from 'react';
import { Coffee, UtensilsCrossed, ShoppingBasket, Scissors, Store, ArrowRight } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context';
import { Field, Toggle, Spinner, Loading } from '../components/ui';
import { Card } from './Welcome';

export const BUSINESS_TYPES = [
  { id: 'coffee', label: 'Coffee shop', icon: Coffee },
  { id: 'restaurant', label: 'Food / Restaurant', icon: UtensilsCrossed },
  { id: 'retail', label: 'Retail / Sari-sari', icon: ShoppingBasket },
  { id: 'services', label: 'Salon / Services', icon: Scissors },
  { id: 'other', label: 'Other', icon: Store },
];

const peso = (cur, n) => `${cur}${Number(n).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** Self sign-up, step 2: a signed-in owner without a store creates one (free trial). */
export default function CreateStore() {
  const { accountEmail, createMyStore, signOutAccount, me } = useAuth();
  const [opts, setOpts] = useState(null);
  const [f, setF] = useState({ name: '', business_type: 'restaurant', owner_name: '', contact_phone: '', pin: '', plan_id: '', seed_sample: true, ph_statutory: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));

  useEffect(() => {
    api.get('/signup-options').then((o) => { setOpts(o); setF((x) => ({ ...x, plan_id: o.default_plan_id || o.plans[0]?.id || '' })); })
      .catch((e) => setError(e.message));
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await createMyStore({ ...f, seed_sample: f.business_type === 'coffee' && f.seed_sample }); } catch (err) { setError(err.message); setBusy(false); }
  }

  if (me && me.email_confirmed === false) {
    return (
      <Card title="Confirm your email" subtitle={accountEmail}>
        <p className="text-sm text-slate-600">Open the link we sent to <b>{accountEmail}</b>, then come back here.</p>
        <button className="btn-secondary mt-5 w-full" onClick={() => window.location.reload()}>I have confirmed it</button>
        <button className="mt-3 w-full text-sm text-slate-500" onClick={signOutAccount}>Sign out</button>
      </Card>
    );
  }
  if (!opts && !error) return <div className="flex h-full items-center justify-center"><Loading /></div>;
  if (!opts) {
    return (
      <Card title="Set up your store" subtitle={accountEmail}>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        <button className="btn-secondary mt-5 w-full" onClick={() => window.location.reload()}>Try again</button>
      </Card>
    );
  }
  if (opts && !opts.signups_open) {
    return (
      <Card title="Sign-ups are closed" subtitle={accountEmail}>
        <p className="text-sm text-slate-600">SarapPOS is not taking new stores at the moment. If SarapPOS is setting up your store for you, it will appear here once it is ready.</p>
        <button className="btn-secondary mt-5 w-full" onClick={signOutAccount}>Sign out</button>
      </Card>
    );
  }
  const plan = opts?.plans.find((p) => p.id === f.plan_id);

  return (
    <div className="flex min-h-full items-center justify-center bg-slate-900 px-4 py-10">
      <form onSubmit={submit} className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-11 w-11" />
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-slate-900">Set up your store</h1>
            <p className="truncate text-sm text-slate-500">{accountEmail}</p>
          </div>
        </div>

        <div className="space-y-4">
          <Field label="Store name"><input className="input" value={f.name} onChange={set('name')} placeholder="e.g. Ciudadz's Ihaw" required autoFocus /></Field>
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
            <Field label="Your name"><input className="input" value={f.owner_name} onChange={set('owner_name')} autoComplete="name" required /></Field>
            <Field label="Mobile number (optional)"><input className="input" type="tel" value={f.contact_phone} onChange={set('contact_phone')} autoComplete="tel" /></Field>
          </div>
          <Field label="Your PIN" hint="4–8 digits. You use it to open the register on your store’s phones and tablets.">
            <input className="input max-w-40 tracking-widest" inputMode="numeric" autoComplete="off" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })} required minLength={4} />
          </Field>
          {opts.plans.length > 1 && (
            <div>
              <span className="label">Plan</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {opts.plans.map((p) => (
                  <button type="button" key={p.id} onClick={() => setF({ ...f, plan_id: p.id })}
                    className={`rounded-xl border-2 p-3 text-left ${f.plan_id === p.id ? 'border-brand-600 bg-brand-50' : 'border-slate-200'}`}>
                    <span className="flex items-baseline justify-between gap-2 font-semibold text-slate-900">{p.name}<span className="text-sm">{peso(opts.currency, p.price)}/mo</span></span>
                    {p.description && <span className="mt-0.5 block text-xs text-slate-500">{p.description}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(f.business_type === 'coffee' || plan?.hris !== false) && <div className="space-y-1 rounded-xl bg-slate-50 p-3">
            {f.business_type === 'coffee' && <Toggle checked={f.seed_sample} onChange={set('seed_sample')} label="Start with a sample coffee menu" hint="You can edit or delete it later." />}
            {plan?.hris !== false && <Toggle checked={f.ph_statutory} onChange={set('ph_statutory')} label="Philippine payroll deductions" hint="SSS, PhilHealth, Pag-IBIG and withholding tax. Off by default; you can turn it on later in Settings." />}
          </div>}
        </div>

        {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button className="btn-primary mt-6 w-full py-3" disabled={busy}>{busy ? <Spinner /> : <>Start my {opts.trial_days}-day free trial <ArrowRight size={18} /></>}</button>
        <p className="mt-3 text-center text-xs text-slate-500">
          {plan ? `Free for ${opts.trial_days} days, then ${peso(opts.currency, plan.price)} a month (${plan.name}).` : `Free for ${opts.trial_days} days.`} No card needed.
        </p>
        <button type="button" className="mt-4 w-full text-sm text-slate-500 hover:text-slate-800" onClick={signOutAccount}>Sign out</button>
      </form>
    </div>
  );
}
