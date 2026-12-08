import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import { api } from '../../api';
import { useAuth, useToast } from '../../context';
import { dateTime } from '../../lib/format';
import { PageHeader, Field, Toggle, Spinner, Loading } from '../../components/ui';
import { joinLink } from '../Welcome';

function ListInput({ value, onChange }) {
  const [text, setText] = useState(value.join(', '));
  return (
    <input className="input" value={text} onChange={(e) => {
      setText(e.target.value);
      onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean));
    }} />
  );
}

function Section({ id, title, desc, children }) {
  return (
    <section id={id} className="card grid scroll-mt-4 gap-6 p-6 md:grid-cols-[220px_1fr]">
      <div>
        <h2 className="font-semibold text-slate-900">{title}</h2>
        {desc && <p className="mt-1 text-sm text-slate-500">{desc}</p>}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

export default function Settings() {
  const { settings, setSettings, hris } = useAuth();
  const toast = useToast();
  const [f, setF] = useState(settings);
  const [busy, setBusy] = useState(false);
  const set = (k, numeric) => (e) => {
    const v = e?.target ? e.target.value : e;
    setF({ ...f, [k]: numeric ? (v === '' ? '' : Number(v)) : v });
  };

  async function save() {
    setBusy(true);
    try { setSettings(await api.put('/settings', f)); toast('Settings saved'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-20">
      <PageHeader title="Settings" actions={<button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save changes'}</button>} />

      <Section title="Business" desc={hris ? "Shown on receipts and payslips." : "Shown on receipts."}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" className="sm:col-span-2"><input className="input" value={f.store_name} onChange={set('store_name')} /></Field>
          <Field label="Type of business">
            <select className="input" value={f.business_type} onChange={set('business_type')}>
              <option value="coffee">Coffee shop / Café</option>
              <option value="restaurant">Restaurant / Food</option>
              <option value="retail">Retail / Sari-sari store</option>
              <option value="services">Salon / Services</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="Currency symbol"><input className="input" value={f.currency} onChange={set('currency')} maxLength={4} /></Field>
          <Field label="Address" className="sm:col-span-2"><input className="input" value={f.address} onChange={set('address')} /></Field>
          <Field label="Phone"><input className="input" value={f.phone} onChange={set('phone')} /></Field>
          <Field label="TIN / Tax ID"><input className="input" value={f.tin} onChange={set('tin')} /></Field>
        </div>
      </Section>

      <Section title="Register" desc="How the point of sale behaves.">
        <Toggle checked={f.tax_enabled !== false} onChange={set('tax_enabled')} label={`Charge ${f.tax_name || 'VAT'}`}
          hint="Turn off if the store is not VAT-registered (e.g. non-VAT or below the VAT threshold). New sales then carry no VAT; past receipts keep theirs." />
        {f.tax_enabled !== false && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Tax name"><input className="input" value={f.tax_name} onChange={set('tax_name')} /></Field>
              <Field label="Tax rate (%)"><input className="input" type="number" step="any" min="0" value={f.tax_rate} onChange={set('tax_rate', true)} /></Field>
            </div>
            <Toggle checked={f.tax_inclusive} onChange={set('tax_inclusive')} label="Prices include tax" hint="On: menu prices already include VAT. Off: tax is added at checkout." />
          </>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Loyalty points (% of sale)" hint="0 turns loyalty off"><input className="input" type="number" step="any" min="0" value={f.loyalty_percent} onChange={set('loyalty_percent', true)} /></Field>
        </div>
        <Toggle checked={f.require_shift} onChange={set('require_shift')} label="Require an open shift to sell" hint="Tracks the cash drawer per shift." />
        <Field label="Payment methods" hint="Comma separated. Keep “Cash” so change is computed."><ListInput value={f.payment_types} onChange={set('payment_types')} /></Field>
        <Field label="Order types" hint="Comma separated. Leave empty to hide."><ListInput value={f.order_types} onChange={set('order_types')} /></Field>
      </Section>

      <Section title="Receipt">
        <Field label="Header text"><textarea className="input" rows={2} value={f.receipt_header} onChange={set('receipt_header')} /></Field>
        <Field label="Footer text"><textarea className="input" rows={2} value={f.receipt_footer} onChange={set('receipt_footer')} /></Field>
      </Section>

      {hris && <>
      <Section title="Time clock & attendance" desc="Used to compute late, undertime and overtime.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Grace period (minutes)" hint="Clock-ins within this time are not late."><input className="input" type="number" min="0" value={f.grace_minutes} onChange={set('grace_minutes', true)} /></Field>
          <Field label="Unpaid break (minutes)" hint="Deducted from shifts longer than 5 hours."><input className="input" type="number" min="0" value={f.break_minutes} onChange={set('break_minutes', true)} /></Field>
          <Field label="Face match strictness" hint="Lower is stricter. 0.45–0.55 works well.">
            <input className="input" type="number" step="0.01" min="0.3" max="0.7" value={f.face_threshold} onChange={set('face_threshold', true)} />
          </Field>
        </div>
        <Toggle checked={f.require_photo} onChange={set('require_photo')} label="Require a photo for every punch" hint="Discourages buddy punching. PIN punches also take a photo." />
        <Toggle checked={f.count_early_in} onChange={set('count_early_in')} label="Pay for time before scheduled start" hint="Off: early clock-ins count from the scheduled start time." />
      </Section>

      <Section title="Payroll">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Default pay frequency">
            <select className="input" value={f.pay_frequency} onChange={set('pay_frequency')}>
              <option value="weekly">Weekly</option>
              <option value="bi-weekly">Every 2 weeks</option>
              <option value="semi-monthly">Twice a month</option>
              <option value="monthly">Monthly</option>
            </select>
          </Field>
          <Field label="Overtime rate" hint="1.25 = 125%"><input className="input" type="number" step="0.05" min="1" value={f.ot_multiplier} onChange={set('ot_multiplier', true)} /></Field>
          <Field label="Minimum overtime (min)" hint="Shorter extra time is ignored"><input className="input" type="number" min="0" value={f.ot_min_minutes} onChange={set('ot_min_minutes', true)} /></Field>
        </div>
        <Toggle checked={f.ph_statutory} onChange={set('ph_statutory')} label="Philippine statutory deductions"
          hint="SSS (5% employee share, MSC ₱5,000–₱35,000), PhilHealth (2.5%), Pag-IBIG (2%, max ₱200) and TRAIN withholding tax. Turn off outside the Philippines." />
      </Section>
      </>}

      <div className="flex justify-end"><button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save changes'}</button></div>

      <Devices />
    </div>
  );
}

/** Link phones and tablets to this store, and see or remove the linked ones. */
function Devices() {
  const toast = useToast();
  const { me, hris } = useAuth();
  const [data, setData] = useState(null);
  const [qr, setQr] = useState('');
  const load = () => api.get('/devices').then(setData).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const link = data ? joinLink(data.join_code) : '';
  useEffect(() => { if (link) QRCode.toDataURL(link, { margin: 1, width: 360 }).then(setQr).catch(() => {}); }, [link]);
  // Opened as /admin/settings#devices (e.g. from the setup guide): scroll here once it has loaded.
  useEffect(() => {
    if (data && window.location.hash === '#devices') document.getElementById('devices')?.scrollIntoView({ behavior: 'smooth' });
  }, [data]);

  async function rotate() {
    if (!window.confirm('Make a new link? The old QR code and link stop working for new devices. Devices already linked keep working.')) return;
    try { const r = await api.post('/devices/join-code'); setData((d) => ({ ...d, join_code: r.join_code })); toast('New link made'); } catch (e) { toast(e.message, 'error'); }
  }
  async function remove(d) {
    if (!window.confirm(`Unlink “${d.name || 'this device'}”? It will need the QR code to be used again.`)) return;
    try { await api.del(`/devices/${d.user_id}`); load(); toast('Device unlinked'); } catch (e) { toast(e.message, 'error'); }
  }
  const copy = () => navigator.clipboard?.writeText(link).then(() => toast('Link copied'), () => toast(link));

  return (
    <Section id="devices" title="Devices" desc={`Phones, tablets and computers that open this store’s register${hris ? " and time clock" : ""}.`}>
      {!data ? <Loading /> : (
        <>
          <div className="flex flex-col items-center gap-4 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-start">
            {qr ? <img src={qr} alt={`QR code for ${link}`} className="h-36 w-36 shrink-0 rounded-lg bg-white p-1 ring-1 ring-slate-200" /> : <div className="h-36 w-36 shrink-0" />}
            <div className="w-full min-w-0 text-sm sm:flex-1">
              <p className="font-semibold text-slate-900">Link a new device</p>
              <p className="mt-1 text-slate-600">Scan this QR code with the device’s camera, or send it the link. Anyone with the link can link a device (they still need a PIN to sell), so keep it private.</p>
              <div className="mt-2 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md bg-white px-2 py-1 text-xs ring-1 ring-slate-200">{link}</code>
                <button className="btn-secondary btn-sm" onClick={copy}><Copy size={14} /> Copy</button>
              </div>
              <button className="mt-2 flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800" onClick={rotate}>
                <RefreshCw size={12} /> Make a new link (stops the old one)
              </button>
            </div>
          </div>
          {data.devices.length === 0 ? <p className="text-sm text-slate-500">No devices linked yet.</p> : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {data.devices.map((d) => (
                <li key={d.user_id} className="flex items-center gap-3 px-4 py-3">
                  <Smartphone size={18} className="shrink-0 text-slate-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900">{d.name || 'Device'}{d.user_id === me?.user_id ? ' (this device)' : ''}</p>
                    <p className="truncate text-xs text-slate-500">
                      {d.employee_name ? `${d.employee_name} logged in` : 'Nobody logged in'} · linked {dateTime(d.created_at)}
                    </p>
                  </div>
                  <button className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => remove(d)} title="Unlink" aria-label={`Unlink ${d.name || 'device'}`}><Trash2 size={16} /></button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Section>
  );
}
