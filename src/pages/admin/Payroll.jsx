import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Banknote } from 'lucide-react';
import { api } from '../../api';
import { useAuth, useToast } from '../../context';
import { money, date, dayKey } from '../../lib/format';
import { PageHeader, Loading, Empty, Modal, Field, Spinner } from '../../components/ui';

/** Suggested pay periods for a frequency: [current, previous]. */
export function suggestPeriods(freq, today = new Date()) {
  const d = (y, m, day) => dayKey(new Date(y, m, day));
  const y = today.getFullYear(), m = today.getMonth(), day = today.getDate();
  if (freq === 'semi-monthly') {
    return day <= 15
      ? [[d(y, m, 1), d(y, m, 15)], [d(y, m - 1, 16), d(y, m, 0)]]
      : [[d(y, m, 16), d(y, m + 1, 0)], [d(y, m, 1), d(y, m, 15)]];
  }
  if (freq === 'monthly') return [[d(y, m, 1), d(y, m + 1, 0)], [d(y, m - 1, 1), d(y, m, 0)]];
  const span = freq === 'weekly' ? 7 : 14;
  const monday = new Date(y, m, day - ((today.getDay() + 6) % 7));
  const start = new Date(monday); if (span === 14) start.setDate(start.getDate() - 7);
  const end = new Date(start); end.setDate(end.getDate() + span - 1);
  const pStart = new Date(start); pStart.setDate(pStart.getDate() - span);
  const pEnd = new Date(start); pEnd.setDate(pEnd.getDate() - 1);
  return [[dayKey(start), dayKey(end)], [dayKey(pStart), dayKey(pEnd)]];
}

export default function Payroll() {
  const toast = useToast();
  const navigate = useNavigate();
  const { settings } = useAuth();
  const [runs, setRuns] = useState(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => { api.get('/payroll/runs').then(setRuns).catch((e) => toast(e.message, 'error')); }, [toast]);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Payroll" subtitle="Pay is computed from time clock records, schedules and pay rates" actions={
        <button className="btn-primary" onClick={() => setCreating(true)}><Plus size={16} /> New payroll run</button>
      } />
      <div className="card overflow-hidden">
        {!runs ? <Loading /> : runs.length === 0 ? (
          <Empty icon={Banknote} title="No payroll runs yet">Set employee pay rates and schedules, let them clock in for a while, then create a payroll run for the pay period.</Empty>
        ) : (
          <table className="table">
            <thead><tr><th>Pay period</th><th>Frequency</th><th>Employees</th><th className="text-right">Gross</th><th className="text-right">Net pay</th><th>Status</th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="cursor-pointer" onClick={() => navigate(`/admin/payroll/${r.id}`)}>
                  <td className="font-medium">{date(r.period_start + 'T00:00')} – {date(r.period_end + 'T00:00')}</td>
                  <td className="capitalize text-slate-500">{r.frequency}</td>
                  <td>{r.employees}</td>
                  <td className="text-right tabular-nums">{money(r.gross)}</td>
                  <td className="text-right font-semibold tabular-nums">{money(r.net)}</td>
                  <td>{r.status === 'finalized' ? <span className="badge bg-brand-100 text-brand-800">Finalized</span> : <span className="badge bg-amber-100 text-amber-800">Draft</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && <NewRun settings={settings} onClose={() => setCreating(false)} onCreated={(run) => navigate(`/admin/payroll/${run.id}`)} />}
    </div>
  );
}

function NewRun({ settings, onClose, onCreated }) {
  const toast = useToast();
  const [freq, setFreq] = useState(settings.pay_frequency || 'semi-monthly');
  const [cur, prev] = suggestPeriods(freq);
  const [period, setPeriod] = useState(prev);
  const [emps, setEmps] = useState(null);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/employees').then((all) => {
      const payable = all.filter((e) => e.active && e.rate > 0);
      setEmps(payable); setSelected(payable.map((e) => e.id));
    });
  }, []);
  useEffect(() => { setPeriod(suggestPeriods(freq)[1]); }, [freq]);

  async function create() {
    setBusy(true);
    try { onCreated(await api.post('/payroll/runs', { period_start: period[0], period_end: period[1], frequency: freq, employee_ids: selected })); }
    catch (e) { toast(e.message, 'error'); setBusy(false); }
  }

  return (
    <Modal title="New payroll run" onClose={onClose} footer={
      <button className="btn-primary" disabled={busy || !selected.length} onClick={create}>{busy ? <Spinner /> : `Compute payroll for ${selected.length}`}</button>
    }>
      <Field label="Pay frequency">
        <select className="input" value={freq} onChange={(e) => setFreq(e.target.value)}>
          <option value="weekly">Weekly</option>
          <option value="bi-weekly">Every 2 weeks</option>
          <option value="semi-monthly">Twice a month (1–15, 16–end)</option>
          <option value="monthly">Monthly</option>
        </select>
      </Field>
      <div className="mt-3 flex gap-2">
        <button className="btn-secondary btn-sm" onClick={() => setPeriod(prev)}>Previous period</button>
        <button className="btn-secondary btn-sm" onClick={() => setPeriod(cur)}>Current period</button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Field label="From"><input className="input" type="date" value={period[0]} onChange={(e) => setPeriod([e.target.value, period[1]])} /></Field>
        <Field label="To"><input className="input" type="date" value={period[1]} onChange={(e) => setPeriod([period[0], e.target.value])} /></Field>
      </div>
      <p className="label mt-5">Employees</p>
      {!emps ? <Loading /> : emps.length === 0 ? <p className="text-sm text-slate-500">No active employees with a pay rate. Set rates in Employees.</p> : (
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {emps.map((e) => (
            <label key={e.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
              <input type="checkbox" checked={selected.includes(e.id)} onChange={() => setSelected((s) => (s.includes(e.id) ? s.filter((x) => x !== e.id) : [...s, e.id]))} />
              <span className="flex-1 text-sm">{e.name}</span>
              <span className="text-xs text-slate-500">{money(e.rate)} / {e.pay_type.replace('ly', '').replace('dai', 'day')}</span>
            </label>
          ))}
        </div>
      )}
      <p className="mt-4 text-xs text-slate-500">
        The run starts as a draft. You can add other earnings or deductions (e.g. cash advances) and recalculate before finalizing.
        {settings.ph_statutory ? ' SSS, PhilHealth, Pag-IBIG and withholding tax are computed automatically.' : ''}
      </p>
    </Modal>
  );
}
