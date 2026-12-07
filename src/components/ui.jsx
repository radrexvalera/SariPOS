import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Delete, Loader2 } from 'lucide-react';

export function Modal({ open = true, onClose, title, children, footer, size = 'md' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const widths = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`flex max-h-[95vh] w-full ${widths[size]} flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl`}>
        {title && (
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {onClose && <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close"><X size={18} /></button>}
          </div>
        )}
        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, children, hint, className = '' }) {
  return (
    <label className={`block ${className}`}>
      {label && <span className="label">{label}</span>}
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, hint }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1">
      <button type="button" role="switch" aria-checked={!!checked} onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition ${checked ? 'bg-brand-600' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${checked ? 'left-4.5' : 'left-0.5'}`} />
      </button>
      <span>
        <span className="block text-sm font-medium text-slate-700">{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Empty({ icon: Icon, title, children }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {Icon && <Icon size={36} className="mb-3 text-slate-300" />}
      <p className="font-semibold text-slate-700">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export const Spinner = ({ className = '' }) => <Loader2 className={`animate-spin ${className}`} size={20} />;

export function Loading() {
  return <div className="flex h-40 items-center justify-center text-slate-400"><Spinner /></div>;
}

/** Numeric PIN keypad. Calls onSubmit(pin) when the user confirms. */
export function PinPad({ onSubmit, busy, length = 4, submitLabel = 'Enter', error }) {
  const [pin, setPin] = useState('');
  useEffect(() => { if (error) setPin(''); }, [error]);
  const press = (d) => setPin((p) => (p.length < 8 ? p + d : p));
  const submit = () => pin.length >= 4 && onSubmit(pin);
  useEffect(() => {
    const onKey = (e) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Enter') submit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return (
    <div className="mx-auto w-full max-w-xs">
      <div className="mb-5 flex h-6 justify-center gap-3">
        {Array.from({ length: Math.max(length, pin.length) }).map((_, i) => (
          <span key={i} className={`h-4 w-4 rounded-full transition ${i < pin.length ? 'bg-brand-600 scale-110' : 'bg-slate-300'}`} />
        ))}
      </div>
      {error && <p className="-mt-2 mb-3 text-center text-sm font-medium text-red-600">{error}</p>}
      <div className="grid grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" onClick={() => press(d)} className="h-16 rounded-xl bg-white text-2xl font-semibold text-slate-800 shadow-sm ring-1 ring-slate-200 active:bg-slate-100">{d}</button>
        ))}
        <button type="button" onClick={() => setPin((p) => p.slice(0, -1))} className="flex h-16 items-center justify-center rounded-xl text-slate-500 active:bg-slate-200" aria-label="Delete"><Delete /></button>
        <button type="button" onClick={() => press('0')} className="h-16 rounded-xl bg-white text-2xl font-semibold text-slate-800 shadow-sm ring-1 ring-slate-200 active:bg-slate-100">0</button>
        <button type="button" onClick={submit} disabled={pin.length < 4 || busy} className="h-16 rounded-xl bg-brand-600 text-base font-semibold text-white active:bg-brand-700 disabled:opacity-40">
          {busy ? <Spinner className="mx-auto" /> : submitLabel}
        </button>
      </div>
    </div>
  );
}

export function Stat({ label, value, sub, tone }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${tone === 'bad' ? 'text-red-600' : 'text-slate-900'}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

/** Date range picker with presets. value = { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' } */
export function DateRange({ value, onChange }) {
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const presets = {
    Today: () => { const t = new Date(); return [t, t]; },
    Yesterday: () => { const t = new Date(); t.setDate(t.getDate() - 1); return [t, t]; },
    '7 days': () => { const t = new Date(); const f = new Date(); f.setDate(f.getDate() - 6); return [f, t]; },
    '30 days': () => { const t = new Date(); const f = new Date(); f.setDate(f.getDate() - 29); return [f, t]; },
    'This month': () => { const t = new Date(); return [new Date(t.getFullYear(), t.getMonth(), 1), t]; },
    'Last month': () => { const t = new Date(); return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 0)]; },
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap rounded-lg bg-white p-0.5 ring-1 ring-slate-200">
        {Object.entries(presets).map(([name, fn]) => {
          const [f, t] = fn();
          const active = value.from === key(f) && value.to === key(t);
          return (
            <button key={name} onClick={() => onChange({ from: key(f), to: key(t) })}
              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold ${active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{name}</button>
          );
        })}
      </div>
      <input type="date" className="input w-auto py-1.5" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
      <span className="text-slate-400">–</span>
      <input type="date" className="input w-auto py-1.5" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
    </div>
  );
}

/** Render children into the hidden print area and open the print dialog. */
export function usePrint() {
  const [content, setContent] = useState(null);
  useEffect(() => {
    if (!content) return;
    const t = setTimeout(() => { window.print(); setContent(null); }, 50);
    return () => clearTimeout(t);
  }, [content]);
  const portal = content ? createPortal(content, document.getElementById('print-area')) : null;
  return [setContent, portal];
}

export const COLORS = ['#64748b', '#dc2626', '#ea580c', '#d97706', '#65a30d', '#059669', '#0891b2', '#2563eb', '#7c3aed', '#c026d3', '#be185d', '#92400e'];

export function ColorPicker({ value, onChange }) {
  return (
    <div className="flex flex-wrap gap-2">
      {COLORS.map((c) => (
        <button key={c} type="button" onClick={() => onChange(c)} style={{ background: c }} aria-label={c}
          className={`h-8 w-8 rounded-full ring-offset-2 ${value === c ? 'ring-2 ring-slate-900' : ''}`} />
      ))}
    </div>
  );
}
