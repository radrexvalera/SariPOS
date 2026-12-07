import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { account } from '../lib/supabase';
import { useAuth, useToast } from '../context';
import { Field, Spinner } from '../components/ui';
import { Card } from './Welcome';

const redirect = (path) => `${window.location.origin}${path}`;

/**
 * Email sign-in for store owners and the platform admin.
 * A new business signs up here, confirms its email, then creates its store
 * (free trial). If the platform admin already set up the store with this
 * email, the account is linked to it instead. The very first account created
 * on a new SarapPOS server becomes the platform admin.
 */
export default function Account() {
  const { accountEmail, recovery, endRecovery, reload } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState(() => (new URLSearchParams(window.location.search).has('signup') ? 'signup' : 'signin')); // signin | signup | reset
  const [f, setF] = useState({ email: '', password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  if (recovery) return <NewPassword onDone={() => { endRecovery(); navigate('/', { replace: true }); }} />;
  if (accountEmail) return <Navigate to="/" replace />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(''); setSent('');
    try {
      const email = f.email.trim().toLowerCase();
      if (mode === 'signin') {
        const { error: err } = await account.auth.signInWithPassword({ email, password: f.password });
        if (err) throw err;
        await reload();
        navigate('/', { replace: true });
        return;
      }
      if (mode === 'signup') {
        if (f.password !== f.password2) throw new Error('The passwords do not match');
        const { data, error: err } = await account.auth.signUp({ email, password: f.password, options: { emailRedirectTo: redirect('/') } });
        if (err) throw err;
        if (data.session) { await reload(); navigate('/', { replace: true }); return; }
        setSent(`We sent a confirmation link to ${email}. Open it on this device to finish.`);
      } else {
        const { error: err } = await account.auth.resetPasswordForEmail(email, { redirectTo: redirect('/account') });
        if (err) throw err;
        setSent(`If ${email} has an account, a link to set a new password is on its way. Nothing after a few minutes? Check spam. If you have never signed in with this email, create your account first with “Start your free trial”.`);
      }
    } catch (err) {
      setError(/Invalid login/i.test(err.message) ? 'Wrong email or password' : /not confirmed/i.test(err.message) ? 'Confirm your email first: open the link we sent you.' : err.message);
    }
    setBusy(false);
  }

  const titles = { signin: 'Owner sign-in', signup: 'Start your free trial', reset: 'Forgot password' };
  const subtitles = {
    signin: 'For store owners. Staff log in with their PIN on the store’s device.',
    signup: 'Create your account, then set up your store. If SarapPOS already set up your store, use that email.',
    reset: 'We will email you a link.',
  };

  return (
    <Card title={titles[mode]} subtitle={subtitles[mode]}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><input className="input" type="email" autoComplete="email" value={f.email} onChange={set('email')} required autoFocus /></Field>
        {mode !== 'reset' && (
          <Field label="Password" hint={mode === 'signup' ? 'At least 8 characters.' : undefined}>
            <input className="input" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={f.password} onChange={set('password')} required minLength={mode === 'signup' ? 8 : undefined} />
          </Field>
        )}
        {mode === 'signup' && <Field label="Repeat password"><input className="input" type="password" autoComplete="new-password" value={f.password2} onChange={set('password2')} required /></Field>}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {sent && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800">{sent}</p>}
        <button className="btn-primary w-full py-3" disabled={busy}>{busy ? <Spinner /> : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send link'}</button>
      </form>
      <div className="mt-5 flex flex-col items-center gap-2 text-sm">
        {mode !== 'signin' && <button className="font-medium text-brand-700" onClick={() => { setMode('signin'); setError(''); setSent(''); }}>I have an account</button>}
        {mode === 'signin' && <button className="font-medium text-brand-700" onClick={() => { setMode('signup'); setError(''); }}>New to SarapPOS? Start a free trial</button>}
        {mode === 'signin' && <button className="text-slate-500 hover:text-slate-800" onClick={() => { setMode('reset'); setError(''); }}>Forgot password?</button>}
        <Link to="/" className="mt-2 text-slate-500 hover:text-slate-800">Back</Link>
      </div>
    </Card>
  );
}

function NewPassword({ onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (f.password !== f.password2) return setError('The passwords do not match');
    setBusy(true); setError('');
    const { error: err } = await account.auth.updateUser({ password: f.password });
    if (err) { setError(err.message); setBusy(false); return; }
    toast('Password changed');
    onDone();
  }
  return (
    <Card title="Set a new password">
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password" hint="At least 8 characters."><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} autoFocus /></Field>
        <Field label="Repeat new password"><input className="input" type="password" autoComplete="new-password" value={f.password2} onChange={(e) => setF({ ...f, password2: e.target.value })} required /></Field>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button className="btn-primary w-full py-3" disabled={busy}>{busy ? <Spinner /> : 'Save password'}</button>
      </form>
    </Card>
  );
}
