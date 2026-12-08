// The upload queue. Sales and shift actions are saved on the phone first and
// sent to Supabase here, oldest first. Every upload function is idempotent
// (it ignores an id it already has), so a retry after a dropped connection
// never doubles anything.
import { account, device } from '../lib/supabase';
import { idbGet, idbSet } from './idb';
import { isNetworkError, isOnline, onNetChange } from './net';

const KEY = 'outbox';
const MAX_TRIES = 3;          // then the entry is set aside as "failed" so the queue keeps moving
let queue = null;             // in-memory copy of the stored queue
let flushing = null;
const listeners = new Set();
const done = new Map();       // kind -> callback(entry, result)

async function load() {
  if (!queue) queue = (await idbGet(KEY)) || [];
  return queue;
}
const save = () => idbSet(KEY, queue);
const emit = () => listeners.forEach((fn) => fn(status()));

/** {pending, failed, flushing, entries} for the sync pill. */
export function status() {
  const list = queue || [];
  return { pending: list.filter((e) => !e.failed).length, failed: list.filter((e) => e.failed).length, flushing: Boolean(flushing), entries: list };
}
export function onOutboxChange(fn) {
  listeners.add(fn);
  load().then(() => fn(status()));
  return () => listeners.delete(fn);
}
/** Called after an entry of this kind was uploaded. */
export const onUploaded = (kind, fn) => done.set(kind, fn);

const RPC = { sale: 'sync_sale', shift: 'sync_shift', punch: 'sync_punch' };

/** A time clock punch carries its photo as a data URL: put it in storage first (once). */
async function uploadPunchPhoto(c, e) {
  const photo = e.payload.photo;
  if (!photo?.startsWith('data:')) return;
  const blob = await (await fetch(photo)).blob();
  const path = `${e.meta?.store_id}/${e.payload.at.slice(0, 10)}/${e.payload.id}.jpg`;
  let { error } = await c.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
  if (error && isNetworkError(error)) throw error;
  if (error && /exists|duplicate/i.test(`${error.message} ${error.error || ''}`)) error = null;  // uploaded on an earlier try
  if (error) console.warn('Punch photo upload failed', error);
  e.payload.photo = error ? null : path;
  await save();
}

/**
 * Adds an upload. client: 'device' or 'account' (the login that made it).
 * label: shown in the sync list, e.g. "Sale K7F2-0042 · ₱125.00".
 */
export async function enqueue(kind, payload, { client = 'device', label = '', meta = null } = {}) {
  await load();
  queue.push({ id: crypto.randomUUID(), kind, payload, client, label, meta, created_at: new Date().toISOString(), tries: 0 });
  await save();
  emit();
  flush();
}

async function send(e) {
  const c = e.client === 'account' ? account : device;
  const { data: { session } } = await c.auth.getSession();
  if (!session) throw new Error(e.client === 'account' ? 'Sign in with email again to upload this.' : 'This device is no longer linked to the store.');
  if (e.kind === 'punch') await uploadPunchPhoto(c, e);
  const { data, error } = await c.rpc(RPC[e.kind], { p: e.payload });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data;
}

async function run() {
  await load();
  for (;;) {
    const e = queue.find((x) => !x.failed);
    if (!e) break;
    try {
      const result = await send(e);
      queue = queue.filter((x) => x.id !== e.id);
      await save();
      try { await done.get(e.kind)?.(e, result); } catch (err) { console.warn('After upload', err); }
      emit();
    } catch (err) {
      if (isNetworkError(err)) break;       // try again when the signal is back
      e.tries += 1;
      e.error = err.message;
      if (e.tries >= MAX_TRIES) e.failed = true;
      await save();
      emit();
      if (!e.failed) break;                 // a passing server error: retry later, keep the order
    }
  }
}

/** Uploads what is waiting. Safe to call any time. */
export function flush() {
  if (!flushing) {
    flushing = run().catch((err) => console.warn('Sync', err)).finally(() => { flushing = null; emit(); });
    emit();
  }
  return flushing;
}

/** Puts failed entries back in the queue (the user tapped "Try again"). */
export async function retryFailed() {
  await load();
  queue.forEach((e) => { if (e.failed) { e.failed = false; e.tries = 0; } });
  await save();
  emit();
  return flush();
}

/** Removes one entry for good (owner or manager, after reading the error). */
export async function discard(id) {
  await load();
  queue = queue.filter((e) => e.id !== id);
  await save();
  emit();
}

export async function pendingCount(client) {
  await load();
  return queue.filter((e) => !client || e.client === client).length;
}

// Upload when the signal comes back, when the app is shown again, and every 20 s while something waits.
if (typeof window !== 'undefined') {
  onNetChange((up) => { if (up) flush(); });
  window.addEventListener('online', () => flush());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });
  setInterval(() => { if (queue?.some((e) => !e.failed) && (isOnline() || navigator.onLine)) flush(); }, 20000);
}
