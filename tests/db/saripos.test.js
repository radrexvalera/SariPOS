import { beforeAll, describe, expect, it } from 'vitest';
import { as, createDb, createUser, rows, rpc } from './harness.js';
import { DEFAULT_SETTINGS } from '../../shared/settings.js';
import { applyDeals } from '../../shared/deals.js';

let db;
let admin, ownerAcct, device1, device2, stranger;
let ihaw, kape; // store json

// Runs a statement that is expected to fail inside a savepoint, so the rest of
// the transaction can go on.
const sp = async (tx, fn, ...args) => {
  await tx.exec('savepoint t');
  try { const r = await fn(tx, ...args); await tx.exec('release savepoint t'); return r; }
  catch (e) { await tx.exec('rollback to savepoint t'); throw e; }
};

const fails = async (p, msg) => {
  let err = null;
  try { await p; } catch (e) { err = e; }
  expect(err, 'expected an error').not.toBeNull();
  if (msg) expect(err.message).toMatch(msg);
};

beforeAll(async () => {
  db = await createDb();
  admin = await createUser(db, 'admin@example.com');
  ownerAcct = await createUser(db, 'juan@example.com');
  device1 = await createUser(db);
  device2 = await createUser(db);
  stranger = await createUser(db, 'stranger@example.com');

  ihaw = await as(db, admin, (tx) => rpc(tx, 'platform_create_store', [{
    name: "Ciudadz's Ihaw", slug: 'ciudadzs-ihaw', business_type: 'restaurant', owner_name: 'Ciudad', owner_email: 'ciudad@example.com', pin: '1234',
  }]));
  kape = await as(db, admin, (tx) => rpc(tx, 'platform_create_store', [{
    name: 'Kape ni Juan', slug: 'kape', business_type: 'coffee', owner_name: 'Juan', owner_email: 'JUAN@example.com', pin: '5555', seed_sample: true,
  }]));
  // Device 1 works for the ihaw stall, device 2 for the coffee shop.
  await as(db, device1, (tx) => rpc(tx, 'enroll_device', [ihaw.join_code, 'Counter phone']));
  await as(db, device2, (tx) => rpc(tx, 'enroll_device', [kape.join_code.toLowerCase(), null]));
});

describe('setup', () => {
  it('keeps the SQL and JS default settings in sync', async () => {
    const r = await rows(db, 'select public.default_settings() as s');
    expect(r[0].s).toEqual(DEFAULT_SETTINGS);
  });

  it('makes the first email account the platform admin, and only that one', async () => {
    expect((await as(db, admin, (tx) => rpc(tx, 'whoami'))).is_admin).toBe(true);
    expect((await as(db, ownerAcct, (tx) => rpc(tx, 'whoami'))).is_admin).toBe(false);
    await fails(as(db, stranger, (tx) => rpc(tx, 'platform_overview')), /platform admin/);
  });

  it('rejects a wrong join code and blocks everything for unknown callers', async () => {
    const lost = await createUser(db);
    await fails(as(db, lost, (tx) => rpc(tx, 'enroll_device', ['AAAAA-AAAAA'])), /not valid/);
    await fails(as(db, lost, (tx) => rpc(tx, 'pin_login', ['1234'])), /not linked/);
    expect(await as(db, lost, (tx) => rows(tx, 'select * from public.items'))).toHaveLength(0);
    await fails(as(db, null, (tx) => rows(tx, 'select * from public.items')), /permission denied/);
  });
});

describe('devices and PINs', () => {
  it('lets an enrolled device run the time clock but not the register before a PIN', async () => {
    await as(db, device1, async (tx) => {
      const me = await rpc(tx, 'whoami');
      expect(me.store.slug).toBe('ciudadzs-ihaw');
      expect(me.level).toBe(-1);
      expect((await rpc(tx, 'timeclock_status')).on_duty).toEqual([]);
      await fails(sp(tx, rpc, 'shift_current'), /PIN/);
      expect(await rows(tx, 'select * from public.items')).toHaveLength(0);
    });
  });

  it('logs in with a PIN, capping the owner at manager level', async () => {
    const r = await as(db, device1, (tx) => rpc(tx, 'pin_login', ['1234']));
    expect(r.ok).toBe(true);
    expect(r.me.employee.role).toBe('owner');
    expect(r.me.level).toBe(2);
    await as(db, device1, async (tx) => {
      // Owner-only things need the email login.
      await fails(sp(tx, rpc, 'store_join_code'), /owner/);
      const upd = await rows(tx, "update public.store_settings set data = data || '{\"tax_rate\": 0}' returning *");
      expect(upd).toHaveLength(0);
    });
  });

  it('locks PIN entry after 8 wrong tries', async () => {
    const dev = await createUser(db);
    await as(db, dev, (tx) => rpc(tx, 'enroll_device', [ihaw.join_code]));
    for (let i = 0; i < 8; i++) {
      const r = await as(db, dev, (tx) => rpc(tx, 'pin_login', ['0000']));
      expect(r).toEqual({ ok: false, error: 'Wrong PIN' });
    }
    await fails(as(db, dev, (tx) => rpc(tx, 'pin_login', ['1234'])), /Too many wrong tries/);
  });

  it('does not accept a PIN from another store', async () => {
    const r = await as(db, device2, (tx) => rpc(tx, 'pin_login', ['1234']));
    expect(r.ok).toBe(false);
  });
});

describe('owner email accounts', () => {
  it('links a confirmed account to the employee with that email (case-insensitive)', async () => {
    const me = await as(db, ownerAcct, (tx) => rpc(tx, 'claim_invites'));
    expect(me.store.slug).toBe('kape');
    expect(me.level).toBe(3);
    expect(me.via).toBe('account');
  });

  it('does not link an unconfirmed address', async () => {
    const u = await createUser(db, 'ciudad@example.com', { confirmed: false });
    const me = await as(db, u, (tx) => rpc(tx, 'claim_invites'));
    expect(me.store).toBeNull();
  });

  it('lets the owner change settings and see the join code', async () => {
    await as(db, ownerAcct, async (tx) => {
      const upd = await rows(tx, "update public.store_settings set data = data || '{\"tax_rate\": 0}' returning store_id");
      expect(upd).toHaveLength(1);
      expect(await rpc(tx, 'store_join_code')).toBe(kape.join_code);
    });
  });
});

describe('selling', () => {
  let cat, items, deal;
  beforeAll(async () => {
    await as(db, device1, async (tx) => {
      cat = (await rows(tx, "insert into public.categories (name) values ('Ihaw') returning id"))[0].id;
      items = {};
      for (const [n, p] of [['Pork BBQ', 35], ['Betamax', 30], ['Isaw', 35], ['Liempo with Rice', 200]]) {
        items[n] = await rpc(tx, 'save_item', [{ name: n, price: p, category_id: n === 'Liempo with Rice' ? null : cat }]);
      }
      deal = (await rows(tx, "insert into public.deals (name, qty, price, category_ids) values ('3 for ₱100', 3, 100, array[$1::uuid]) returning id", [cat]))[0].id;
    });
    // Tax off for this store (owner-level change, done directly in the database here).
    await db.query(`update public.store_settings set data = data || '{"tax_rate": 0}' where store_id = $1`, [ihaw.id]);
  });

  it('requires an open shift', async () => {
    await fails(as(db, device1, (tx) => rpc(tx, 'create_sale', [{ lines: [{ item_id: items['Pork BBQ'], qty: 1 }] }])), /Open a shift/);
    const s = await as(db, device1, (tx) => rpc(tx, 'shift_open', [500]));
    expect(s.expected).toBe(500);
  });

  it('prices from the catalog, applies the bundle deal and matches the register', async () => {
    const lines = [{ item_id: items['Pork BBQ'], qty: 4 }, { item_id: items.Betamax, qty: 3 }, { item_id: items['Liempo with Rice'], qty: 1 }];
    const sale = await as(db, device1, (tx) => rpc(tx, 'create_sale', [{
      lines: lines.map((l) => ({ ...l, unit_price: 1 })), // client prices are ignored
      payment_type: 'Cash', amount_paid: 1000,
    }]));
    // 4×35 + 3×30 + 200 = 430; 7 skewers make two "3 for 100" bundles.
    const client = applyDeals(
      [{ item_id: items['Pork BBQ'], category_id: cat, base_price: 35, qty: 4 },
       { item_id: items.Betamax, category_id: cat, base_price: 30, qty: 3 },
       { item_id: items['Liempo with Rice'], category_id: null, base_price: 200, qty: 1 }],
      [{ id: deal, name: '3 for ₱100', qty: 3, price: 100, item_ids: [], category_ids: [cat] }]);
    expect(sale.subtotal).toBe(430);
    expect(sale.discounts.map((d) => d.amount)).toEqual(client.map((d) => d.amount));
    expect(sale.total).toBe(430 - client.reduce((s, d) => s + d.amount, 0));
    expect(sale.change_due).toBe(1000 - sale.total);
    expect(sale.receipt_no).toBe('000001');
    expect(sale.items).toHaveLength(3);
  });

  it('agrees with shared/deals.js on random carts', async () => {
    // Internal pricing function: not callable by clients.
    await fails(as(db, device1, (tx) => rpc(tx, 'apply_deals', [ihaw.id, []])), /permission denied/);
    const ids = [items['Pork BBQ'], items.Betamax, items.Isaw, items['Liempo with Rice']];
    const price = { [items['Pork BBQ']]: 35, [items.Betamax]: 30, [items.Isaw]: 35, [items['Liempo with Rice']]: 200 };
    for (let k = 0; k < 15; k++) {
      const lines = ids.map((id) => ({ item_id: id, category_id: id === items['Liempo with Rice'] ? null : cat, base_price: price[id], qty: Math.floor(Math.random() * 6) }))
        .filter((l) => l.qty > 0);
      if (!lines.length) continue;
      const direct = (await db.query('select public.apply_deals($1, $2) as r', [ihaw.id, JSON.stringify(lines)])).rows[0].r;
      const js = applyDeals(lines, [{ id: deal, name: '3 for ₱100', qty: 3, price: 100, item_ids: [], category_ids: [cat] }]);
      expect(direct.map((d) => [d.name, d.amount])).toEqual(js.map((d) => [d.name, d.amount]));
    }
  });

  it('is idempotent on the sale id', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const a = await as(db, device1, (tx) => rpc(tx, 'create_sale', [{ id, lines: [{ item_id: items.Isaw, qty: 1 }] }]));
    const b = await as(db, device1, (tx) => rpc(tx, 'create_sale', [{ id, lines: [{ item_id: items.Isaw, qty: 1 }] }]));
    expect(b.receipt_no).toBe(a.receipt_no);
  });

  it('refunds proportionally and updates the shift', async () => {
    const sale = await as(db, device1, (tx) => rpc(tx, 'create_sale', [{ lines: [{ item_id: items['Liempo with Rice'], qty: 2 }], amount_paid: 400 }]));
    const refund = await as(db, device1, (tx) => rpc(tx, 'refund_sale', [sale.id, [{ sale_item_id: sale.items[0].id, qty: 1 }], true, 'cold']));
    expect(refund.total).toBe(-200);
    expect(refund.receipt_no).toMatch(/^R/);
    await fails(as(db, device1, (tx) => rpc(tx, 'refund_sale', [sale.id, [{ sale_item_id: sale.items[0].id, qty: 2 }], true, null])), /Cannot refund/);
    const shift = await as(db, device1, (tx) => rpc(tx, 'shift_current'));
    expect(shift.totals.refunds).toBe(200);
  });

  it('keeps every store’s data separate', async () => {
    await as(db, device2, async (tx) => {
      await rpc(tx, 'pin_login', ['5555']);
      expect(await rows(tx, 'select * from public.sales')).toHaveLength(0);
      expect((await rows(tx, 'select * from public.items')).length).toBe(15); // sample coffee menu
      await fails(sp(tx, rpc, 'create_sale', [{ lines: [{ item_id: items.Isaw, qty: 1 }] }]), /Open a shift|no longer exists/);
      // Cannot point a row at another store's category.
      await fails(sp(tx, rows, 'insert into public.items (name, category_id) values ($1, $2)', ['x', cat]));
      // Cannot write into another store by passing its id.
      await fails(sp(tx, rows, 'insert into public.categories (store_id, name) values ($1, $2)', [ihaw.id, 'hack']), /row-level security/);
    });
  });

  it('never exposes PINs or face data', async () => {
    await as(db, ownerAcct, async (tx) => {
      await fails(sp(tx, rows, 'select * from public.employee_secrets'), /permission denied/);
      await fails(sp(tx, rows, 'select * from public.face_samples'), /permission denied/);
      await fails(sp(tx, rows, 'select * from public.store_private'), /permission denied/);
      await fails(sp(tx, rows, 'update public.items set stock = 99'), /permission denied/);
    });
  });

  it('gives the platform admin per-store totals', async () => {
    const { stores } = await as(db, admin, (tx) => rpc(tx, 'platform_overview'));
    const s = stores.find((x) => x.slug === 'ciudadzs-ihaw');
    expect(s.stats.tickets).toBe(3);
    expect(s.subscription.status).toBe('trial');
    expect(s.subscription.plan.name).toBe('POS + HRIS');
    expect(s.owners[0].email).toBe('ciudad@example.com');
  });
});

describe('employees and time clock', () => {
  let cashier;
  const face = (seed) => Array.from({ length: 128 }, (_, i) => Math.sin(i * seed) / 10);

  it('only lets the owner (email) create managers', async () => {
    await fails(as(db, device2, (tx) => rpc(tx, 'save_employee', [{ name: 'Ana', role: 'manager', pin: '2222' }])), /Only the owner/);
    const e = await as(db, ownerAcct, (tx) => rpc(tx, 'save_employee', [{ name: 'Ana', role: 'manager', pin: '2222', work_days: [1, 2, 3] }]));
    expect(e.work_days).toBe('1,2,3');
    cashier = await as(db, ownerAcct, (tx) => rpc(tx, 'save_employee', [{ name: 'Ben', role: 'cashier', pin: '3333' }]));
    await fails(as(db, ownerAcct, (tx) => rpc(tx, 'save_employee', [{ name: 'Cy', role: 'cashier', pin: '3333' }])), /already used/);
  });

  it('enrolls a face and clocks in and out by face, and by PIN', async () => {
    await as(db, ownerAcct, (tx) => rpc(tx, 'enroll_face', [cashier.id, [face(1), face(1.01)], null]));
    await db.query(`update public.store_settings set data = data || '{"require_photo": false}' where store_id = $1`, [kape.id]);
    const kiosk = await createUser(db);
    await as(db, kiosk, (tx) => rpc(tx, 'enroll_device', [kape.join_code]));
    const who = await as(db, kiosk, (tx) => rpc(tx, 'timeclock_identify', [face(1.005)]));
    expect(who.match.name).toBe('Ben');
    expect((await as(db, kiosk, (tx) => rpc(tx, 'timeclock_identify', [face(7)]))).match).toBeNull();
    const punch = await as(db, kiosk, (tx) => rpc(tx, 'timeclock_punch', [{ method: 'face', descriptor: face(1) }]));
    expect(punch.action).toBe('in');
    await fails(as(db, kiosk, (tx) => rpc(tx, 'timeclock_punch', [{ method: 'pin', pin: '3333' }])), /less than a minute/);
    const bad = await as(db, kiosk, (tx) => rpc(tx, 'timeclock_punch', [{ method: 'pin', pin: '9999' }]));
    expect(bad.ok).toBe(false);
    const status = await as(db, kiosk, (tx) => rpc(tx, 'timeclock_status'));
    expect(status.on_duty.map((x) => x.name)).toEqual(['Ben']);
  });

  it('refuses to enroll the same face for two people', async () => {
    const other = await as(db, ownerAcct, (tx) => rpc(tx, 'save_employee', [{ name: 'Dee', role: 'staff', pin: '4444' }]));
    await fails(as(db, ownerAcct, (tx) => rpc(tx, 'enroll_face', [other.id, [face(1)], null])), /already enrolled for Ben/);
  });

  it('keeps at least one active owner', async () => {
    const owner = (await as(db, ownerAcct, (tx) => rpc(tx, 'whoami'))).employee;
    await fails(as(db, ownerAcct, (tx) => rpc(tx, 'save_employee', [{ id: owner.id, role: 'manager' }])), /at least one active owner|cannot change/);
  });

  it('freezes finalized payroll', async () => {
    await as(db, ownerAcct, async (tx) => {
      const run = (await rows(tx, "insert into public.payroll_runs (period_start, period_end, frequency) values ('2026-12-01', '2026-12-15', 'semi-monthly') returning id"))[0].id;
      await rows(tx, "insert into public.payroll_items (run_id, employee_id, data, net) values ($1, $2, '{}', 100)", [run, cashier.id]);
      await rows(tx, "update public.payroll_runs set status = 'finalized' where id = $1", [run]);
      await fails(sp(tx, rows, 'update public.payroll_items set net = 1'), /Finalized/);
    });
    // Managers (PIN) cannot see payroll at all.
    await as(db, device2, async (tx) => {
      expect(await rows(tx, 'select * from public.payroll_runs')).toHaveLength(0);
    });
  });
});

describe('subscriptions (SaaS)', () => {
  const today = async () => (await db.query('select public.platform_today()::text as d')).rows[0].d;
  const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

  it('lets a confirmed email account sign up and create its own store on a trial', async () => {
    const opts = await as(db, stranger, (tx) => rpc(tx, 'signup_options'));
    expect(opts.trial_days).toBe(14);
    expect(opts.plans.map((p) => [p.name, p.price, p.hris])).toEqual([['POS', 599, false], ['POS + HRIS', 799, true]]);
    const me = await as(db, stranger, (tx) => rpc(tx, 'create_my_store', [{ name: 'Kape Kanto', owner_name: 'Stranger', pin: '7777', business_type: 'coffee', seed_sample: true, billing_exempt: true }]));
    expect(me.store.slug).toBe('kape-kanto');
    expect(me.level).toBe(3);
    expect(me.subscription.status).toBe('trial');
    expect(me.subscription.days_left).toBe(14);
    await fails(as(db, stranger, (tx) => rpc(tx, 'create_my_store', [{ name: 'Second', owner_name: 'S', pin: '7778' }])), /already belongs/);
  });

  it('refuses sign-up for unconfirmed emails, devices, and when sign-ups are closed', async () => {
    const unconfirmed = await createUser(db, 'new@example.com', { confirmed: false });
    await fails(as(db, unconfirmed, (tx) => rpc(tx, 'create_my_store', [{ name: 'X', owner_name: 'X', pin: '1111' }])), /Confirm your email/);
    const dev = await createUser(db);
    await fails(as(db, dev, (tx) => rpc(tx, 'create_my_store', [{ name: 'X', owner_name: 'X', pin: '1111' }])), /Sign in with your email/);
    await as(db, admin, (tx) => rpc(tx, 'platform_save_settings', [{ signups_open: false }]));
    const late = await createUser(db, 'late@example.com');
    await fails(as(db, late, (tx) => rpc(tx, 'create_my_store', [{ name: 'X', owner_name: 'X', pin: '1111' }])), /closed/);
    await as(db, admin, (tx) => rpc(tx, 'platform_save_settings', [{ signups_open: true }]));
  });

  it('blocks a store after the grace period and unblocks it when a payment is recorded', async () => {
    const d = await today();
    // The trial ended 8 days ago: past the 7-day grace period.
    await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [ihaw.id, { trial_ends: addDays(d, -8) }]));
    await as(db, device1, async (tx) => {
      const me = await rpc(tx, 'whoami');
      expect(me.subscription.status).toBe('expired');
      await fails(sp(tx, rpc, 'create_sale', [{ lines: [] }]), /subscription has ended/);
      await fails(sp(tx, rpc, 'timeclock_status'), /subscription has ended/);
    });
    // In the grace period the store still works, with a warning.
    await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [ihaw.id, { trial_ends: addDays(d, -3) }]));
    expect((await as(db, device1, (tx) => rpc(tx, 'whoami'))).subscription.status).toBe('past_due');
    expect((await as(db, device1, (tx) => rpc(tx, 'timeclock_status'))).on_duty).toBeDefined();

    await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [ihaw.id, { trial_ends: addDays(d, -8) }]));
    const paid = await as(db, admin, (tx) => rpc(tx, 'platform_record_payment', [ihaw.id, { amount: 998, months: 2, method: 'GCash', reference: 'ABC123' }]));
    expect(paid.subscription.status).toBe('active');
    expect(paid.paid_until).toBe(addDays(new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + 2, +d.slice(8, 10))).toISOString().slice(0, 10), -1));
    expect(paid.last_payment.period_from).toBe(d);
    // A second payment continues from the end of the first.
    const again = await as(db, admin, (tx) => rpc(tx, 'platform_record_payment', [ihaw.id, { amount: 499, months: 1 }]));
    expect(again.last_payment.period_from).toBe(addDays(paid.paid_until, 1));
    // Deleting it moves paid-until back.
    const undone = await as(db, admin, (tx) => rpc(tx, 'platform_delete_payment', [again.last_payment.id]));
    expect(undone.paid_until).toBe(paid.paid_until);
    expect((await as(db, device1, (tx) => rpc(tx, 'timeclock_status'))).on_duty).toBeDefined();
  });

  it('shows owners their own subscription and payments, and nothing about other stores', async () => {
    const mine = await as(db, ownerAcct, (tx) => rpc(tx, 'my_subscription'));
    expect(mine.status).toBe('trial');
    expect(mine.payments).toEqual([]);
    await as(db, ownerAcct, async (tx) => {
      expect(await rows(tx, 'select * from public.payments')).toHaveLength(0);
      await fails(sp(tx, rows, 'select * from public.plans'), /permission denied/);
      await fails(sp(tx, rows, 'select * from public.platform_settings'), /permission denied/);
      await fails(sp(tx, rpc, 'platform_record_payment', [kape.id, { amount: 1, months: 12 }]), /platform admin/);
      await fails(sp(tx, rows, "update public.stores set paid_until = '2099-01-01'"), /permission denied/);
    });
    // A manager (PIN) cannot see billing.
    await fails(as(db, device2, (tx) => rpc(tx, 'my_subscription')), /Only the owner/);
  });

  it('lets the platform admin manage plans and never bill exempt stores', async () => {
    const id = await as(db, admin, (tx) => rpc(tx, 'platform_save_plan', [{ name: 'Pro', price: 999, sort: 2 }]));
    const s = await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [kape.id, { plan_id: id, billing_exempt: true, trial_ends: '2000-01-01' }]));
    expect(s.subscription).toMatchObject({ status: 'free', plan: { name: 'Pro', price: 999 } });
    expect((await as(db, ownerAcct, (tx) => rpc(tx, 'whoami'))).subscription.status).toBe('free');
  });

  it('keeps the time clock, attendance and payroll to plans with HRIS', async () => {
    const { plans } = await as(db, admin, (tx) => rpc(tx, 'platform_overview'));
    const pos = plans.find((p) => p.name === 'POS');
    const full = plans.find((p) => p.name === 'POS + HRIS');
    await db.query(`update public.store_settings set data = data || '{"require_photo": false}' where store_id = $1`, [ihaw.id]);

    const s = await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [ihaw.id, { plan_id: pos.id }]));
    expect(s.subscription).toMatchObject({ hris: false, plan: { name: 'POS', hris: false } });
    await as(db, device1, async (tx) => {
      expect((await rpc(tx, 'whoami')).subscription.hris).toBe(false);
      await fails(sp(tx, rpc, 'timeclock_punch', [{ method: 'pin', pin: '1234' }]), /not in this store's plan/);
    });
    // Selling still works on POS.
    await as(db, device1, async (tx) => {
      await rpc(tx, 'pin_login', ['1234']);
      expect((await rpc(tx, 'whoami')).level).toBe(2);
    });

    await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [ihaw.id, { plan_id: full.id }]));
    const punch = await as(db, device1, (tx) => rpc(tx, 'timeclock_punch', [{ method: 'pin', pin: '1234' }]));
    expect(punch.action).toBe('in');

    // A store that is never billed gets HRIS on any plan.
    const k = await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [kape.id, { plan_id: pos.id }]));
    expect(k.subscription).toMatchObject({ status: 'free', hris: true });

    // Without HRIS, the owner cannot read or write payroll or attendance.
    await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [kape.id, { billing_exempt: false, trial_ends: '2099-01-01' }]));
    await as(db, ownerAcct, async (tx) => {
      expect(await rows(tx, 'select * from public.payroll_runs')).toHaveLength(0);
      expect(await rows(tx, 'select * from public.attendance')).toHaveLength(0);
      await fails(sp(tx, rows, "insert into public.payroll_runs (period_start, period_end, frequency) values ('2027-01-01', '2027-01-15', 'semi-monthly')"), /row-level security|not in this store/);
    });
    await as(db, admin, (tx) => rpc(tx, 'platform_update_store', [kape.id, { billing_exempt: true, plan_id: full.id }]));
  });
});

