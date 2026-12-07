import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { session$, setSession, setUnauthorizedHandler } from './api';
import { account, configured, device, selectAccount, usingAccount } from './lib/supabase';
import { setCurrency } from './lib/format';
import { withDefaults } from '../shared/settings.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export const ROLE_LEVEL = { staff: 0, cashier: 1, manager: 2, owner: 3 };

/**
 * Who is using the app:
 *  me.via = 'account'  signed in with email (owner, manager, landlord)
 *  me.via = 'pin'      an enrolled device where someone logged in with a PIN
 *  me.via = 'device'   an enrolled device, nobody logged in (PIN screen, time clock)
 *  me.store = null     a new device / an account not linked to a store
 */
export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, me: null, accountEmail: null, recovery: false });
  const loading = useRef(null);

  const apply = useCallback((me, extra = {}) => {
    const settings = me?.settings ? withDefaults(me.settings) : null;
    if (settings) setCurrency(settings.currency);
    setSession({ store: me?.store || null, settings });
    setState((s) => ({ ...s, ...extra, loading: false, error: null, viaAccount: usingAccount(), me: { ...me, settings } }));
  }, []);

  const load = useCallback(async () => {
    if (!configured) return setState({ loading: false, error: 'config' });
    // One load at a time; later calls wait for it and then run again.
    const run = async () => {
      try {
        const { data: { session: acct } } = await account.auth.getSession();
        selectAccount(Boolean(acct));
        if (acct) {
          let me = await session$.claimInvites();
          if (!me.store && !me.is_admin) {
            // Not linked to a store: fall back to this device's own session, if it has one.
            const { data: { session: dev } } = await device.auth.getSession();
            if (dev) {
              selectAccount(false);
              const devMe = await session$.whoami();
              if (devMe.store) return apply(devMe, { accountEmail: acct.user.email, unlinkedAccount: true });
              selectAccount(true);
            }
            me = await session$.whoami();
          }
          return apply(me, { accountEmail: acct.user.email, unlinkedAccount: false });
        }
        const { data: { session: dev } } = await device.auth.getSession();
        if (!dev) return apply(null, { accountEmail: null, unlinkedAccount: false });
        apply(await session$.whoami(), { accountEmail: null, unlinkedAccount: false });
      } catch (e) {
        setState((s) => ({ ...s, loading: false, error: e.message }));
      }
    };
    const prev = loading.current;
    const next = (prev ? prev.catch(() => {}) : Promise.resolve()).then(run);
    loading.current = next;
    await next;
    if (loading.current === next) loading.current = null;
  }, [apply]);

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

  const value = {
    ...state,
    reload: load,
    /** The logged-in employee (for the register and back office), or null. */
    user: loggedIn ? employee : null,
    settings: me?.settings || null,
    store: me?.store || null,
    level,
    isAdmin: Boolean(me?.is_admin),
    via: state.viaAccount ? 'account' : me?.via || null,
    can: (role) => loggedIn && level >= ROLE_LEVEL[role],

    /** Links this browser to a store with the code from its QR link. */
    async enroll(code, name) {
      const { data: { session: dev } } = await device.auth.getSession();
      if (!dev) {
        const { error } = await device.auth.signInAnonymously();
        if (error) throw new Error(/anonymous/i.test(error.message) ? 'Device sign-ins are turned off. Ask your landlord to enable Anonymous sign-ins in Supabase.' : error.message);
      }
      selectAccount(false);
      await session$.enroll(code, name);
      // An owner who scans their own QR while signed in with email keeps that login.
      await load();
    },
    async pinLogin(pin) {
      selectAccount(false);
      const result = await session$.pinLogin(pin);
      apply(result, {});
    },
    async signOut() {
      if (state.viaAccount) {
        await account.auth.signOut();
      } else if (me?.via === 'pin') {
        try { await session$.pinLogout(); } catch { /* ignore */ }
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
    endRecovery: () => setState((s) => ({ ...s, recovery: false })),
    setSettings(settings) {
      const full = withDefaults(settings);
      setCurrency(full.currency);
      setSession({ store: me?.store || null, settings: full });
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
