// Two Supabase clients, each with its own saved session:
//
//  - device:  an anonymous sign-in, linked to one store by scanning its join
//             QR code. Staff then log in on it with their PIN. Used by phones,
//             tablets and the time-clock kiosk.
//  - account: an email + password sign-in, for store owners and the platform admin.
//             An owner gets full access only through this login.
//
// The app talks through `account` when someone is signed in with email on this
// browser, and through `device` otherwise.
//
// Only the public anon key belongs here. NEVER put the service_role key in the
// frontend: it bypasses row-level security.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const configured = Boolean(url && key);

const make = (storageKey, detectSessionInUrl) => createClient(url, key, {
  auth: { storageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl },
});

export const device = configured ? make('saripos-device', false) : null;
export const account = configured ? make('saripos-account', true) : null;

let current = device;
/** The client the app is currently using (see above). */
export const db = () => current;
export const selectAccount = (yes) => { current = yes ? account : device; };
export const usingAccount = () => current === account;
