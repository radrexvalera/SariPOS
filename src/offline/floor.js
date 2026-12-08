// The store floor on this phone: works with or without signal.
//  - The menu and the signed-in user are kept on the phone (last known copy).
//  - Shifts, cash in/out and sales are recorded here first, then uploaded
//    through the outbox (sync_shift / sync_sale in 0011_offline.sql).
//  - Receipt numbers are made here: <4 letters of this login>-<number>.
//  - PINs of people who logged in here with signal are kept hashed, so they
//    can log in again without signal (the owner chose this).
import { db } from '../lib/supabase';
import { buildSale, salePayload, shiftSummary } from '../../shared/sale.js';
import { idbGet, idbSet } from './idb';
import { enqueue, flush, onUploaded } from './outbox';
import { isNetworkError } from './net';

let scope = null;  // {storeId, uid, client: 'device'|'account'}
/** Set by the auth context once it knows the store and the login. */
export const setFloorScope = (s) => { scope = s; adopted = false; };
const need = () => { if (!scope?.storeId) throw new Error('This device is not linked to a store'); return scope; };
const key = (name) => `${name}:${need().storeId}:${scope.uid}`;

/* ---------- Last known copies ---------- */
export const saveMe = (uid, me) => idbSet(`me:${uid}`, me).catch(() => {});
export const loadMe = (uid) => idbGet(`me:${uid}`);
export const saveCatalog = (storeId, catalog) => idbSet(`catalog:${storeId}`, catalog).catch(() => {});
export const loadCatalog = (storeId) => idbGet(`catalog:${storeId}`);
export const saveCustomers = (storeId, list) => idbSet(`customers:${storeId}`, list).catch(() => {});
export const loadCustomers = (storeId) => idbGet(`customers:${storeId}`);

/* ---------- Who is logged in at the register on this phone ---------- */
export const getFloorUser = (storeId, uid) => idbGet(`user:${storeId}:${uid}`);
export const setFloorUser = (storeId, uid, employee) => idbSet(`user:${storeId}:${uid}`, employee || null);

/* ---------- Offline PINs ---------- */
const PIN_DAYS = 30;            // a PIN learned here works offline for 30 days after its last online login
const LOCK_AFTER = 8;
const LOCK_MS = 5 * 60 * 1000;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function hashPin(pin, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const keyMat = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 150000 }, keyMat, 256));
}

/** After a successful online PIN login: remember it for offline logins. */
export async function rememberPin(storeId, pin, employee) {
  if (!crypto?.subtle) return;
  const list = ((await idbGet(`pins:${storeId}`)) || []).filter((p) => p.employee.id !== employee.id);
  // The same PIN cached for someone else is out of date (PINs are unique in a store).
  const fresh = [];
  for (const p of list) if ((await hashPin(pin, p.salt)) !== p.hash) fresh.push(p);
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  fresh.push({ employee, salt, hash: await hashPin(pin, salt), at: Date.now() });
  await idbSet(`pins:${storeId}`, fresh);
  await idbSet(`pinfail:${storeId}`, null);
}

/** Offline PIN check. Returns the employee, or throws a message for the PIN pad. */
export async function checkPinOffline(storeId, pin) {
  const fail = (await idbGet(`pinfail:${storeId}`)) || { count: 0, until: 0 };
  if (fail.until > Date.now()) throw new Error('Too many wrong PINs. Try again in a few minutes.');
  const list = ((await idbGet(`pins:${storeId}`)) || []).filter((p) => Date.now() - p.at < PIN_DAYS * 86400000);
  for (const p of list) {
    if ((await hashPin(pin, p.salt)) === p.hash) {
      await idbSet(`pinfail:${storeId}`, null);
      if (p.employee.role === 'staff') throw new Error('This employee has no register access. Use the Time Clock instead.');
      if (p.employee.active === false) throw new Error('Wrong PIN');
      return p.employee;
    }
  }
  const count = fail.count + 1;
  await idbSet(`pinfail:${storeId}`, { count: count >= LOCK_AFTER ? 0 : count, until: count >= LOCK_AFTER ? Date.now() + LOCK_MS : 0 });
  throw new Error(list.length ? 'Wrong PIN (no signal: only people who logged in on this phone before can log in now)'
    : 'No signal. Log in once with signal on this phone, then it works offline too.');
}

/* ---------- Receipt numbers ---------- */
const prefix = () => need().uid.replace(/-/g, '').slice(0, 4).toUpperCase();
async function nextReceiptNo() {
  const k = `seq:${prefix()}`;
  const n = ((await idbGet(k)) || 0) + 1;
  await idbSet(k, n);
  return `${prefix()}-${String(n).padStart(4, '0')}`;
}
/** Online: continue after the highest number already uploaded (e.g. after the phone's data was cleared). */
async function syncReceiptSeq() {
  const { data, error } = await db().rpc('device_receipt_max', { p_prefix: prefix() });
  if (error) return;
  const k = `seq:${prefix()}`;
  if ((data || 0) > ((await idbGet(k)) || 0)) await idbSet(k, data);
}

/* ---------- Shift and sales journal ---------- */
const readShift = () => idbGet(key('shift'));
const writeShift = (s) => idbSet(key('shift'), s || null);
const readJournal = async () => (await idbGet(key('journal'))) || [];
async function writeJournal(list) {
  // Keep 3 days, plus anything not uploaded yet or in the open shift.
  const shift = await readShift();
  const cutoff = Date.now() - 3 * 86400000;
  await idbSet(key('journal'), list.filter((s) => s.pending || s.shift_id === shift?.id || new Date(s.created_at).getTime() > cutoff));
}

const summary = async (shift) => {
  if (!shift) return null;
  const sales = (await readJournal()).filter((s) => s.shift_id === shift.id);
  return { ...shiftSummary(shift, sales, shift.movements || []), local: true };
};

let adopted = false;
/**
 * With signal, the first time: take over a shift this phone (or, before
 * offline mode, the store) already has open on the server, and continue the
 * receipt numbers.
 */
async function adoptServerShift() {
  if (adopted) return;
  adopted = true;
  try {
    await syncReceiptSeq();
    if (await readShift()) return;
    const { data, error } = await db().rpc('shift_current');
    if (error || !data) return;
    const { id, opened_at, opening_cash, opened_by_name, payments, movements, cash_sales, cash_refunds, cash_in, cash_out, totals } = data;
    await writeShift({ id, opened_at, opening_cash, opened_by_name, movements: [], uploaded: true,
      baseline: { payments, movements, cash_sales, cash_refunds, cash_in, cash_out, totals } });
  } catch (e) {
    if (!isNetworkError(e)) console.warn('Shift check', e);
    adopted = false;
  }
}

export async function currentShift() {
  await adoptServerShift();
  return summary(await readShift());
}

const actor = (user) => ({ employee_id: user?.id || null });
const opts = (label) => ({ client: need().client, label });

export async function openShift(openingCash, user) {
  if (await readShift()) throw new Error('A shift is already open');
  const shift = { id: crypto.randomUUID(), opened_at: new Date().toISOString(), opening_cash: Number(openingCash) || 0, opened_by_name: user?.name || null, movements: [] };
  await writeShift(shift);
  await enqueue('shift', { op: 'open', id: shift.id, opening_cash: shift.opening_cash, opened_at: shift.opened_at, ...actor(user) }, opts('Shift opened'));
  return summary(shift);
}

export async function cashMovement(type, amount, note, user) {
  const shift = await readShift();
  if (!shift) throw new Error('No open shift');
  if (!['in', 'out'].includes(type) || !(Number(amount) > 0)) throw new Error('Enter an amount');
  const m = { id: crypto.randomUUID(), type, amount: Number(amount), note: note || null, created_at: new Date().toISOString(), employee_name: user?.name || null };
  shift.movements = [...(shift.movements || []), m];
  await writeShift(shift);
  await enqueue('shift', { op: 'cash', id: m.id, shift_id: shift.id, type, amount: m.amount, note: m.note, created_at: m.created_at, ...actor(user) },
    opts(type === 'in' ? 'Pay in' : 'Pay out'));
  return summary(shift);
}

export async function closeShift(actualCash, notes, user) {
  const shift = await readShift();
  if (!shift) throw new Error('No open shift');
  const closed = { ...shift, closed_at: new Date().toISOString(), actual_cash: Number(actualCash) || 0, notes: notes || null };
  const result = { ...(await summary(closed)), closed_by_name: user?.name || null };
  await enqueue('shift', { op: 'close', shift_id: shift.id, actual_cash: closed.actual_cash, notes: closed.notes, closed_at: closed.closed_at, ...actor(user) },
    opts('Shift closed'));
  await writeShift(null);
  return result;
}

/** Records a sale on the phone and queues it for upload. Returns the receipt. */
export async function sell({ cart, totals, settings, user, payment_type, amount_paid, note }) {
  const shift = await readShift();
  if ((settings?.require_shift ?? true) && !shift) throw new Error('Open a shift before making sales');
  if (!cart.lines.length) throw new Error('The cart is empty');
  const sale = {
    ...buildSale({ id: crypto.randomUUID(), receipt_no: await nextReceiptNo(), created_at: new Date().toISOString(),
      cart, totals, settings, user, shift_id: shift?.id || null, payment_type, amount_paid, note }),
    pending: true,
  };
  await writeJournal([...(await readJournal()), sale]);
  await enqueue('sale', salePayload(sale), { ...opts(`Sale ${sale.receipt_no}`), meta: { journal: key('journal') } });
  return sale;
}

onUploaded('sale', async (entry, result) => {
  const k = entry.meta?.journal;
  if (!k) return;
  const list = (await idbGet(k)) || [];
  const s = list.find((x) => x.id === entry.payload.id);
  if (s) { s.pending = false; if (result?.receipt_no) s.receipt_no = result.receipt_no; await idbSet(k, list); }
});

/** A refund done online on this phone counts in the phone's shift too. */
export async function recordRefund(refund) {
  const shift = await readShift();
  if (!shift || refund.shift_id !== shift.id) return;
  await writeJournal([...(await readJournal()), { ...refund, pending: false }]);
}

/** This phone's recent sales (newest first), optionally between two ISO times. */
export async function localSales(from, to) {
  return (await readJournal())
    .filter((s) => (!from || s.created_at >= from) && (!to || s.created_at < to))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}
export const localSale = async (id) => (await readJournal()).find((s) => s.id === id) || null;

/* ---------- Time clock without signal ---------- */
export const saveClockStatus = (storeId, status) => idbSet(`clock:${storeId}`, status).catch(() => {});
export const loadClockStatus = (storeId) => idbGet(`clock:${storeId}`);

/** Whose PIN is this, among the PINs learned on this phone? (no lockout: it only picks a name to show) */
export async function pinOwner(storeId, pin) {
  if (!crypto?.subtle) return null;
  for (const p of (await idbGet(`pins:${storeId}`)) || []) if ((await hashPin(pin, p.salt)) === p.hash) return p.employee;
  return null;
}

/**
 * Saves a time clock punch to upload later (sync_punch in 0014_offline_punch.sql).
 * The server matches the face or PIN then and clocks the person in or out at this time.
 */
export async function savePunch({ method, descriptor, pin, photo, name }) {
  const { storeId, client } = need();
  const at = new Date().toISOString();
  const id = crypto.randomUUID();
  const label = `Time clock · ${name || (method === 'face' ? 'face' : 'PIN')} · ${new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  await enqueue('punch', { id, method, at, photo: photo || null, ...(method === 'face' ? { descriptor } : { pin }) },
    { client, label, meta: { store_id: storeId } });
  return { id, at };
}

/** Called once the app knows it is online for this store. */
export function whenOnline() {
  adoptServerShift();
  flush();
}
