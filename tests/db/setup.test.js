// The setup guide: progress counted from the store's data, plus steps ticked by hand.
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createDb, createUser, rpc } from './harness.js';

let db, admin, phone, store;
const fails = async (p, msg) => {
  let err = null;
  try { await p; } catch (e) { err = e; }
  expect(err, 'expected an error').not.toBeNull();
  if (msg) expect(err.message).toMatch(msg);
};

beforeAll(async () => {
  db = await createDb();
  admin = await createUser(db, 'admin@example.com');
  phone = await createUser(db);
  store = await as(db, admin, (tx) => rpc(tx, 'platform_create_store', [{ name: 'Kape', slug: 'kape', owner_name: 'Juan', owner_email: 'j@example.com', pin: '1234' }]));
  await as(db, phone, (tx) => rpc(tx, 'enroll_device', [store.join_code]));
});

describe('setup guide', () => {
  it('needs a manager', async () => {
    await fails(as(db, phone, (tx) => rpc(tx, 'setup_progress')), /PIN/);
  });

  it('counts what the store has set up and keeps ticked steps', async () => {
    const p = await as(db, phone, async (tx) => {
      await rpc(tx, 'pin_login', ['1234']);
      const before = await rpc(tx, 'setup_progress');
      expect(before).toMatchObject({ items: 0, employees: 0, devices: 1, sales: 0, done: [], hidden: false });
      await rpc(tx, 'save_item', [{ name: 'Latte', price: 120 }]);
      await rpc(tx, 'save_employee', [{ name: 'Ana', role: 'cashier', pin: '2222', rate: 500 }]);
      await rpc(tx, 'setup_guide_save', [{ done: ['vat', 'printer', 'vat'] }]);
      await rpc(tx, 'setup_guide_save', [{ hidden: true }]);
      return rpc(tx, 'setup_progress');
    });
    expect(p).toMatchObject({ items: 1, employees: 1, rates: 1, hidden: true });
    expect(p.done.sort()).toEqual(['printer', 'vat']);
  });
});
