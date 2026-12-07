import { useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowRight, Mail, QrCode, Smartphone } from 'lucide-react';
import { useAuth } from '../context';
import { Field, Spinner } from '../components/ui';

export const joinLink = (code) => `${window.location.origin}/join/${code}`;

/** Cleans what people type or paste: a full link, lowercase, spaces. */
const cleanCode = (s) => {
  const m = String(s).match(/join\/([A-Za-z0-9-]+)/);
  return (m ? m[1] : s).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{5})(.)/, '$1-$2').slice(0, 11);
};

const defaultDeviceName = () => {
  const ua = navigator.userAgent;
  if (/iPad|Tablet/i.test(ua)) return 'Tablet';
  if (/Android|iPhone|Mobile/i.test(ua)) return 'Phone';
  return 'Computer';
};

export function Card({ title, subtitle, children }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-slate-900 px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-11 w-11" />
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-slate-900">{title}</h1>
            {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function JoinForm({ initial = '' }) {
  const { enroll } = useAuth();
  const navigate = useNavigate();
  const [code, setCode] = useState(cleanCode(initial));
  const [name, setName] = useState(defaultDeviceName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await enroll(code, name.trim()); navigate('/', { replace: true }); } catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Store link code" hint="On the store’s QR code or link, e.g. K7QX2-M9PZD.">
        <input className="input font-mono text-lg tracking-wider" value={code} onChange={(e) => setCode(cleanCode(e.target.value))}
          autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="XXXXX-XXXXX" autoFocus={!initial} required />
      </Field>
      <Field label="Name this device" hint="So the owner can tell devices apart.">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
      </Field>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <button className="btn-primary w-full py-3" disabled={busy || code.length < 11}>{busy ? <Spinner /> : <>Link this device <ArrowRight size={18} /></>}</button>
    </form>
  );
}

/** A device that isn't linked to any store yet. */
export function Welcome() {
  const { accountEmail, signOutAccount, unlinkedAccount } = useAuth();
  const [typing, setTyping] = useState(false);
  return (
    <Card title="SariPOS" subtitle="Point of sale and time clock">
      {accountEmail && (
        <div className="mb-5 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          You are signed in as <b>{accountEmail}</b>, but this email is not linked to a store yet.
          Ask your landlord to add you as the store owner with this exact email, then reload.
          <button className="mt-2 block font-semibold underline" onClick={signOutAccount}>Sign out</button>
        </div>
      )}
      {!unlinkedAccount && (typing ? <JoinForm /> : (
        <>
          <div className="flex gap-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
            <QrCode className="shrink-0 text-slate-400" size={28} />
            <p>To use this phone or tablet for a store, <b>scan the store’s QR code</b> with the camera, or open the link the owner sent you.</p>
          </div>
          <button className="btn-secondary mt-4 w-full py-3" onClick={() => setTyping(true)}><Smartphone size={18} /> Type the store code instead</button>
        </>
      ))}
      {!accountEmail && (
        <Link to="/account" className="mt-6 flex items-center justify-center gap-2 text-sm font-medium text-slate-500 hover:text-slate-800">
          <Mail size={16} /> Owner or landlord? Sign in with email
        </Link>
      )}
    </Card>
  );
}

/** /join/:code: the link inside a store's QR code. */
export function Join() {
  const { code } = useParams();
  const { store } = useAuth();
  return (
    <Card title="Link this device" subtitle="It will open this store’s register and time clock.">
      {store && (
        <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This device is linked to <b>{store.name}</b>. Linking it again moves it to the store of this code.
          <Link to="/" className="mt-1 block font-semibold underline">Keep {store.name}</Link>
        </p>
      )}
      <JoinForm initial={code} />
    </Card>
  );
}
