import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { session$, setSession, setUnauthorizedHandler } from './api';
import { account, configured, device, selectAccount, usingAccount } from './lib/supabase';
import { isNetworkError, onNetChange } from './offline/net';
import { pendingCount } from './offline/outbox';
import {
  checkPinOffline, getFloorUser, loadMe, rememberPin, saveMe, setFloorScope, setFloorUser, whenOnline,
} from './offline/floor';
import { setCurrency } from './lib/format';
import { withDefaults } from '../shared/settings.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export const ROLE_LEVEL = { staff: 0, cashier: 1, manager: 2, owner: 3 };

// The PIN of an offline login, kept in memory only, to log in on the server
// once the signal is back.
let offlinePin = null;   // {employeeId, pin}

/** A device's PIN login, as the register sees it: the server's, unless this phone switched user offline. */
async function reconcileFloorUser(me, uid) {
  if (!me?.store || me.via === 'account') return me;
  const storeId = me.store.id;
  const local = await getFloorUser(storeId, uid);
  const server = me.employee;
  if (local === undefined) { await setFloorUser(storeId, uid, server); return me; }   // first run with offline support
  if ((local?.id || null) === (server?.id || null)) return me;
  if (local && offlinePin?.employeeId === local.id) {
    try {
      const after = await session$.pinLogin(offlinePin.pin);
      offlinePin = null;
      return after;
    } catch (e) { if (isNetworkError(e)) throw e; }
  }
  // Nobody (or someone else) is logged in here now: the server follows.
  await session$.pinLogout();
  await setFloorUser(storeId, uid, null);
  return session$.whoami();
}

/** The last known whoami, with the register user this phone has now (offline). */
async function offlineMe(uid) {
  const me = await loadMe(uid);
  if (!me) return null;
  if (!me.store || me.via === 'account' || usingAccount()) return me;
  const emp = await getFloorUser(me.store.id, uid);
  if (emp === undefined) return me;
  return { ...me, employee: emp, level: emp ? Math.min(2, ROLE_LEVEL[emp.role] ?? -1) : -1 };
}

/**
 * Who is using the app:
 *  me.via = 'account'  signed in with email (store owner or manager, or the platform admin)
 *  me.via = 'pin'      an enrolled device where someone logged in with a PIN
 *  me.via = 'device'   an enrolled device, nobody logged in (PIN screen, time clock)
 *  me.store = null     a new device, or an email account without a store yet (it can create one)
 */
export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, me: null, accountEmail: null, recovery: false });
  const loading = useRef(null);

  const apply = useCallback((me, extra = {}) => {
    const settings = me?.settings ? withDefaults(me.settings) : null;
    if (settings) setCurrency(settings.currency);
    setSession({ store: me?.store || null, settings, user: me?.employee || null });
    if (me?.store && me.user_id) setFloorScope({ storeId: me.store.id, uid: me.user_id, client: usingAccount() ? 'account' : 'device' });
    setState((s) => ({ ...s, offline: false, ...extra, loading: false, error: null, viaAccount: usingAccount(), me: { ...me, settings } }));
  }, []);

  const load = useCallback(async () => {
    if (!configured) return setState({ loading: false, error: 'config' });
    // One load at a time; later calls wait for it and then run again.
    const run = async () => {
      let uid = null;
      let extra = {};
      try {
        const { data: { session: acct } } = await account.auth.getSession();
        selectAccount(Boolean(acct));
        if (acct) {
          uid = acct.user.id;
          extra = { accountEmail: acct.user.email };
          // Signed in with email: links any store invitation for this address.
          const me = await session$.claimInvites();
          saveMe(uid, me);
          apply(me, extra);
        } else {
          const { data: { session: dev } } = await device.auth.getSession();
          if (!dev) return apply(null, { accountEmail: null });
          uid = dev.user.id;
          extra = { accountEmail: null };
          const me = await reconcileFloorUser(await session$.whoami(), uid);
          saveMe(uid, me);
          apply(me, extra);
        }
        whenOnline();
      } catch (e) {
        // No signal: carry on with the last known copy.
        const me = uid && isNetworkError(e) ? await offlineMe(uid) : null;
        if (me) return apply(me, { ...extra, offline: true });
        setState((s) => ({ ...s, loading: false, error: isNetworkError(e) ? 'No internet connection. This device needs signal the first time it is used.' : e.message }));
      }
    };
    const prev = loading.current;
    const next = (prev ? prev.catch(() => {}) : Promise.resolve()).then(run);
    loading.current = next;
    await next;
    if (loading.current === next) loading.current = null;
  }, [apply]);

  // Back online after starting offline: check in with the server again.
  const offlineRef = useRef(false);
  offlineRef.current = Boolean(state.offline);
  useEffect(() => onNetChange((up) => { if (up && offlineRef.current) load(); }), [load]);

  useEffect(() => {
    setUnauthorizedHandler(() => load());
    load();
    if (!configured) return undefined;
    const { data } = account.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setState((s) => ({ ...s, recovery: true }));
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') setTimeout(load, 0);
    });
    return () => data.subscription.unsubscribe();
  }, [load]);

  const me = state.me;
  const level = me?.level ?? -99;
  const employee = me?.employee || null;
  const loggedIn = Boolean(me?.store?.active && employee && level >= 0);
  const hris = me?.subscription ? me.subscription.hris !== false : true;

  const value = {
    ...state,
    reload: load,
    /** The logged-in employee (for the register and back office), or null. */
    user: loggedIn ? employee : null,
    settings: me?.settings || null,
    store: me?.store || null,
    level,
    isAdmin: Boolean(me?.is_admin),
    /** {status: free|trial|active|past_due|expired, plan, due_date, days_left, ...} */
    subscription: me?.subscription || null,
    blocked: me?.subscription?.status === 'expired',
    hris,   // time clock, attendance, payroll
    via: state.viaAccount ? 'account' : me?.via || null,
    can: (role) => loggedIn && level >= ROLE_LEVEL[role],

    /** Links this browser to a store with the code from its QR link. */
    async enroll(code, name) {
      const { data: { session: dev } } = await device.auth.getSession();
      if (!dev) {
        const { error } = await device.auth.signInAnonymously();
        if (error) throw new Error(/anonymous/i.test(error.message) ? 'Device sign-ins are turned off on this SarapPOS server (Supabase: enable Anonymous sign-ins).' : error.message);
      }
      selectAccount(false);
      await session$.enroll(code, name);
      // An owner who scans their own QR while signed in with email keeps that login.
      await load();
    },
    async pinLogin(pin) {
      selectAccount(false);
      const storeId = me?.store?.id;
      const uid = me?.user_id;
      try {
        const result = await session$.pinLogin(pin);
        if (storeId && uid && result.employee) {
          await setFloorUser(storeId, uid, result.employee);
          rememberPin(storeId, pin, result.employee).catch(() => {});
          saveMe(uid, result);
        }
        offlinePin = null;
        apply(result, {});
      } catch (e) {
        // Without HRIS there is no time clock to send staff to.
        if (!hris && /Use the Time Clock/.test(e.message)) throw new Error('This employee has no register access. The owner can change their role to Cashier under Employees.');
        if (!isNetworkError(e) || !storeId || !uid) throw e;
        // No signal: check the PIN against the ones learned on this phone.
        const emp = await checkPinOffline(storeId, pin).catch((err) => {
          throw (!hris && /Use the Time Clock/.test(err.message)) ? new Error('This employee has no register access. The owner can change their role to Cashier under Employees.') : err;
        });
        await setFloorUser(storeId, uid, emp);
        offlinePin = { employeeId: emp.id, pin };
        apply({ ...me, employee: emp, level: Math.min(2, ROLE_LEVEL[emp.role] ?? -1) }, { offline: true });
      }
    },
    async signOut() {
      if (state.viaAccount) {
        const waiting = await pendingCount('account');
        if (waiting && !window.confirm(`${waiting} sale${waiting === 1 ? '' : 's'} or shift action${waiting === 1 ? '' : 's'} from this login ${waiting === 1 ? 'has' : 'have'} not been uploaded yet. They upload only while you are signed in. Sign out anyway?`)) return;
        await account.auth.signOut();
      } else {   // a PIN login on a linked device (whoami reports it as via 'device')
        const storeId = me?.store?.id;
        if (storeId && me?.user_id) await setFloorUser(storeId, me.user_id, null);
        offlinePin = null;
        try { await session$.pinLogout(); } catch (e) {
          if (!isNetworkError(e)) throw e;
          // No signal: log out on this phone now; the server follows when the
          // signal is back (reconcileFloorUser), so a later login is not undone.
          apply({ ...me, employee: null, level: -1 }, { offline: true });
          return;
        }
        if (state.offline) { apply({ ...me, employee: null, level: -1 }, { offline: true }); return; }
      }
      localStorage.removeItem('saripos_cart');
      await load();
    },
    async signOutAccount() {
      await account.auth.signOut();
      await load();
    },
    /** Unlinks this device from its store (it can scan a new QR code). */
    async leaveStore() {
      try { await session$.unenroll(); } catch { /* ignore */ }
      await device.auth.signOut();
      localStorage.removeItem('saripos_cart');
      await load();
    },
    /** Self sign-up: creates a store owned by the signed-in email account. */
    async createMyStore(form) {
      apply(await session$.createStore(form), { accountEmail: state.accountEmail });
    },
    endRecovery: () => setState((s) => ({ ...s, recovery: false })),
    setSettings(settings) {
      const full = withDefaults(settings);
      setCurrency(full.currency);
      setSession({ store: me?.store || null, settings: full, user: me?.employee || null });
      setState((s) => ({ ...s, me: { ...s.me, settings: full } }));
    },
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

/* ---------- Toasts ---------- */
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, type = 'success') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 5000 : 2500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={`rounded-lg px-4 py-2.5 text-sm font-medium text-white shadow-lg ${t.type === 'error' ? 'bg-red-600' : 'bg-slate-900'}`}>
            {t.message}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
