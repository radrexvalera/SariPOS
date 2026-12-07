import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ScanFace, Mail, Unlink } from 'lucide-react';
import { useAuth } from '../context';
import { PinPad } from '../components/ui';

export default function Login() {
  const { pinLogin, store, me, leaveStore, hris } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10000); return () => clearInterval(t); }, []);

  async function login(pin) {
    setBusy(true); setError('');
    try { await pinLogin(pin); } catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <div className="flex flex-col justify-between bg-slate-900 p-8 text-white lg:w-2/5 lg:p-12">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-10 w-10" />
          <div className="min-w-0">
            <p className="truncate text-lg font-semibold">{store?.name}</p>
            {me?.device?.name && <p className="truncate text-xs text-slate-400">This device: {me.device.name}</p>}
          </div>
        </div>
        <div className="my-8 lg:my-0">
          <p className="text-5xl font-bold tabular-nums lg:text-6xl">{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</p>
          <p className="mt-2 text-slate-400">{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        </div>
        {hris ? (
          <a href="/timeclock" className="inline-flex w-fit items-center gap-2 rounded-xl bg-white/10 px-5 py-3 font-semibold hover:bg-white/15">
            <ScanFace size={20} /> Clock in / out
          </a>
        ) : <span />}
      </div>
      <div className="flex flex-1 flex-col items-center justify-center bg-slate-100 p-8">
        <h1 className="mb-1 text-xl font-bold text-slate-900">Enter your PIN</h1>
        <p className="mb-8 text-sm text-slate-500">to open the register</p>
        <PinPad onSubmit={login} busy={busy} error={error} submitLabel="Log in" />
        <div className="mt-10 flex flex-col items-center gap-3 text-sm">
          <Link to="/account" className="flex items-center gap-2 font-medium text-slate-500 hover:text-slate-800"><Mail size={16} /> Owner? Sign in with email for full access</Link>
          <button className="flex items-center gap-2 text-slate-400 hover:text-red-600"
            onClick={() => window.confirm(`Unlink this device from ${store?.name}? You will need the store's QR code to link it again.`) && leaveStore()}>
            <Unlink size={14} /> Unlink this device
          </button>
        </div>
      </div>
    </div>
  );
}
