// Service worker registration and the "new version ready" banner state.
import { useSyncExternalStore } from 'react';

let updateReady = false;
let registration = null;
const listeners = new Set();
const set = (v) => { updateReady = v; listeners.forEach((l) => l()); };

export const useUpdateReady = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => updateReady);

function watch(reg) {
  // Only an update when an older version already runs the page (not the first install).
  if (reg.waiting && navigator.serviceWorker.controller) set(true);
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) set(true);
    });
  });
}

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      registration = reg;
      watch(reg);
      const check = () => reg.update().catch(() => {});
      setInterval(check, 30 * 60000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    }).catch(() => { /* no service worker (private mode, old browser): works online only */ });
  });
  // Sales waiting to upload live in IndexedDB: ask the browser not to clear it when space is low.
  navigator.storage?.persist?.().catch(() => {});
}

/** Switches to the waiting version and reloads. The cart and saved sales stay on the phone. */
export function applyUpdate() {
  const waiting = registration?.waiting;
  if (!waiting) { window.location.reload(); return; }
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
  waiting.postMessage('SKIP_WAITING');
}
