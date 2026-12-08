import { ArrowRight, Check, EyeOff, Eye, RotateCcw } from 'lucide-react';
import { useAuth } from '../context';
import { useGuide } from '../setup/Guide';
import { SECTIONS } from '../setup/steps';
import { Loading, PageHeader } from '../components/ui';

/** /setup: every step from sign-up to a running store, ticked live from the store's data. */
export default function SetupGuide() {
  const g = useGuide();
  const { hris, subscription } = useAuth();
  if (!g?.progress) return <Loading />;
  const total = g.steps.length;
  const count = total - g.remaining.length;
  const next = g.remaining[0];
  const trial = subscription?.status === 'trial' && subscription.days_left != null;

  return (
    <div className="mx-auto max-w-3xl pb-24">
      <PageHeader title="Setup guide" subtitle="Everything to get your store running, step by step. Steps tick themselves as you go." />

      <div className="card mb-5 overflow-hidden">
        <div className="flex flex-wrap items-center gap-4 p-5">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-500">{count === total ? 'All done' : `${count} of ${total} steps done`}</p>
            <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={count} aria-label={`${count} of ${total} steps done`}>
              <div className="h-full rounded-full bg-brand-500 transition-all duration-500" style={{ width: `${(count / total) * 100}%` }} />
            </div>
            {trial && <p className="mt-2 text-xs text-slate-500">Your free trial has {subscription.days_left} day{subscription.days_left === 1 ? '' : 's'} left.</p>}
          </div>
          {next && (
            <button className="btn-primary" onClick={() => g.show(next.id)}>
              {count === 0 ? 'Start the walkthrough' : 'Continue'} <ArrowRight size={16} />
            </button>
          )}
        </div>
        {next && (
          <div className="border-t border-slate-100 bg-brand-50/60 px-5 py-3 text-sm text-slate-700">
            <span className="font-semibold text-brand-800">Next up:</span> {next.title}
          </div>
        )}
      </div>

      <div className="space-y-5">
        {SECTIONS.filter((sec) => hris || !sec.hris).map((sec) => {
          const steps = g.steps.filter((s) => s.section === sec.id);
          const secDone = steps.filter((s) => s.complete).length;
          return (
            <section key={sec.id}>
              <h2 className="mb-2 flex items-baseline justify-between px-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
                {sec.title}<span className="font-medium normal-case tracking-normal">{secDone}/{steps.length}</span>
              </h2>
              <ul className="card divide-y divide-slate-100">
                {steps.map((s) => (
                  <li key={s.id} className="flex items-start gap-3 p-4">
                    <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${s.complete ? 'bg-brand-600 text-white' : 'border-2 border-slate-300'}`}
                      aria-label={s.complete ? (s.skipped ? 'Skipped' : 'Done') : 'Not done yet'}>
                      {s.complete && <Check size={14} strokeWidth={3} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={`font-semibold ${s.complete ? 'text-slate-500' : 'text-slate-900'}`}>
                        {s.title}
                        {s.optional && <span className="badge ml-2 bg-slate-100 align-middle text-slate-500">Optional</span>}
                        {s.skipped && <span className="badge ml-2 bg-slate-100 align-middle text-slate-500">Skipped</span>}
                      </p>
                      <p className="mt-0.5 text-sm text-slate-500">{s.blurb}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center">
                      {(s.manual || s.optional || s.visit) && s.complete && (g.progress.done || []).includes(s.id) && (
                        <button className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => g.markDone(s.id, false)} title="Mark as not done" aria-label={`Mark “${s.title}” as not done`}><RotateCcw size={15} /></button>
                      )}
                      <button className={`${s.complete ? 'btn-ghost' : 'btn-secondary'} btn-sm`} onClick={() => g.show(s.id)}>{s.complete ? 'View' : 'Show me'}</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="mt-6 text-center">
        {g.progress.hidden ? (
          <button className="btn-ghost btn-sm" onClick={() => g.setHidden(false)}><Eye size={15} /> Show the guide in the menu again</button>
        ) : (
          <button className="btn-ghost btn-sm text-slate-500" onClick={() => g.setHidden(true)}><EyeOff size={15} /> Hide the guide from the menu</button>
        )}
      </div>
    </div>
  );
}
