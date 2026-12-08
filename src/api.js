// The pages call api.get('/items'), api.post('/sales', …) and so on. This file
// maps those paths onto Supabase: table queries (protected by row-level
// security) and database functions (RPCs) defined in supabase/migrations.
// Payroll is computed here in the browser with shared/payroll.js; only the
// owner can read or write payroll tables.
import { db } from './lib/supabase';
import { analyseRecord, computePay, parseLocalDate, PERIOD_SHARE } from '../shared/payroll.js';
import { withDefaults } from '../shared/settings.js';
import { isNetworkError, isOnline } from './offline/net';
import * as floor from './offline/floor';

let session = { store: null };
/** Set by the auth context: the current store, its settings and the register user. */
export const setSession = (s) => { session = s || { store: null }; };

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

/* ---------- Errors ---------- */
function friendly(err) {
  const msg = err?.message || String(err);
  if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(msg)) return 'No internet connection. Check your connection and try again.';
  if (/row-level security|permission denied/i.test(msg)) return 'You do not have permission for this';
  if (/duplicate key/i.test(msg)) return 'That already exists';
  if (/violates foreign key/i.test(msg)) return 'That is still in use, or was removed';
  if (/JWT expired|invalid JWT/i.test(msg)) return 'Your session expired. Please log in again.';
  return msg;
}
const fail = (message) => { throw new Error(message); };

function check({ data, error }) {
  if (error) {
    const message = friendly(error);
    if (/log in with your PIN first|not linked to a store/i.test(message)) onUnauthorized();
    throw Object.assign(new Error(message), { code: error.code });
  }
  return data;
}

const rpc = async (fn, args = {}) => check(await db().rpc(fn, args));
const table = (name) => db().from(name);
const one = async (q) => check(await q.select().single());
const OK = { ok: true };

/** RPCs that report a wrong PIN as {ok:false} (so the lockout counter is kept). */
const okOrThrow = (r) => (r && r.ok === false ? fail(r.error || 'Something went wrong') : r);

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k] === '' ? null : o[k]]));
const num = (v, d = 0) => (v === '' || v == null || isNaN(Number(v)) ? d : Number(v));

/* ---------- Photos (Supabase Storage, private bucket) ---------- */
const BUCKET = 'photos';

async function uploadPhoto(dataUrl) {
  if (!dataUrl || !session.store?.id) return null;
  if (!dataUrl.startsWith('data:')) return dataUrl; // already a storage path
  const blob = await (await fetch(dataUrl)).blob();
  const path = `${session.store.id}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.jpg`;
  const { error } = await db().storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg' });
  if (error) { console.warn('Photo upload failed', error); return null; }
  return path;
}

const signedCache = new Map(); // path -> { url, until }

/** Replaces storage paths in the given fields with short-lived signed URLs. */
async function signPhotos(rows, fields) {
  const list = Array.isArray(rows) ? rows : [rows];
  const now = Date.now();
  const paths = [...new Set(list.flatMap((r) => fields.map((f) => r?.[f])).filter((p) => p && !p.startsWith('data:') && !p.startsWith('http')))];
  const missing = paths.filter((p) => !(signedCache.get(p)?.until > now));
  if (missing.length) {
    const { data } = await db().storage.from(BUCKET).createSignedUrls(missing, 3600);
    (data || []).forEach((d) => d.signedUrl && signedCache.set(d.path, { url: d.signedUrl, until: now + 50 * 60 * 1000 }));
  }
  for (const r of list) {
    for (const f of fields) {
      const p = r?.[f];
      if (p && signedCache.has(p)) r[f] = signedCache.get(p).url;
      else if (p && !p.startsWith('data:') && !p.startsWith('http')) r[f] = null;
    }
  }
  return rows;
}

/* ---------- Catalog ---------- */
async function loadItems({ active, id } = {}) {
  let q = table('items').select('*').order('name');
  if (active) q = q.eq('active', true);
  if (id) q = q.eq('id', id);
  const [items, variants, links] = await Promise.all([
    q.then(check),
    table('item_variants').select('*').order('sort').then(check),
    table('item_modifier_groups').select('item_id, group_id').then(check),
  ]);
  return items.map((it) => ({
    ...it,
    variants: variants.filter((v) => v.item_id === it.id),
    modifier_group_ids: links.filter((l) => l.item_id === it.id).map((l) => l.group_id),
  }));
}

async function loadGroups(id) {
  let q = table('modifier_groups').select('*').order('name');
  if (id) q = q.eq('id', id);
  const [groups, options] = await Promise.all([q.then(check), table('modifier_options').select('*').order('sort').then(check)]);
  return groups.map((g) => ({ ...g, options: options.filter((o) => o.group_id === g.id) }));
}

const loadDeals = async (active) => {
  let q = table('deals').select('*').order('created_at');
  if (active) q = q.eq('active', true);
  return check(await q);
};

function dealFields(b = {}) {
  const ids = (a) => [...new Set((Array.isArray(a) ? a : []).filter(Boolean))];
  const qty = Math.floor(Number(b.qty));
  if (!b.name?.trim()) fail('Give the deal a name');
  if (!(qty >= 2)) fail('A bundle needs at least 2 items');
  if (!(Number(b.price) >= 0) || b.price === '') fail('Enter the bundle price');
  if (!ids(b.item_ids).length && !ids(b.category_ids).length) fail('Choose the items or categories the deal applies to');
  return { name: b.name.trim(), qty, price: Number(b.price), item_ids: ids(b.item_ids), category_ids: ids(b.category_ids), active: b.active ?? true };
}

function discountFields(b = {}) {
  if (!b.name?.trim() || !['percent', 'amount'].includes(b.type)) fail('Name and type are required');
  return { name: b.name.trim(), type: b.type, value: num(b.value), active: b.active ?? true };
}

function categoryFields(b = {}) {
  if (!b.name?.trim()) fail('Name is required');
  return { name: b.name.trim(), color: b.color || '#64748b', sort: num(b.sort) };
}

function customerFields(b = {}) {
  if (!b.name?.trim()) fail('Name is required');
  return { name: b.name.trim(), ...pick(b, ['phone', 'email', 'notes']) };
}

/* ---------- Employees, attendance ---------- */
const signEmployees = (list) => signPhotos(list, ['face_photo']);

/** Adds late / worked / overtime minutes. Rows carry the employee's schedule fields. */
const withMinutes = (rows) => rows.map((a) => {
  const x = analyseRecord(a, a, session.settings);
  return { ...a, late_minutes: x.lateMin, worked_minutes: x.workedMin, regular_minutes: x.regularMin, ot_minutes: x.otMin };
});

/* ---------- Payroll (computed in the browser, owner only) ---------- */
async function periodRecords(start, end, employeeIds) {
  const from = parseLocalDate(start);
  const to = parseLocalDate(end);
  to.setDate(to.getDate() + 1);
  let q = table('attendance').select('*').gte('clock_in', from.toISOString()).lt('clock_in', to.toISOString()).order('clock_in');
  if (employeeIds) q = q.in('employee_id', employeeIds);
  return check(await q);
}

function computeItem(run, emp, records, settings, adj) {
  const result = computePay(emp, records.filter((r) => r.employee_id === emp.id),
    { start: run.period_start, end: run.period_end, frequency: run.frequency }, settings, adj);
  result.employee = {
    name: emp.name, position: emp.position, sss_no: emp.sss_no, philhealth_no: emp.philhealth_no, pagibig_no: emp.pagibig_no, tin: emp.tin,
  };
  return result;
}

const itemRow = (result, adj) => ({
  data: result,
  other_earnings: num(adj.other_earnings), other_deductions: num(adj.other_deductions), adjustment_note: adj.adjustment_note || null,
  gross: result.gross, total_deductions: result.total_deductions, net: result.net,
});

const employeesById = async () => Object.fromEntries((await rpc('list_employees')).map((e) => [e.id, e]));

async function getRun(id) {
  const run = check(await table('payroll_runs').select('*').eq('id', id).maybeSingle());
  if (!run) fail('Payroll run not found');
  const [items, emps] = await Promise.all([
    table('payroll_items').select('*').eq('run_id', id).then(check),
    employeesById(),
  ]);
  run.created_by_name = emps[run.created_by]?.name || null;
  run.items = items.sort((a, b) => (a.data?.employee?.name || '').localeCompare(b.data?.employee?.name || ''));
  run.totals = run.items.reduce((t, i) => ({
    gross: t.gross + i.gross, deductions: t.deductions + i.total_deductions, net: t.net + i.net,
    employer: t.employer + (i.data.employer || []).reduce((s, x) => s + x.amount, 0),
  }), { gross: 0, deductions: 0, net: 0, employer: 0 });
  return run;
}

async function draftRun(id) {
  const run = await getRun(id);
  if (run.status !== 'draft') fail('Finalized payroll cannot be changed');
  return run;
}

async function recompute(run, items) {
  const emps = await employeesById();
  const records = await periodRecords(run.period_start, run.period_end, items.map((i) => i.employee_id));
  for (const [it, adj] of items.map((i) => [i, i.adj || i])) {
    const emp = emps[it.employee_id];
    if (!emp) continue;
    const row = itemRow(computeItem(run, emp, records, session.settings, adj), adj);
    check(await table('payroll_items').update(row).eq('id', it.id));
  }
  return getRun(run.id);
}

/** A local sale as a row of the receipts list (the fields list_sales gives). */
const listRow = (s) => ({
  id: s.id, receipt_no: s.receipt_no, kind: s.kind, created_at: s.created_at, employee_name: s.employee_name,
  customer_name: s.customer_name, payment_type: s.payment_type, order_type: s.order_type, total: s.total,
  refund_count: (s.refunds || []).length, pending: Boolean(s.pending),
});

/* ---------- Routes ---------- */
// [method, pattern, handler(params, body, query)]
const ROUTES = [
  /* catalog */
  ['GET', '/catalog', async () => {
    // The menu is kept on the phone, so the register opens without signal.
    const storeId = session.store?.id;
    try {
      const [categories, items, modifier_groups, discounts, deals] = await Promise.all([
        table('categories').select('*').order('sort').order('name').then(check),
        loadItems({ active: true }),
        loadGroups(),
        table('discounts').select('*').eq('active', true).order('name').then(check),
        loadDeals(true),
      ]);
      const catalog = { categories, items, modifier_groups, discounts, deals };
      if (storeId) floor.saveCatalog(storeId, catalog);
      return catalog;
    } catch (e) {
      const saved = isNetworkError(e) && storeId ? await floor.loadCatalog(storeId) : null;
      if (saved) return { ...saved, offline: true };
      throw e;
    }
  }],
  ['GET', '/items', () => loadItems()],
  ['POST', '/items', async (_, b) => (await loadItems({ id: await rpc('save_item', { p: b }) }))[0]],
  ['PUT', '/items/:id', async ({ id }, b) => (await loadItems({ id: await rpc('save_item', { p: { ...b, id } }) }))[0]],
  ['DELETE', '/items/:id', async ({ id }) => { check(await table('items').delete().eq('id', id)); return OK; }],
  ['POST', '/items/:id/adjust', async ({ id }, b) => {
    await rpc('adjust_stock', { p_item: id, p_mode: b.mode, p_quantity: num(b.quantity), p_reason: b.reason || null, p_note: b.note || null });
    return (await loadItems({ id }))[0];
  }],
  ['GET', '/stock-adjustments', async () => {
    const [rows, items, emps] = await Promise.all([
      table('stock_adjustments').select('*').order('created_at', { ascending: false }).limit(200).then(check),
      table('items').select('id, name').then(check),
      rpc('list_employees'),
    ]);
    const name = (list, id) => list.find((x) => x.id === id)?.name || null;
    return rows.map((r) => ({ ...r, item_name: name(items, r.item_id), employee_name: name(emps, r.employee_id) }));
  }],

  ['GET', '/categories', async () => {
    const [cats, items] = await Promise.all([
      table('categories').select('*').order('sort').order('name').then(check),
      table('items').select('category_id').then(check),
    ]);
    return cats.map((c) => ({ ...c, item_count: items.filter((i) => i.category_id === c.id).length }));
  }],
  ['POST', '/categories', (_, b) => one(table('categories').insert(categoryFields(b)))],
  ['PUT', '/categories/:id', ({ id }, b) => one(table('categories').update(categoryFields(b)).eq('id', id))],
  ['DELETE', '/categories/:id', async ({ id }) => { check(await table('categories').delete().eq('id', id)); return OK; }],

  ['GET', '/modifiers', () => loadGroups()],
  ['POST', '/modifiers', async (_, b) => (await loadGroups(await rpc('save_modifier_group', { p: b })))[0]],
  ['PUT', '/modifiers/:id', async ({ id }, b) => (await loadGroups(await rpc('save_modifier_group', { p: { ...b, id } })))[0]],
  ['DELETE', '/modifiers/:id', async ({ id }) => { check(await table('modifier_groups').delete().eq('id', id)); return OK; }],

  ['GET', '/discounts', async () => check(await table('discounts').select('*').order('name'))],
  ['POST', '/discounts', (_, b) => one(table('discounts').insert(discountFields(b)))],
  ['PUT', '/discounts/:id', ({ id }, b) => one(table('discounts').update(discountFields(b)).eq('id', id))],
  ['DELETE', '/discounts/:id', async ({ id }) => { check(await table('discounts').delete().eq('id', id)); return OK; }],

  ['GET', '/deals', () => loadDeals()],
  ['POST', '/deals', (_, b) => one(table('deals').insert(dealFields(b)))],
  ['PUT', '/deals/:id', ({ id }, b) => one(table('deals').update(dealFields(b)).eq('id', id))],
  ['DELETE', '/deals/:id', async ({ id }) => { check(await table('deals').delete().eq('id', id)); return OK; }],

  ['GET', '/customers', async (_, __, q) => {
    // The full list is kept on the phone, so the register can attach a customer without signal.
    const text = q.get('q') || '';
    const storeId = session.store?.id;
    try {
      const list = await rpc('list_customers', { p_q: text });
      if (!text && storeId) floor.saveCustomers(storeId, list);
      return list;
    } catch (e) {
      const saved = isNetworkError(e) && storeId ? await floor.loadCustomers(storeId) : null;
      if (!saved) throw e;
      const t = text.toLowerCase();
      return Object.assign(saved.filter((c) => !t || [c.name, c.phone, c.email].some((v) => (v || '').toLowerCase().includes(t))), { offline: true });
    }
  }],
  ['POST', '/customers', (_, b) => one(table('customers').insert(customerFields(b)))],
  ['PUT', '/customers/:id', ({ id }, b) => one(table('customers').update(customerFields(b)).eq('id', id))],
  ['DELETE', '/customers/:id', async ({ id }) => { check(await table('customers').delete().eq('id', id)); return OK; }],

  /* selling */
  ['GET', '/sales', async (_, __, q) => {
    // The store's receipts from the server, plus this phone's not uploaded yet
    // (or only this phone's recent ones, without signal).
    const from = q.get('from'); const to = q.get('to'); const text = (q.get('q') || '').toLowerCase();
    const local = (await floor.localSales(from, to).catch(() => []))
      .filter((s) => !text || s.receipt_no.toLowerCase().includes(text) || (s.customer_name || '').toLowerCase().includes(text))
      .map(listRow);
    try {
      const rows = await rpc('list_sales', { p_from: from, p_to: to, p_q: q.get('q') || null });
      const have = new Set(rows.map((r) => r.id));
      return [...local.filter((r) => r.pending && !have.has(r.id)), ...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
    } catch (e) {
      if (!isNetworkError(e)) throw e;
      return Object.assign(local, { offline: true });
    }
  }],
  ['GET', '/sales/:id', async ({ id }) => {
    const local = await floor.localSale(id).catch(() => null);
    if (local?.pending) return local;
    try { return await rpc('get_sale', { p_id: id }); } catch (e) {
      if (local && isNetworkError(e)) return local;
      throw e;
    }
  }],
  // A sale is recorded on the phone first and uploaded by the outbox (works without signal).
  ['POST', '/sales', (_, b) => floor.sell({
    cart: b.cart, totals: b.totals, settings: session.settings, user: session.user,
    payment_type: b.payment_type, amount_paid: b.amount_paid, note: b.note || null,
  })],
  ['POST', '/sales/:id/refund', async ({ id }, b) => {
    if ((await floor.localSale(id).catch(() => null))?.pending) fail('This sale is not uploaded yet. Refund it once the phone has signal and the sale is uploaded.');
    const refund = await rpc('refund_sale', { p_sale: id, p_lines: b.lines, p_restock: b.restock ?? true, p_reason: b.reason || null });
    floor.recordRefund(refund).catch(() => {});
    return refund;
  }],

  ['GET', '/tickets', async () => check(await table('open_tickets').select('*').order('updated_at', { ascending: false }))],
  ['POST', '/tickets', async (_, b) => {
    const row = { name: b.name, data: b.data };
    return b.id ? one(table('open_tickets').update(row).eq('id', b.id)) : one(table('open_tickets').insert(row));
  }],
  ['DELETE', '/tickets/:id', async ({ id }) => { check(await table('open_tickets').delete().eq('id', id)); return OK; }],

  ['GET', '/shifts', () => rpc('shift_list')],
  // This phone's shift: kept on the phone, uploaded by the outbox.
  ['GET', '/shifts/current', () => floor.currentShift()],
  ['POST', '/shifts/open', (_, b) => floor.openShift(num(b.opening_cash), session.user)],
  ['POST', '/shifts/cash', (_, b) => floor.cashMovement(b.type, num(b.amount), b.note || null, session.user)],
  ['POST', '/shifts/close', (_, b) => floor.closeShift(num(b.actual_cash), b.notes || null, session.user)],

  ['GET', '/reports/summary', (_, __, q) => rpc('report_summary', { p_from: q.get('from'), p_to: q.get('to'), p_tz: num(q.get('tz')) })],

  ['PUT', '/settings', async (_, b) => {
    const { printer, ...data } = b; // printer preferences stay on each device
    void printer;
    const row = await one(table('store_settings').update({ data }).eq('store_id', session.store.id));
    return withDefaults(row.data);
  }],

  /* people */
  ['GET', '/employees', async () => signEmployees(await rpc('list_employees'))],
  ['POST', '/employees', (_, b) => rpc('save_employee', { p: b })],
  ['PUT', '/employees/:id', ({ id }, b) => rpc('save_employee', { p: { ...b, id } })],
  ['PUT', '/employees/:id/face', async ({ id }, b) => rpc('enroll_face', { p_employee: id, p_descriptors: b.descriptors, p_photo: await uploadPhoto(b.photo) })],
  ['DELETE', '/employees/:id/face', ({ id }) => rpc('remove_face', { p_employee: id })],

  ['GET', '/attendance', async (_, __, q) => signPhotos(withMinutes(await rpc('list_attendance', {
    p_from: q.get('from'), p_to: q.get('to'), p_employee: q.get('employee_id') || null, p_mine: false,
  })), ['in_photo', 'out_photo'])],
  ['GET', '/attendance/reviews', async () => signPhotos(await rpc('punch_reviews'), ['photo'])],
  ['POST', '/attendance/reviews/:id/dismiss', async ({ id }) => { await rpc('dismiss_punch_review', { p_id: id }); return OK; }],
  ['GET', '/attendance/mine', async () => withMinutes(await rpc('list_attendance', { p_mine: true }))],
  ['POST', '/attendance', (_, b) => rpc('save_attendance', { p: b })],
  ['PUT', '/attendance/:id', ({ id }, b) => rpc('save_attendance', { p: { ...b, id } })],
  ['DELETE', '/attendance/:id', async ({ id }) => { check(await table('attendance').delete().eq('id', id)); return OK; }],

  ['GET', '/timeclock/status', async () => {
    let s;
    try {
      s = await rpc('timeclock_status');
    } catch (e) {
      if (!isNetworkError(e)) throw e;
      const last = await floor.loadClockStatus(session.store?.id);
      return { on_duty: [], enrolled: 0, ...last, offline: true, cached: Boolean(last) };
    }
    floor.saveClockStatus(session.store?.id, { ...s, on_duty: s.on_duty.map((x) => ({ ...x, face_photo: null })) });
    await signPhotos(s.on_duty, ['face_photo']).catch(() => {});
    return s;
  }],
  ['POST', '/timeclock/identify', async (_, b) => {
    const r = await rpc('timeclock_identify', { p_descriptor: b.descriptor });
    if (r.match) await signPhotos(r.match, ['face_photo']);
    return r;
  }],
  ['POST', '/timeclock/punch', async (_, b) => {
    // No signal: keep the punch on this device; the server matches it when it uploads.
    const offline = async () => {
      const name = b.method === 'pin' ? (await floor.pinOwner(session.store?.id, b.pin))?.name : b.name;
      const saved = await floor.savePunch({ ...b, name });
      return { offline: true, time: saved.at, employee: name ? { name } : null };
    };
    if (!isOnline()) return offline();
    let r;
    try {
      r = okOrThrow(await rpc('timeclock_punch', { p: { ...b, photo: await uploadPhoto(b.photo) } }));
    } catch (e) {
      if (isNetworkError(e)) return offline();
      throw e;
    }
    if (r.record && r.employee) {
      const x = analyseRecord(r.action === 'out' ? r.record : { ...r.record, clock_out: null }, r.employee, session.settings);
      r.late_minutes = r.action === 'in' ? x.lateMin : 0;
      r.worked_minutes = r.action === 'out' ? x.workedMin : 0;
    }
    if (r.employee) await signPhotos(r.employee, ['face_photo']);
    return r;
  }],

  /* payroll */
  ['GET', '/payroll/runs', async () => {
    const [runs, items] = await Promise.all([
      table('payroll_runs').select('*').order('period_start', { ascending: false }).order('created_at', { ascending: false }).then(check),
      table('payroll_items').select('run_id, gross, net').then(check),
    ]);
    return runs.map((r) => {
      const mine = items.filter((i) => i.run_id === r.id);
      return { ...r, employees: mine.length, gross: mine.reduce((s, i) => s + i.gross, 0), net: mine.reduce((s, i) => s + i.net, 0) };
    });
  }],
  ['POST', '/payroll/runs', async (_, b) => {
    const { period_start, period_end, frequency, employee_ids, notes } = b;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(period_start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(period_end || '') || period_end < period_start) {
      fail('Choose a valid pay period');
    }
    const freq = PERIOD_SHARE[frequency] ? frequency : session.settings.pay_frequency;
    const emps = (await rpc('list_employees')).filter((e) => e.active && e.rate > 0 && (!employee_ids?.length || employee_ids.includes(e.id)));
    if (!emps.length) fail('No active employees with a pay rate. Set rates in Employees first.');
    const run = await one(table('payroll_runs').insert({ period_start, period_end, frequency: freq, notes: notes || null }));
    try {
      const records = await periodRecords(period_start, period_end, emps.map((e) => e.id));
      const rows = emps.map((e) => ({ run_id: run.id, employee_id: e.id, ...itemRow(computeItem(run, e, records, session.settings, {}), {}) }));
      check(await table('payroll_items').insert(rows));
    } catch (e) {
      await table('payroll_runs').delete().eq('id', run.id);
      throw e;
    }
    return getRun(run.id);
  }],
  ['GET', '/payroll/runs/:id', ({ id }) => getRun(id)],
  ['POST', '/payroll/runs/:id/recalculate', async ({ id }) => {
    const run = await draftRun(id);
    return recompute(run, run.items);
  }],
  ['PUT', '/payroll/items/:id', async ({ id }, b) => {
    const item = check(await table('payroll_items').select('*').eq('id', id).maybeSingle()) || fail('Not found');
    const run = await draftRun(item.run_id);
    return recompute(run, [{ ...item, adj: pick(b, ['other_earnings', 'other_deductions', 'adjustment_note']) }]);
  }],
  ['DELETE', '/payroll/items/:id', async ({ id }) => {
    const item = check(await table('payroll_items').select('run_id').eq('id', id).maybeSingle()) || fail('Not found');
    await draftRun(item.run_id);
    check(await table('payroll_items').delete().eq('id', id));
    return getRun(item.run_id);
  }],
  ['POST', '/payroll/runs/:id/finalize', async ({ id }) => {
    check(await table('payroll_runs').update({ status: 'finalized', finalized_at: new Date().toISOString() }).eq('id', id).eq('status', 'draft'));
    return getRun(id);
  }],
  ['DELETE', '/payroll/runs/:id', async ({ id }) => {
    await draftRun(id);
    check(await table('payroll_runs').delete().eq('id', id));
    return OK;
  }],

  /* platform admin (the SarapPOS operator) */
  ['GET', '/platform/overview', (_, __, q) => rpc('platform_overview', { p_from: q.get('from'), p_to: q.get('to') })],
  ['POST', '/platform/stores', (_, b) => rpc('platform_create_store', { p: b })],
  ['PUT', '/platform/stores/:id', ({ id }, b) => rpc('platform_update_store', { p_store: id, p: b })],
  ['POST', '/platform/stores/:id/owner-pin', async ({ id }, b) => ({ owner: await rpc('platform_set_owner_pin', { p_store: id, p_pin: b.pin }) })],
  ['POST', '/platform/stores/:id/join-code', async ({ id }) => ({ join_code: await rpc('rotate_join_code', { p_store: id }) })],
  ['POST', '/platform/stores/:id/payments', ({ id }, b) => rpc('platform_record_payment', { p_store: id, p: b })],
  ['DELETE', '/platform/payments/:id', ({ id }) => rpc('platform_delete_payment', { p_payment: id })],
  ['POST', '/platform/plans', (_, b) => rpc('platform_save_plan', { p: b })],
  ['PUT', '/platform/plans/:id', ({ id }, b) => rpc('platform_save_plan', { p: { ...b, id } })],
  ['PUT', '/platform/settings', (_, b) => rpc('platform_save_settings', { p: b })],

  /* subscription and sign-up (store owners) */
  ['GET', '/subscription', () => rpc('my_subscription')],
  ['GET', '/setup/progress', () => rpc('setup_progress')],
  ['PUT', '/setup/guide', (_, b) => rpc('setup_guide_save', { p: b })],
  ['GET', '/signup-options', () => rpc('signup_options')],
  ['POST', '/my-store', (_, b) => rpc('create_my_store', { p: b })],

  /* devices (owner) */
  ['GET', '/devices', async () => {
    const [code, devices, emps] = await Promise.all([
      rpc('store_join_code'),
      table('devices').select('*').order('created_at').then(check),
      rpc('list_employees'),
    ]);
    return { join_code: code, devices: devices.map((d) => ({ ...d, employee_name: emps.find((e) => e.id === d.employee_id)?.name || null })) };
  }],
  ['POST', '/devices/join-code', async () => ({ join_code: await rpc('rotate_join_code') })],
  ['DELETE', '/devices/:id', async ({ id }) => { check(await table('devices').delete().eq('user_id', id)); return OK; }],
].map(([method, pattern, handler]) => {
  const names = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
  return { method, re, names, handler };
});

async function request(method, path, body) {
  const url = new URL(path, 'http://x');
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const m = url.pathname.match(r.re);
    if (!m) continue;
    const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
    try {
      const result = await r.handler(params, body || {}, url.searchParams);
      // Something changed: the setup guide re-checks its progress.
      if (method !== 'GET' && typeof window !== 'undefined') window.dispatchEvent(new Event('sarappos:changed'));
      return result;
    } catch (e) {
      throw e instanceof Error ? Object.assign(e, { message: friendly(e) }) : new Error(friendly(e));
    }
  }
  throw new Error(`Unknown request: ${method} ${url.pathname}`);
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  put: (p, b = {}) => request('PUT', p, b),
  del: (p) => request('DELETE', p),
};

/** Build a query string, skipping empty values. */
export const qs = (o) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  return s ? `?${s}` : '';
};

/** Session RPCs used by the auth context. */
export const session$ = {
  whoami: () => rpc('whoami'),
  enroll: (code, name) => rpc('enroll_device', { p_code: code, p_name: name || null }),
  unenroll: () => rpc('unenroll_device'),
  pinLogin: async (pin) => okOrThrow(await rpc('pin_login', { p_pin: pin })).me,
  pinLogout: () => rpc('pin_logout'),
  claimInvites: () => rpc('claim_invites'),
  createStore: (form) => rpc('create_my_store', { p: form }),
};
