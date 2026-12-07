import { useEffect, useState } from 'react';
import { CreditCard, CalendarClock, Receipt } from 'lucide-react';
import { api } from '../api';
import { useAuth, useToast } from '../context';
import { date } from '../lib/format';
import { PageHeader, Loading } from '../components/ui';

export const STATUS = {
  free: { label: 'Free', tone: 'bg-slate-200 text-slate-700' },
  trial: { label: 'Free trial', tone: 'bg-sky-100 text-sky-800' },
  active: { label: 'Active', tone: 'bg-brand-100 text-brand-800' },
  past_due: { label: 'Payment due', tone: 'bg-amber-100 text-amber-800' },
  expired: { label: 'Ended', tone: 'bg-red-100 text-red-700' },
};

const fmt = (cur, n) => `${cur}${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One line about where the subscription stands. */
export function subscriptionMessage(sub) {
  if (!sub) return '';
  const d = sub.days_left;
  switch (sub.status) {
    case 'free': return 'This store is not billed.';
    case 'trial': return d === 0 ? 'Your free trial ends today.' : `Your free trial ends in ${d} day${d === 1 ? '' : 's'} (${date(sub.due_date)}).`;
    case 'active': return `Paid until ${date(sub.due_date)}.`;
    case 'past_due': return `Payment was due ${date(sub.due_date)}. Please pay by ${date(sub.grace_until)} to keep using SarapPOS.`;
    default: return `The subscription ended on ${date(sub.grace_until || sub.due_date)}. Pay to continue; your data is kept.`;
  }
}

/** The store owner's subscription: status, how to pay, and payment history. */
export default function Subscription({ embedded }) {
  const toast = useToast();
  const { reload } = useAuth();
  const [s, setS] = useState(null);
  useEffect(() => { api.get('/subscription').then(setS).catch((e) => toast(e.message, 'error')); }, [toast]);
  if (!s) return <Loading />;
  const st = STATUS[s.status] || STATUS.expired;
  const cur = s.currency || '₱';

  return (
    <div className={`mx-auto max-w-3xl space-y-5 ${embedded ? '' : 'pb-16'}`}>
      {!embedded && <PageHeader title="Subscription" subtitle="Your SarapPOS plan and payments" />}

      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700"><CalendarClock size={22} /></div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">{s.plan?.name || 'No plan'}</h2>
              <span className={`badge ${st.tone}`}>{st.label}</span>
            </div>
            {s.plan && <p className="text-sm text-slate-500">{fmt(cur, s.plan.price)} per month</p>}
            <p className="mt-2 text-sm text-slate-700">{subscriptionMessage(s)}</p>
          </div>
        </div>
      </section>

      {s.status !== 'free' && (
        <section className="card p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-semibold text-slate-900"><CreditCard size={18} /> How to pay</h2>
          {s.payment_instructions
            ? <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{s.payment_instructions}</p>
            : <p className="mt-2 text-sm text-slate-500">Contact SarapPOS for payment details.</p>}
          <p className="mt-3 text-xs text-slate-500">Your paid-until date is extended once your payment is confirmed.</p>
          {embedded && <button className="btn-secondary btn-sm mt-4" onClick={reload}>I have paid: check again</button>}
        </section>
      )}

      {s.plans?.length > 1 && (
        <section className="card p-5 sm:p-6">
          <h2 className="font-semibold text-slate-900">Plans</h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {s.plans.map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span><b className={p.id === s.plan?.id ? 'text-brand-700' : 'text-slate-900'}>{p.name}</b>{p.id === s.plan?.id ? ' (your plan)' : ''}{p.description ? <span className="block text-xs text-slate-500">{p.description}</span> : null}</span>
                <span className="whitespace-nowrap tabular-nums">{fmt(cur, p.price)}/mo</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">To change plans, tell SarapPOS when you pay.</p>
        </section>
      )}

      <section className="card overflow-hidden">
        <h2 className="flex items-center gap-2 px-5 pt-5 font-semibold text-slate-900 sm:px-6"><Receipt size={18} /> Payments</h2>
        {s.payments.length === 0 ? <p className="px-5 pb-5 pt-2 text-sm text-slate-500 sm:px-6">No payments yet.</p> : (
          <ul className="mt-2 divide-y divide-slate-100">
            {s.payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm sm:px-6">
                <span className="min-w-0">
                  <span className="block font-medium text-slate-900">{date(p.period_from)} – {date(p.period_to)}</span>
                  <span className="block truncate text-xs text-slate-500">Paid {date(p.created_at)}{p.method ? ` · ${p.method}` : ''}{p.reference ? ` · ${p.reference}` : ''}</span>
                </span>
                <span className="whitespace-nowrap font-semibold tabular-nums">{fmt(cur, p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
