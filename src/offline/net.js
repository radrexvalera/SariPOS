// Is the server reachable? Every Supabase request reports here (see
// lib/supabase.js): any answer means online, a failed or timed-out request
// means offline.
const listeners = new Set();
let online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

export const isOnline = () => online;
export function setOnline(value) {
  if (value === online) return;
  online = value;
  listeners.forEach((fn) => fn(online));
}
export function onNetChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** A failure caused by the connection (not an answer from the server). */
export function isNetworkError(e) {
  const msg = String(e?.message || e || '');
  return e?.name === 'AbortError' || e?.name === 'TimeoutError'
    || /Failed to fetch|NetworkError|Load failed|fetch failed|Network request failed|timed out|No internet|aborted/i.test(msg);
}

const TIMEOUT_MS = 20000;

/** fetch with a timeout that fails fast when the phone knows it is offline. */
export async function netFetch(input, init = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    setOnline(false);
    throw new TypeError('Failed to fetch (offline)');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('The request timed out', 'TimeoutError')), TIMEOUT_MS);
  const outer = init.signal;
  if (outer) outer.addEventListener('abort', () => ctrl.abort(outer.reason), { once: true });
  try {
    const res = await fetch(input, { ...init, signal: ctrl.signal });
    setOnline(true);
    return res;
  } catch (e) {
    if (!outer?.aborted) setOnline(false);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => setOnline(false));
  // 'online' only means a network is there; the next request confirms it.
}
