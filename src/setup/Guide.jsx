// The live setup guide: the owner's checklist (useGuide) and the panel that
// walks them through one step at a time on the page where it is done. Steps
// tick themselves as the store's data changes (any save re-checks progress).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ListChecks, PartyPopper, X } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context';
import { STEPS, stepsFor } from './steps';

const GuideCtx = createContext(null);
export const useGuide = () => useContext(GuideCtx);

const uiKey = (storeId) => `sarappos_guide:${storeId}`;
const readUi = (storeId) => { try { return JSON.parse(localStorage.getItem(uiKey(storeId))) || {}; } catch { return {}; } };
const path = (to) => to.split('#')[0];

export function GuideProvider({ children }) {
  const { can, hris, subscription, store } = useAuth();
  const enabled = can('owner') && Boolean(store?.id);
  const navigate = useNavigate();
  const location = useLocation();
  const [progress, setProgress] = useState(null);
  const [ui, setUiState] = useState(() => readUi(store?.id)); // {step, min, seen} on this device

  const setUi = useCallback((next) => {
    setUiState((cur) => {
      const v = typeof next === 'function' ? next(cur) : next;
      try { localStorage.setItem(uiKey(store?.id), JSON.stringify(v)); } catch { /* private mode */ }
      return v;
    });
  }, [store?.id]);

  const refresh = useCallback(() => {
    if (enabled) api.get('/setup/progress').then(setProgress).catch(() => {});
  }, [enabled]);
  useEffect(refresh, [refresh, location.pathname]);
  useEffect(() => {
    let t;
    const soon = () => { clearTimeout(t); t = setTimeout(refresh, 500); };
    window.addEventListener('sarappos:changed', soon);
    window.addEventListener('focus', soon);
    return () => { clearTimeout(t); window.removeEventListener('sarappos:changed', soon); window.removeEventListener('focus', soon); };
  }, [refresh]);

  const steps = useMemo(() => stepsFor({ progress, hris, subscription }), [progress, hris, subscription]);
  const remaining = steps.filter((s) => !s.complete);

  const saveGuide = useCallback(async (patch) => {
    setProgress((p) => ({ ...p, ...patch }));
    await api.put('/setup/guide', patch).catch(() => {});
  }, []);
  const markDone = useCallback((id, on = true) => {
    const done = new Set(progress?.done || []);
    if (on) done.add(id); else done.delete(id);
    return saveGuide({ done: [...done] });
  }, [progress, saveGuide]);

  const show = useCallback((id, { go = true } = {}) => {
    const step = STEPS.find((s) => s.id === id);
    if (!step) return;
    setUi((u) => ({ ...u, step: id, min: false, seen: true }));
    if (go && !step.external) {
      navigate(step.to);
      const hash = step.to.split('#')[1];
      if (hash) setTimeout(() => document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' }), 400);
    }
  }, [navigate, setUi]);

  // A new store (no sales yet): open the guide at the first step, once per device.
  const opened = useRef(false);
  useEffect(() => {
    if (!enabled || !progress || opened.current) return;
    opened.current = true;
    if (!progress.hidden && !ui.seen && progress.sales === 0 && remaining.length) setUi((u) => ({ ...u, step: remaining[0].id, min: false, seen: true }));
  }, [enabled, progress]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Look at" steps tick when their page is opened.
  useEffect(() => {
    const s = steps.find((x) => x.visit && !x.complete && path(x.to) === location.pathname);
    if (s && progress) markDone(s.id);
  }, [location.pathname, steps]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = {
    enabled, progress, steps, remaining,
    active: ui.step || null,
    minimized: Boolean(ui.min),
    show, markDone, refresh,
    minimize: (min) => setUi((u) => ({ ...u, min })),
    close: () => setUi((u) => ({ ...u, step: null })),
    setHidden: async (hidden) => { await saveGuide({ hidden }); if (hidden) setUi((u) => ({ ...u, step: null })); },
  };
  return <GuideCtx.Provider value={value}>{children}</GuideCtx.Provider>;
}

/** The floating walkthrough: one step, its instructions, and whether it is done yet. */
export function GuidePanel() {
  const g = useGuide();
  const location = useLocation();
  const navigate = useNavigate();
  // The checklist page already shows every step.
  if (!g?.enabled || !g.active || !g.progress || location.pathname === '/setup') return null;
  const idx = g.steps.findIndex((s) => s.id === g.active);
  const step = g.steps[idx];
  if (!step) return null;
  const total = g.steps.length;
  const count = total - g.remaining.length;
  const nextOpen = g.steps.slice(idx + 1).find((s) => !s.complete) || g.remaining.find((s) => s.id !== step.id);
  const prev = g.steps[idx - 1];
  const onPage = !step.external && path(step.to) === location.pathname;
  // Phones: above the bottom menu (and, on the register, above its ticket bar).
  const above = location.pathname === '/' ? 'bottom-[calc(8.5rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))]';
  const position = `fixed inset-x-3 ${above} z-30 lg:inset-x-auto lg:bottom-4 lg:right-4`;

  if (g.minimized) {
    return (
      <button onClick={() => g.minimize(false)} className={`fixed ${above} right-3 z-30 flex items-center lg:bottom-4 lg:right-4 gap-2 rounded-full bg-slate-900 py-2.5 pl-3.5 pr-4 text-sm font-semibold text-white shadow-lg ring-1 ring-white/10 hover:bg-slate-800`}
        aria-label="Open the setup guide">
        <ListChecks size={18} className="text-brand-400" /> Setup {count}/{total}
      </button>
    );
  }

  if (!g.remaining.length) {
    return (
      <div role="dialog" aria-label="Setup guide" className={`${position} rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-slate-200 lg:w-[380px]`}>
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700"><PartyPopper size={22} /></div>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-slate-900">Your store is ready</p>
            <p className="mt-1 text-sm text-slate-600">Every step is done. You can reopen the guide any time from <b>Setup guide</b> in the menu.</p>
          </div>
        </div>
        <button className="btn-primary mt-4 w-full" onClick={() => g.setHidden(true)}>Close the guide</button>
      </div>
    );
  }

  return (
    <div role="dialog" aria-label="Setup guide" className={`${position} flex max-h-[45vh] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200 lg:max-h-[70vh] lg:w-[380px]`}>
      <div className="border-b border-slate-100 px-4 pb-3 pt-3">
        <div className="flex items-center gap-2">
          <ListChecks size={16} className="text-brand-600" />
          <p className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Setup guide · step {idx + 1} of {total}</p>
          <button className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => g.minimize(true)} aria-label="Minimise the setup guide" title="Minimise"><ChevronDown size={18} /></button>
          <button className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={g.close} aria-label="Close the setup guide" title="Close"><X size={18} /></button>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={count} aria-label={`${count} of ${total} steps done`}>
          <div className="h-full rounded-full bg-brand-500 transition-all duration-500" style={{ width: `${(count / total) * 100}%` }} />
        </div>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <h2 className="flex items-start gap-2 text-base font-bold text-slate-900">
          {step.complete && <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white"><Check size={13} strokeWidth={3} /></span>}
          {step.title}{step.optional && <span className="badge mt-0.5 bg-slate-100 text-slate-500">Optional</span>}
        </h2>
        <p className="mt-1 text-sm text-slate-600">{step.blurb}</p>
        <ol className="mt-3 space-y-2">
          {step.how.map((h, i) => (
            <li key={i} className="flex gap-2.5 text-sm text-slate-700">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">{i + 1}</span>
              <span className="min-w-0">{h}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="space-y-2 border-t border-slate-100 bg-slate-50 px-4 py-3">
        {step.complete ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-brand-700"><Check size={16} strokeWidth={3} /> {step.skipped ? 'Skipped' : 'Done'}</p>
        ) : step.manual ? (
          <button className="btn-secondary btn-sm w-full" onClick={() => g.markDone(step.id)}><Check size={15} /> I’ve done this</button>
        ) : (
          <p className="flex items-center gap-2 text-xs text-slate-500">
            <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-400 opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-brand-500" /></span>
            This ticks itself once it is done.
          </p>
        )}
        <div className="flex items-center gap-2">
          {prev && <button className="btn-ghost btn-sm px-2" onClick={() => g.show(prev.id)} aria-label={`Back to: ${prev.title}`}><ArrowLeft size={16} /></button>}
          {step.external ? (
            <a href={step.to} className="btn-secondary btn-sm">Open Time Clock</a>
          ) : !onPage && (
            <button className="btn-secondary btn-sm" onClick={() => navigate(step.to)}>Take me there</button>
          )}
          <span className="flex-1" />
          {step.optional && !step.complete && <button className="btn-ghost btn-sm" onClick={() => g.markDone(step.id)}>Skip</button>}
          {nextOpen && (
            <button className={`${step.complete ? 'btn-primary' : 'btn-ghost'} btn-sm`} onClick={() => g.show(nextOpen.id)}>
              {step.complete ? 'Next step' : 'Later'} <ArrowRight size={15} />
            </button>
          )}
        </div>
        <Link to="/setup" className="block text-center text-xs font-medium text-slate-500 hover:text-slate-800">See all steps</Link>
      </div>
    </div>
  );
}
