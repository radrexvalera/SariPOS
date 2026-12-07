let currency = '₱';
export const setCurrency = (c) => { currency = c || ''; };

export const money = (n, withSymbol = true) => {
  const v = Number(n || 0);
  const s = Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v < 0 ? '-' : ''}${withSymbol ? currency : ''}${s}`;
};

export const num = (n, d = 2) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: d });

export const dateTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
// A date-only value ('2026-12-22') is a calendar day, not UTC midnight: read it as local.
const asDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : new Date(v));
export const date = (iso) => (iso ? asDate(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
export const time = (iso) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '—');

export const minutesToHM = (m) => {
  m = Math.round(m || 0);
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
};

/** 'YYYY-MM-DD' for a local date. */
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const parseDay = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };

/** Convert a local date range (inclusive day keys) into ISO bounds for the API. */
export const rangeToIso = (fromKey, toKey) => {
  const to = parseDay(toKey);
  to.setDate(to.getDate() + 1);
  return { from: parseDay(fromKey).toISOString(), to: to.toISOString() };
};

/** Local datetime value for <input type="datetime-local">. */
export const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${dayKey(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function downloadCsv(filename, rows) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
