import { useState } from 'react';
import { Bluetooth, Smartphone, Printer, Check } from 'lucide-react';
import { useAuth, useToast } from '../context';
import { getPrefs, savePrefs, usePrinter, bleSupported, bleConnect, bleConnected, bleName } from '../lib/printer';
import { PageHeader, Field, Toggle, Spinner } from '../components/ui';

const isAndroid = /Android/i.test(navigator.userAgent);
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export default function PrinterSetup() {
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-16">
      <PageHeader title="Printer setup" subtitle="Receipt printers use ESC/POS, the language of almost every 58mm and 80mm thermal printer." />
      <DevicePrinter />
    </div>
  );
}

function MethodCard({ active, onClick, icon: Icon, title, children, disabled, badge }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`flex w-full items-start gap-3 rounded-xl border-2 p-4 text-left transition disabled:opacity-50 ${active ? 'border-brand-600 bg-brand-50' : 'border-slate-200 hover:border-slate-300'}`}>
      <Icon size={22} className={active ? 'text-brand-700' : 'text-slate-400'} />
      <span className="flex-1">
        <span className="flex items-center gap-2 font-semibold text-slate-900">{title}{badge && <span className="badge bg-brand-100 text-brand-800">{badge}</span>}</span>
        <span className="mt-0.5 block text-sm text-slate-500">{children}</span>
      </span>
      {active && <Check size={18} className="text-brand-700" />}
    </button>
  );
}

function DevicePrinter() {
  const { settings } = useAuth();
  const toast = useToast();
  const { printTest, kickDrawer, portal } = usePrinter();
  const [p, setP] = useState(() => getPrefs(settings));
  const [busy, setBusy] = useState('');
  const [bt, setBt] = useState({ name: bleName(), connected: bleConnected() });
  const update = (patch) => { const n = { ...p, ...patch }; setP(n); savePrefs(n); };

  async function connect() {
    setBusy('connect');
    try { const name = await bleConnect(); setBt({ name, connected: true }); toast(`Connected to ${name || 'printer'}`); }
    catch (e) { if (e.name !== 'NotFoundError') toast(e.message, 'error'); }
    setBusy('');
  }
  async function test() {
    setBusy('test');
    try { await printTest(); if (p.method !== 'browser') toast('Test page sent'); } catch { /* toast shown */ }
    setBt({ name: bleName(), connected: bleConnected() });
    setBusy('');
  }

  return (
    <section className="card p-6">
      <h2 className="font-semibold text-slate-900">This device</h2>
      <p className="mb-4 text-sm text-slate-500">How receipts print from this {isIOS ? 'iPhone/iPad' : isAndroid ? 'Android device' : 'computer'}. Each device remembers its own choice.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <MethodCard active={p.method === 'bluetooth'} onClick={() => update({ method: 'bluetooth' })} icon={Bluetooth} title="Bluetooth printer (direct)" disabled={!bleSupported()}>
          {bleSupported() ? 'Connects straight to a Bluetooth LE printer from Chrome or Edge. Not every cheap printer supports BLE.' : 'Not available in this browser (iPhone/iPad and Firefox cannot use Bluetooth).'}
        </MethodCard>
        {isAndroid && (
          <MethodCard active={p.method === 'rawbt'} onClick={() => update({ method: 'rawbt' })} icon={Smartphone} title="RawBT app (Android)">
            For classic Bluetooth printers. Install <a className="text-brand-700 underline" href="https://play.google.com/store/apps/details?id=ru.a402d.rawbtprinter" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>RawBT</a> and pair the printer in it once.
          </MethodCard>
        )}
        <MethodCard active={p.method === 'browser'} onClick={() => update({ method: 'browser' })} icon={Printer} title="Browser print dialog">
          For printers with a driver installed on this device. Shows the print dialog every time.
        </MethodCard>
      </div>

      {p.method === 'bluetooth' && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-4">
          <Bluetooth size={18} className={bt.connected ? 'text-brand-600' : 'text-slate-400'} />
          <span className="flex-1 text-sm">{bt.name ? <><b>{bt.name}</b> · {bt.connected ? 'connected' : 'will reconnect when printing'}</> : 'No printer chosen yet. Turn the printer on, then connect.'}</span>
          <button className="btn-secondary btn-sm" onClick={connect} disabled={busy === 'connect'}>{busy === 'connect' ? <Spinner /> : bt.name ? 'Change printer' : 'Connect printer'}</button>
        </div>
      )}

      <div className="mt-5 space-y-3">
        {['bluetooth', 'rawbt'].includes(p.method) && (
          <Field label="Paper width" className="max-w-48">
            <select className="input" value={p.paper} onChange={(e) => update({ paper: Number(e.target.value) })}>
              <option value={58}>58 mm</option>
              <option value={80}>80 mm</option>
            </select>
          </Field>
        )}
        <div className="space-y-1">
          <Toggle checked={p.auto_print} onChange={(v) => update({ auto_print: v })} label="Print receipt automatically after each sale" />
          {p.method !== 'browser' && <Toggle checked={p.drawer} onChange={(v) => update({ drawer: v })} label="Open cash drawer on cash sales" hint="For drawers plugged into the printer's RJ11 port." />}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button className="btn-primary" onClick={test} disabled={!!busy}>{busy === 'test' ? <Spinner /> : <><Printer size={16} /> Print test page</>}</button>
        {p.method !== 'browser' && p.drawer && <button className="btn-secondary" onClick={() => kickDrawer().catch(() => {})}>Open drawer</button>}
      </div>
      {portal}
    </section>
  );
}
