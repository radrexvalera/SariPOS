// Offline selling: sales and shift actions recorded on a device and uploaded later.
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createDb, createUser, rows, rpc } from './harness.js';
import { buildSale, cartTotals, salePayload, shiftSummary } from '../../shared/sale.js';

let db, admin, phoneA, phoneB, outsider;
let store, other, items, cashier;

const fails = async (p, msg) => {
  let err = null;
  try { await p; } catch (e) { err = e; }
  expect(err, 'expected an error').not.toBeNull();
  if (msg) expect(err.message).toMatch(msg);
};

const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A sale as the register records it on the device. */
const sale = (n, over = {}) => ({
  id: id(n), receipt_no: `A1B2-${String(n).padStart(4, '0')}`, created_at: '2026-12-01T09:30:00Z',
  employee_id: cashier.id, shift_id: id(900),
  lines: [{ item_id: items.bbq, name: 'Pork Barbecue', modifiers: [], qty: 3, unit_price: 35 },
          { item_id: items.rice, name: 'Plain Rice', modifiers: [], qty: 1, unit_price: 25 }],
  discounts: [{ id: 'deal-x', name: '3 for ₱100', type: 'deal', amount: 5 }],
  subtotal: 130, discount_total: 5, tax_total: 0, total: 125, payment_type: 'Cash', amount_paid: 200,
  ...over,
});

beforeAll(async () => {
  db = await createDb();
  admin = await createUser(db, 'admin@example.com');
  phoneA = await createUser(db);
  phoneB = await createUser(db);
  outsider = await createUser(db);
  store = await as(db, admin, (tx) => rpc(tx, 'platform_create_store', [{ name: 'Ihaw', slug: 'ihaw', owner_name: 'Ciudad', owner_email: 'c@example.com', pin: '1234' }]));
  other = await as(db, admin, (tx) => rpc(tx, 'platform_create_store', [{ name: 'Kape', slug: 'kape', owner_name: 'Juan', owner_email: 'j@example.com', pin: '5555' }]));
  await as(db, phoneA, (tx) => rpc(tx, 'enroll_device', [store.join_code]));
  await as(db, phoneB, (tx) => rpc(tx, 'enroll_device', [store.join_code]));
  await as(db, outsider, (tx) => rpc(tx, 'enroll_device', [other.join_code]));
  await db.query(`update public.store_settings set data = data || '{"tax_rate": 0}' where store_id = $1`, [store.id]);
  // Menu and a cashier, set up by a manager PIN login on phone A.
  items = await as(db, phoneA, async (tx) => {
    await rpc(tx, 'pin_login', ['1234']);
    const bbq = await rpc(tx, 'save_item', [{ name: 'Pork Barbecue', price: 35, cost: 20, track_stock: true }]);
    const rice = await rpc(tx, 'save_item', [{ name: 'Plain Rice', price: 25, cost: 8 }]);
    cashier = await rpc(tx, 'save_employee', [{ name: 'Ana', role: 'cashier', pin: '2222' }]);
    return { bbq, rice };
  });
  await db.query('update public.items set stock = 50 where id = $1', [items.bbq]);
  // Phone A logs out: uploads must work for a device without a PIN login (it was offline).
  await as(db, phoneA, (tx) => rpc(tx, 'pin_logout'));
});

describe('offline shifts', () => {
  it('opens a shift with the device id and time, idempotently', async () => {
    const open = { op: 'open', id: id(900), opening_cash: 500, opened_at: '2026-12-01T08:00:00Z', employee_id: cashier.id };
    const s = await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [open]));
    expect(s).toMatchObject({ id: id(900), opening_cash: 500, opened_by: cashier.id, expected: 500 });
    expect(s.opened_at).toMatch(/^2026-12-01/);
    expect((await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [open]))).id).toBe(id(900));
    const r = await db.query('select count(*)::int as n, max(device_id::text) as dev from public.shifts where id = $1', [id(900)]);
    expect(r.rows[0]).toEqual({ n: 1, dev: phoneA });
  });

  it('lets two devices of the same store each have an open shift', async () => {
    const s = await as(db, phoneB, (tx) => rpc(tx, 'sync_shift', [{ op: 'open', id: id(901), opening_cash: 300 }]));
    expect(s.closed_at).toBeNull();
    const open = await db.query('select count(*)::int as n from public.shifts where store_id = $1 and closed_at is null', [store.id]);
    expect(open.rows[0].n).toBe(2);
  });

  it('never accepts a time in the future', async () => {
    const s = await as(db, phoneB, (tx) => rpc(tx, 'sync_shift', [{ op: 'cash', id: id(950), shift_id: id(901), type: 'in', amount: 50, created_at: '2099-01-01T00:00:00Z' }]));
    expect(new Date(s.movements[0].created_at).getFullYear()).toBeLessThan(2099);
  });
});

describe('offline sales', () => {
  it('stores the sale as the device recorded it: prices, deal, time, cashier and receipt number', async () => {
    const r = await as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [sale(1)]));
    expect(r).toEqual({ id: id(1), receipt_no: 'A1B2-0001', duplicate: false });
    const s = (await db.query('select * from public.sales where id = $1', [id(1)])).rows[0];
    expect(s).toMatchObject({ subtotal: '130.00', discount_total: '5.00', total: '125.00', change_due: '75.00', cost_total: '68.00',
      employee_id: cashier.id, shift_id: id(900), receipt_no: 'A1B2-0001' });
    expect(new Date(s.created_at).toISOString()).toBe('2026-12-01T09:30:00.000Z');
    const stock = (await db.query('select stock from public.items where id = $1', [items.bbq])).rows[0].stock;
    expect(Number(stock)).toBe(47);
  });

  it('keeps the price the phone charged even after the owner changes it', async () => {
    await db.query('update public.items set price = 40 where id = $1', [items.bbq]);
    await as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [sale(2)]));
    const line = (await db.query("select unit_price from public.sale_items where sale_id = $1 and name = 'Pork Barbecue'", [id(2)])).rows[0];
    expect(line.unit_price).toBe('35.00');
  });

  it('uploads each sale once, however many times it is retried', async () => {
    const again = await as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [sale(1)]));
    expect(again).toEqual({ id: id(1), receipt_no: 'A1B2-0001', duplicate: true });
    const n = (await db.query('select count(*)::int as n from public.sales where id = $1', [id(1)])).rows[0].n;
    expect(n).toBe(1);
  });

  it('rejects sales whose numbers do not add up', async () => {
    await fails(as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [sale(3, { subtotal: 100 })])), /does not match/);
    await fails(as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [sale(3, { total: 50 })])), /does not add up/);
    await fails(as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [sale(3, { amount_paid: 100 })])), /less than the total/);
    await fails(as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [sale(3, { lines: [] })])), /no items/);
  });

  it('gives a repeated receipt number a suffix instead of failing', async () => {
    const r = await as(db, phoneB, (tx) => rpc(tx, 'sync_sale', [sale(4, { receipt_no: 'A1B2-0001', shift_id: id(901) })]));
    expect(r.receipt_no).toBe(`A1B2-0001-${id(4).slice(0, 4)}`);
    expect(await as(db, phoneA, (tx) => rpc(tx, 'device_receipt_max', ['A1B2']))).toBe(2);
  });

  it('counts uploaded sales in the device shift and closes it with the right expected cash', async () => {
    await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [{ op: 'cash', id: id(951), shift_id: id(900), type: 'out', amount: 30, note: 'ice' }]));
    const closed = await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [{ op: 'close', shift_id: id(900), actual_cash: 720, closed_at: '2026-12-01T20:00:00Z' }]));
    // 500 opening + 2 cash sales of 125 - 30 paid out
    expect(closed).toMatchObject({ expected_cash: 720, actual_cash: 720, cash_sales: 250, cash_out: 30 });
    expect(closed.totals.receipts).toBe(2);
    // Closing again changes nothing.
    const again = await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [{ op: 'close', shift_id: id(900), actual_cash: 1 }]));
    expect(again.actual_cash).toBe(720);
  });

  it('keeps stores apart and needs a linked device', async () => {
    await fails(as(db, outsider, (tx) => rpc(tx, 'sync_sale', [sale(1)])), /Duplicate sale id/);
    await fails(as(db, outsider, (tx) => rpc(tx, 'sync_shift', [{ op: 'close', shift_id: id(901) }])), /Shift not found/);
    // A cashier of another store is not accepted: the sale goes to whoever the caller is (nobody).
    const r = await as(db, outsider, (tx) => rpc(tx, 'sync_sale', [sale(5, { employee_id: cashier.id, shift_id: null, receipt_no: 'Z-1' })]));
    const s = (await db.query('select store_id, employee_id from public.sales where id = $1', [r.id])).rows[0];
    expect(s).toEqual({ store_id: other.id, employee_id: null });
    const stranger = await createUser(db);
    await fails(as(db, stranger, (tx) => rpc(tx, 'sync_sale', [sale(6)])), /not linked|PIN|permission/i);
  });

  it('still sells online: create_sale uses the device own shift', async () => {
    const s = await as(db, phoneB, async (tx) => {
      await rpc(tx, 'pin_login', ['1234']);
      return rpc(tx, 'create_sale', [{ lines: [{ item_id: items.rice, qty: 1 }], amount_paid: 25 }]);
    });
    expect(s.shift_id).toBe(id(901));
  });
});

describe('the register math agrees with the server', () => {
  it('builds sales sync_sale accepts, and the device shift summary matches the server', async () => {
    const deal = { id: 'd1', deal_id: 'd1', name: '3 for ₱100', qty: 3, price: 100, item_ids: [items.bbq], category_ids: [] };
    const tenOff = { id: id(970), name: '10% off', type: 'percent', value: 10 };
    const catalog = { items: [{ id: items.bbq, category_id: null }, { id: items.rice, category_id: null }], deals: [deal], discounts: [tenOff] };
    const shift = { id: id(902), opened_at: '2026-12-02T08:00:00Z', opening_cash: 200 };
    await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [{ op: 'open', ...shift, employee_id: cashier.id }]));
    const sales = [];
    const carts = [
      { lines: [{ item_id: items.bbq, name: 'Pork Barbecue', unit_price: 35, qty: 4 }, { item_id: items.rice, name: 'Plain Rice', unit_price: 25, qty: 3 }], discount_ids: [tenOff.id] },
      { lines: [{ item_id: items.bbq, name: 'Pork Barbecue', unit_price: 33.33, qty: 3 }], discount_ids: [] },
      { lines: [{ item_id: items.rice, name: 'Plain Rice', unit_price: 25, qty: 1 }], discount_ids: [] },
    ];
    for (const [k, settings] of [{ tax_rate: 12, tax_inclusive: true }, { tax_rate: 12, tax_inclusive: false }].entries()) {
      // sync_sale checks the total against the store's tax setting.
      await db.query(`update public.store_settings set data = data || $2::jsonb where store_id = $1`, [store.id, JSON.stringify(settings)]);
      for (const [n, cart] of carts.entries()) {
        const totals = cartTotals(cart, catalog, settings);
        const local = buildSale({ id: id(100 + k * 10 + n), receipt_no: `T-${k}${n}`, created_at: new Date().toISOString(), cart, totals, settings,
          user: cashier, shift_id: shift.id, payment_type: n === 2 ? 'GCash' : 'Cash', amount_paid: 1000 });
        await as(db, phoneA, (tx) => rpc(tx, 'sync_sale', [salePayload(local)]));
        const server = (await db.query('select subtotal, discount_total, tax_total, total, change_due from public.sales where id = $1', [local.id])).rows[0];
        expect(Object.values(server).map(Number)).toEqual([local.subtotal, local.discount_total, local.tax_total, local.total, local.change_due]);
        sales.push(local);
      }
    }
    await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [{ op: 'cash', id: id(960), shift_id: shift.id, type: 'in', amount: 20 }]));
    const server = await as(db, phoneA, (tx) => rpc(tx, 'sync_shift', [{ op: 'close', shift_id: shift.id, actual_cash: 0 }]));
    const local = shiftSummary(shift, sales, [{ type: 'in', amount: 20 }]);
    for (const k of ['cash_sales', 'cash_in', 'expected']) expect(local[k]).toBe(server[k]);
    expect(local.totals).toEqual(server.totals);
    expect(local.payments.map((p) => [p.payment_type, p.sales, p.count])).toEqual(server.payments.map((p) => [p.payment_type, p.sales, p.count]));
    await db.query(`update public.store_settings set data = data || '{"tax_rate": 0, "tax_inclusive": true}' where store_id = $1`, [store.id]);
  });
});

describe('VAT on/off', () => {
  it('charges no VAT when the store turns it off, on the register and on the server, and reports it', async () => {
    const on = { tax_enabled: true, tax_rate: 12, tax_inclusive: false };
    const off = { ...on, tax_enabled: false };
    const cart = { lines: [{ item_id: items.rice, name: 'Plain Rice', unit_price: 25, qty: 4 }], discount_ids: [] };
    expect(cartTotals(cart, {}, on)).toMatchObject({ tax: 12, total: 112 });
    expect(cartTotals(cart, {}, off)).toMatchObject({ tax: 0, total: 100 });

    const sell = (settings, order_type) => db.query(`update public.store_settings set data = data || $2::jsonb where store_id = $1`, [store.id, JSON.stringify(settings)])
      .then(() => as(db, phoneB, async (tx) => {
        await rpc(tx, 'pin_login', ['1234']);
        return rpc(tx, 'create_sale', [{ lines: [{ item_id: items.rice, qty: 4 }], amount_paid: 500, order_type }]);
      }));
    const withVat = await sell(on, 'Dine in');
    expect([withVat.tax_total, withVat.total].map(Number)).toEqual([12, 112]);
    const noVat = await sell(off, 'Take out');
    expect([noVat.tax_total, noVat.total].map(Number)).toEqual([0, 100]);
    // The rate is kept for when VAT is turned back on.
    const s = (await db.query('select public.settings_of($1) as s', [store.id])).rows[0].s;
    expect([s.tax_enabled, s.tax_rate]).toEqual([false, 12]);

    const r = await as(db, phoneB, (tx) => rpc(tx, 'report_summary', [new Date(Date.now() - 60000).toISOString(), new Date(Date.now() + 60000).toISOString(), 0]));
    expect(r.by_order_type.map((x) => [x.name, Number(x.net)])).toEqual(expect.arrayContaining([['Dine in', 112], ['Take out', 100]]));
    expect(Number(r.totals.taxed_sales)).toBeGreaterThanOrEqual(100);
    await db.query(`update public.store_settings set data = data || '{"tax_enabled": true, "tax_rate": 0, "tax_inclusive": true}' where store_id = $1`, [store.id]);
  });
});

describe('shift history', () => {
  it('names the device that ran each shift', async () => {
    await db.query(`update public.devices set name = 'Counter phone' where user_id = $1`, [phoneA]);
    const list = await as(db, phoneB, async (tx) => { await rpc(tx, 'pin_login', ['1234']); return rpc(tx, 'shift_list'); });
    expect(list.find((s) => s.id === id(900)).device_name).toBe('Counter phone');
    expect(list.every((s) => 'device_name' in s)).toBe(true);
  });
});

describe('offline time clock', () => {
  const face = (seed) => Array.from({ length: 128 }, (_, i) => Math.sin(i * seed) / 10);
  const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
  const punch = (n, over) => as(db, phoneB, (tx) => rpc(tx, 'sync_punch', [{ id: id(700 + n), ...over }]));

  beforeAll(async () => {
    await as(db, phoneA, async (tx) => {
      await rpc(tx, 'pin_login', ['1234']);
      await rpc(tx, 'enroll_face', [cashier.id, [face(1), face(1.01)], null]);
      await rpc(tx, 'pin_logout');
    });
  });

  it('clocks in by face and out by PIN at the times on the device', async () => {
    const a = await punch(1, { method: 'face', descriptor: face(1.005), at: ago(5), photo: `${store.id}/x/in.jpg` });
    expect(a).toMatchObject({ ok: true, action: 'in' });
    const b = await punch(2, { method: 'pin', pin: '2222', at: ago(1) });
    expect(b).toMatchObject({ ok: true, action: 'out' });
    const r = await db.query('select * from public.attendance where employee_id = $1', [cashier.id]);
    expect(r.rows).toHaveLength(1);
    const rec = r.rows[0];
    expect(Math.abs(new Date(rec.clock_in) - new Date(ago(5)))).toBeLessThan(60000);
    expect(Math.abs(new Date(rec.clock_out) - new Date(ago(1)))).toBeLessThan(60000);
    expect(rec).toMatchObject({ in_method: 'face', out_method: 'pin', in_photo: `${store.id}/x/in.jpg` });
    expect(rec.notes).toMatch(/Offline/);
  });

  it('is idempotent on the punch id', async () => {
    const again = await punch(2, { method: 'pin', pin: '2222', at: ago(1) });
    expect(again).toMatchObject({ ok: true, action: 'out' });
    const r = await db.query('select count(*)::int as n from public.attendance where employee_id = $1', [cashier.id]);
    expect(r.rows[0].n).toBe(1);
  });

  it('keeps punches it cannot place for a manager to check', async () => {
    expect(await punch(3, { method: 'face', descriptor: face(7), at: ago(4) })).toMatchObject({ ok: false, status: 'review', error: 'Face not recognised' });
    expect(await punch(4, { method: 'pin', pin: '9898', at: ago(4) })).toMatchObject({ ok: false, error: 'Wrong PIN' });
    expect(await punch(5, { method: 'pin', pin: '2222', at: ago(3) })).toMatchObject({ ok: false, error: 'Clashes with other punches' });
    await fails(as(db, phoneB, async (tx) => { await rpc(tx, 'pin_logout'); return rpc(tx, 'punch_reviews'); }));
    const list = await as(db, phoneA, async (tx) => {
      await rpc(tx, 'pin_login', ['1234']);
      return rpc(tx, 'punch_reviews');
    });
    expect(list.map((x) => x.reason)).toEqual(['Face not recognised', 'Wrong PIN', 'Clashes with other punches']);
    expect(list[2].employee_name).toBe('Ana');
    await as(db, phoneA, (tx) => rpc(tx, 'dismiss_punch_review', [list[0].id]));
    expect(await as(db, phoneA, (tx) => rpc(tx, 'punch_reviews'))).toHaveLength(2);
    await as(db, phoneA, (tx) => rpc(tx, 'pin_logout'));
  });

  it('refuses another store\'s photo and punch ids', async () => {
    await fails(punch(6, { method: 'pin', pin: '2222', at: ago(0.5), photo: `${other.id}/x/a.jpg` }), /Invalid photo/);
    await fails(as(db, outsider, (tx) => rpc(tx, 'sync_punch', [{ id: id(701), method: 'pin', pin: '5555' }])), /Invalid punch/);
  });
});
