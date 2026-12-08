import { useEffect, useRef, useState } from 'react';
import { Plus, UserCog, ScanFace, Check, Trash2 } from 'lucide-react';
import { api } from '../../api';
import { useAuth, useToast } from '../../context';
import { money, time } from '../../lib/format';
import { PageHeader, Loading, Empty, Modal, Field, Toggle, Spinner } from '../../components/ui';
import Camera from '../../components/Camera';
import { loadFace, detectFace } from '../../lib/face';

const ROLES = {
  staff: 'Staff – time clock only',
  cashier: 'Cashier – register & receipts',
  manager: 'Manager – back office',
  owner: 'Owner – full access incl. payroll',
};
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PAY = { hourly: 'per hour', daily: 'per day', monthly: 'per month' };

const blank = {
  name: '', role: 'staff', position: '', phone: '', email: '', hired_at: '', pin: '',
  pay_type: 'daily', rate: '', allowance: '', schedule_start: '08:00', schedule_end: '17:00', work_days: '1,2,3,4,5,6',
  statutory: true, sss_no: '', philhealth_no: '', pagibig_no: '', tin: '', active: true,
};

export default function Employees() {
  const toast = useToast();
  const { settings, hris } = useAuth();
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);
  const [enroll, setEnroll] = useState(null);
  const [showInactive, setShowInactive] = useState(false);
  const load = () => api.get('/employees').then(setList).catch((e) => toast(e.message, 'error'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = (list || []).filter((e) => showInactive || e.active);
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Employees" subtitle={hris ? 'Staff profiles, PINs, pay rates, schedules and face enrollment' : 'Staff profiles and PINs'} actions={
        <button className="btn-primary" onClick={() => setEditing(blank)}><Plus size={16} /> Add employee</button>
      } />
      <label className="mb-3 flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive</label>
      <div className="card overflow-hidden">
        {!list ? <Loading /> : shown.length === 0 ? <Empty icon={UserCog} title="No employees yet" /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Employee</th><th>Role</th>{hris && <><th>Schedule</th><th className="text-right">Rate</th><th>Face</th><th>Status</th></>}</tr></thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.id} className={`cursor-pointer ${e.active ? '' : 'opacity-50'}`} onClick={() => setEditing({ ...blank, ...e, pin: '', statutory: !!e.statutory, active: !!e.active })}>
                    <td>
                      <div className="flex items-center gap-3">
                        {e.face_photo ? <img src={e.face_photo} alt="" className="h-9 w-9 rounded-full object-cover" /> : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-200 font-semibold text-slate-600">{e.name[0]}</span>}
                        <div><p className="font-medium">{e.name}</p><p className="text-xs text-slate-500">{e.position || '—'}</p></div>
                      </div>
                    </td>
                    <td className="capitalize">{e.role}</td>
                    {hris && <>
                    <td className="whitespace-nowrap text-slate-500">{e.schedule_start}–{e.schedule_end}<br /><span className="text-xs">{e.work_days.split(',').map((d) => DAYS[d]).join(' ')}</span></td>
                    <td className="whitespace-nowrap text-right tabular-nums">{e.rate ? <>{money(e.rate)} <span className="text-xs text-slate-500">{PAY[e.pay_type]}</span></> : '—'}</td>
                    <td onClick={(ev) => ev.stopPropagation()}>
                      <button className={`btn-sm btn ${e.face_enrolled ? 'bg-brand-50 text-brand-800' : 'btn-secondary'}`} onClick={() => setEnroll(e)}>
                        {e.face_enrolled ? <><Check size={14} /> Enrolled</> : <><ScanFace size={14} /> Enroll</>}
                      </button>
                    </td>
                    <td>{e.clocked_in ? <span className="badge bg-brand-100 text-brand-800">On duty since {time(e.since)}</span> : <span className="text-xs text-slate-400">Off</span>}</td>
                    </>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <EmployeeForm emp={editing} settings={settings} hris={hris} onClose={() => setEditing(null)} onSaved={(saved) => {
        setEditing(null); load();
        if (hris && saved && !saved.face_enrolled && !editing.id) setEnroll(saved);
      }} />}
      {enroll && <EnrollFace emp={enroll} onClose={() => setEnroll(null)} onDone={() => { setEnroll(null); load(); }} />}
    </div>
  );
}

function EmployeeForm({ emp, settings, hris, onClose, onSaved }) {
  const toast = useToast();
  const { user } = useAuth();
  // Without HRIS there is no time clock, so new people start as cashiers.
  const [f, setF] = useState(() => (!hris && !emp.id && emp.role === 'staff' ? { ...emp, role: 'cashier' } : emp));
  const [tab, setTab] = useState('profile');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const days = f.work_days.split(',').filter(Boolean).map(Number);
  const toggleDay = (d) => setF({ ...f, work_days: (days.includes(d) ? days.filter((x) => x !== d) : [...days, d]).sort().join(',') });

  async function save() {
    if (!f.name.trim()) return toast('Name is required', 'error');
    if (!emp.id && !f.pin) { setTab('profile'); return toast('Set a PIN for this employee', 'error'); }
    setBusy(true);
    try {
      const body = { ...f, rate: Number(f.rate || 0), allowance: Number(f.allowance || 0), pin: f.pin || undefined };
      const saved = emp.id ? await api.put(`/employees/${emp.id}`, body) : await api.post('/employees', body);
      toast('Employee saved');
      onSaved(saved);
    } catch (e) { toast(e.message, 'error'); setBusy(false); }
  }

  const roles = Object.entries(ROLES)
    .filter(([r]) => user.role === 'owner' || ['staff', 'cashier'].includes(r) || r === emp.role)
    .filter(([r]) => hris || r !== 'staff' || emp.role === 'staff')
    .map(([r, l]) => [r, hris ? l : l.replace(' incl. payroll', '')]);
  return (
    <Modal title={emp.id ? emp.name : 'New employee'} size="lg" onClose={onClose} footer={
      <>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : 'Save'}</button>
      </>
    }>
      {hris && <div className="mb-5 flex gap-1 rounded-lg bg-slate-100 p-1">
        {[['profile', 'Profile'], ['pay', 'Pay & schedule'], ['gov', 'Government IDs']].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`flex-1 rounded-md py-1.5 text-sm font-semibold ${tab === k ? 'bg-white shadow-sm' : 'text-slate-500'}`}>{l}</button>
        ))}
      </div>}

      {tab === 'profile' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" className="sm:col-span-2"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
          <Field label="Position"><input className="input" placeholder="e.g. Barista" value={f.position || ''} onChange={set('position')} /></Field>
          <Field label="Access">
            <select className="input" value={f.role} onChange={set('role')} disabled={['owner', 'manager'].includes(emp.role) && user.role !== 'owner'}>
              {roles.map(([r, l]) => <option key={r} value={r}>{l}</option>)}
            </select>
          </Field>
          <Field label="Phone"><input className="input" value={f.phone || ''} onChange={set('phone')} /></Field>
          <Field label="Email"><input className="input" type="email" value={f.email || ''} onChange={set('email')} /></Field>
          <Field label="Date hired"><input className="input" type="date" value={f.hired_at || ''} onChange={set('hired_at')} /></Field>
          <Field label={emp.id ? 'New PIN (leave blank to keep)' : 'PIN'} hint={hris ? '4–8 digits, unique per employee. Used for login and the time clock.' : '4–8 digits, unique per employee. Used to log in to the register.'}>
            <input className="input" type="password" inputMode="numeric" autoComplete="new-password" value={f.pin} onChange={set('pin')} />
          </Field>
          {emp.id && <div className="sm:col-span-2"><Toggle checked={f.active} onChange={set('active')} label="Active" hint="Inactive employees cannot log in or clock in." /></div>}
        </div>
      )}

      {tab === 'pay' && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Pay basis">
            <select className="input" value={f.pay_type} onChange={set('pay_type')}>
              <option value="hourly">Hourly</option>
              <option value="daily">Daily</option>
              <option value="monthly">Monthly</option>
            </select>
          </Field>
          <Field label={`Rate ${PAY[f.pay_type]}`}><input className="input" type="number" min="0" step="any" value={f.rate} onChange={set('rate')} /></Field>
          <Field label="Allowance per pay period" hint="Non-taxable"><input className="input" type="number" min="0" step="any" value={f.allowance} onChange={set('allowance')} /></Field>
          <Field label="Shift start"><input className="input" type="time" value={f.schedule_start} onChange={set('schedule_start')} /></Field>
          <Field label="Shift end"><input className="input" type="time" value={f.schedule_end} onChange={set('schedule_end')} /></Field>
          <div className="text-xs text-slate-500 sm:pt-6">Includes a {settings.break_minutes}-minute unpaid break. Late after {settings.grace_minutes} min grace.</div>
          <div className="sm:col-span-3">
            <span className="label">Work days</span>
            <div className="flex flex-wrap gap-2">
              {DAYS.map((d, i) => (
                <button key={d} type="button" onClick={() => toggleDay(i)} className={`h-10 w-12 rounded-lg text-sm font-semibold ${days.includes(i) ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{d}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'gov' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="SSS no."><input className="input" value={f.sss_no || ''} onChange={set('sss_no')} /></Field>
          <Field label="PhilHealth no."><input className="input" value={f.philhealth_no || ''} onChange={set('philhealth_no')} /></Field>
          <Field label="Pag-IBIG no."><input className="input" value={f.pagibig_no || ''} onChange={set('pagibig_no')} /></Field>
          <Field label="TIN"><input className="input" value={f.tin || ''} onChange={set('tin')} /></Field>
          <div className="sm:col-span-2">
            <Toggle checked={f.statutory} onChange={set('statutory')} label="Deduct government contributions & tax"
              hint={settings.ph_statutory ? 'SSS, PhilHealth, Pag-IBIG and withholding tax.' : 'Philippine deductions are turned off in Settings.'} />
          </div>
        </div>
      )}
    </Modal>
  );
}

const SAMPLES = 3;

function EnrollFace({ emp, onClose, onDone }) {
  const toast = useToast();
  const cam = useRef(null);
  const [ready, setReady] = useState(false);
  const [models, setModels] = useState(false);
  const [samples, setSamples] = useState([]);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => { loadFace().then(() => setModels(true)).catch(() => setMsg('Face recognition could not load on this device.')); }, []);

  async function capture() {
    setRunning(true); setSamples([]);
    const got = [];
    let photo = null;
    let tries = 0;
    while (got.length < SAMPLES && tries < 40) {
      tries++;
      const face = await detectFace(cam.current?.video);
      if (!face) { setMsg('No face detected. Look straight at the camera.'); }
      else if (face.size < 0.2) { setMsg('Move closer to the camera.'); }
      else {
        got.push(face.descriptor);
        if (!photo) photo = cam.current.capture(360);
        setSamples([...got]);
        setMsg(got.length < SAMPLES ? 'Good! Turn your head slightly…' : 'Saving…');
        await new Promise((r) => setTimeout(r, 600));
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (got.length < SAMPLES) { setRunning(false); return setMsg('Could not get a clear face. Check the lighting and try again.'); }
    try {
      await api.put(`/employees/${emp.id}/face`, { descriptors: got, photo });
      toast(`Face enrolled for ${emp.name}`);
      onDone();
    } catch (e) { setMsg(e.message); setRunning(false); }
  }

  async function removeFace() {
    if (!confirm('Remove the enrolled face? This employee will need to use their PIN at the time clock.')) return;
    await api.del(`/employees/${emp.id}/face`);
    onDone();
  }

  return (
    <Modal title={`Enroll face · ${emp.name}`} onClose={onClose} footer={
      <>
        {emp.face_enrolled && <button className="btn-ghost mr-auto text-red-600" onClick={removeFace}><Trash2 size={16} /> Remove face</button>}
        <button className="btn-secondary" onClick={onClose}>Close</button>
        <button className="btn-primary" onClick={capture} disabled={!ready || !models || running}>{running ? <Spinner /> : <><ScanFace size={16} /> {emp.face_enrolled ? 'Re-enroll' : 'Start'}</>}</button>
      </>
    }>
      <Camera ref={cam} className="aspect-[4/3] w-full rounded-xl" onReady={() => setReady(true)}>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="aspect-[3/4] h-[70%] rounded-[50%] border-4 border-white/50" />
        </div>
      </Camera>
      <div className="mt-3 flex items-center gap-2">
        {Array.from({ length: SAMPLES }).map((_, i) => <div key={i} className={`h-2 flex-1 rounded-full ${i < samples.length ? 'bg-brand-600' : 'bg-slate-200'}`} />)}
      </div>
      <p className="mt-3 text-sm text-slate-600">{!models ? (msg || 'Loading face recognition…') : msg || 'Ask the employee to face the camera in good lighting, then press Start.'}</p>
      <p className="mt-2 text-xs text-slate-400">Only a numeric face signature and one reference photo are stored on your SarapPOS server.</p>
    </Modal>
  );
}
