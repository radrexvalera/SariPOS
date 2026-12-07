import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { ArrowLeft, Printer, Download, RefreshCw, Lock, Trash2 } from 'lucide-react';
import { api } from '../../api';
import { useAuth, useToast } from '../../context';
import { money, date, downloadCsv, minutesToHM } from '../../lib/format';
import { PageHeader, Loading, Modal, Field, Stat, usePrint, Spinner } from '../../components/ui';

const periodLabel = (run) => `${date(run.period_start + 'T00:00')} – ${date(run.period_end + 'T00:00')}`;

export function Payslip({ item, run, settings }) {
  const d = item.data;
  const cell = { padding: '3px 0' };
  const Table = ({ title, rows, total }) => (
    <div style={{ flex: 1 }}>
      <div style={{ fontWeight: 700, borderBottom: '1px solid #000', marginBottom: 4 }}>{title}</div>
      {rows.map((r, i) => <div key={i} style={{ ...cell, display: 'flex', justifyContent: 'space-between' }}><span>{r.label}</span><span>{money(r.amount)}</span></div>)}
      {rows.length === 0 && <div style={{ ...cell, color: '#666' }}>None</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #000', marginTop: 4, paddingTop: 4, fontWeight: 700 }}><span>Total</span><span>{money(total)}</span></div>
    </div>
  );
  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', fontSize: 12, color: '#000', padding: 16, border: '1px solid #000', marginBottom: 16, maxWidth: 720 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <div><div style={{ fontSize: 16, fontWeight: 700 }}>{settings.store_name}</div><div>{settings.address}</div></div>
        <div style={{ textAlign: 'right' }}><div style={{ fontSize: 16, fontWeight: 700 }}>PAYSLIP</div><div>{periodLabel(run)}</div></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, margin: '12px 0', padding: 8, background: '#f3f4f6' }}>
        <div><b>{d.employee.name}</b>{d.employee.position ? ` · ${d.employee.position}` : ''}</div>
        <div>Rate: {money(d.summary.rate)} / {d.summary.pay_type.replace('ly', '').replace('dai', 'day')}</div>
        <div>Days worked: {d.summary.days_present}{d.summary.absent_days ? ` (absent ${d.summary.absent_days})` : ''}</div>
        <div>Hours: {d.summary.regular_hours} regular · {d.summary.ot_hours} OT</div>
        <div>Late: {minutesToHM(d.summary.late_minutes)}</div>
        <div>{[d.employee.sss_no && `SSS ${d.employee.sss_no}`, d.employee.tin && `TIN ${d.employee.tin}`].filter(Boolean).join(' · ')}</div>
      </div>
      <div style={{ display: 'flex', gap: 24 }}>
        <Table title="Earnings" rows={d.earnings} total={d.gross} />
        <Table title="Deductions" rows={d.deductions} total={d.total_deductions} />
      </div>
      {item.adjustment_note && <div style={{ marginTop: 8 }}>Note: {item.adjustment_note}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, padding: 8, background: '#000', color: '#fff', fontSize: 15, fontWeight: 700 }}>
        <span>NET PAY</span><span>{money(d.net)}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 32 }}>
        <div style={{ borderTop: '1px solid #000', width: 200, textAlign: 'center', paddingTop: 2 }}>Prepared by</div>
        <div style={{ borderTop: '1px solid #000', width: 200, textAlign: 'center', paddingTop: 2 }}>Received by</div>
      </div>
    </div>
  );
}

export default function PayrollRun() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { settings } = useAuth();
  const [run, setRun] = useState(null);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [print, portal] = usePrint();
  useEffect(() => { api.get(`/payroll/runs/${id}`).then(setRun).catch((e) => toast(e.message, 'error')); }, [id, toast]);

  if (!run) return <Loading />;
  const draft = run.status === 'draft';

  async function act(fn, msg) {
    setBusy(true);
    try { const r = await fn(); if (r) setRun(r); if (msg) toast(msg); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  const printAll = () => print(<div>{run.items.map((i) => <div key={i.id} className="page-break"><Payslip item={i} run={run} settings={settings} /></div>)}</div>);

  function exportCsv() {
    const labels = [...new Set(run.items.flatMap((i) => i.data.deductions.map((d) => d.label.replace(/ \(.*\)/, ''))))];
    downloadCsv(`payroll_${run.period_start}_${run.period_end}.csv`, [
      ['Employee', 'Days', 'Regular hrs', 'OT hrs', 'Late min', 'Gross', ...labels, 'Total deductions', 'Net pay'],
      ...run.items.map((i) => {
        const ded = Object.fromEntries(i.data.deductions.map((d) => [d.label.replace(/ \(.*\)/, ''), d.amount]));
        const s = i.data.summary;
        return [i.data.employee.name, s.days_present, s.regular_hours, s.ot_hours, s.late_minutes, i.gross, ...labels.map((l) => ded[l] || 0), i.total_deductions, i.net];
      }),
    ]);
  }

  return (
    <div className="mx-auto max-w-6xl">
      <Link to="/admin/payroll" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft size={16} /> All payroll runs</Link>
      <PageHeader title={periodLabel(run)} subtitle={<>
        <span className="capitalize">{run.frequency}</span> · {draft ? <span className="font-semibold text-amber-700">Draft</span> : <span className="font-semibold text-brand-700">Finalized {date(run.finalized_at)}</span>}
      </>} actions={
        <>
          <button className="btn-secondary" onClick={exportCsv}><Download size={16} /> CSV</button>
          <button className="btn-secondary" onClick={printAll}><Printer size={16} /> Print payslips</button>
          {draft && <button className="btn-secondary" disabled={busy} onClick={() => act(() => api.post(`/payroll/runs/${id}/recalculate`), 'Recalculated from latest attendance')}><RefreshCw size={16} /> Recalculate</button>}
          {draft && <button className="btn-primary" disabled={busy} onClick={() => confirm('Finalize this payroll? It can no longer be edited.') && act(() => api.post(`/payroll/runs/${id}/finalize`), 'Payroll finalized')}><Lock size={16} /> Finalize</button>}
        </>
      } />

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <Stat label="Gross pay" value={money(run.totals.gross)} />
        <Stat label="Deductions" value={money(run.totals.deductions)} />
        <Stat label="Net pay" value={money(run.totals.net)} sub={`${run.items.length} employees`} />
        <Stat label="Employer contributions" value={money(run.totals.employer)} sub="SSS, PhilHealth, Pag-IBIG" />
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Employee</th><th className="text-right">Days</th><th className="text-right">Hours</th><th className="text-right">OT</th><th className="text-right">Late</th><th className="text-right">Gross</th><th className="text-right">Deductions</th><th className="text-right">Net pay</th></tr></thead>
            <tbody>
              {run.items.map((i) => {
                const s = i.data.summary;
                return (
                  <tr key={i.id} className="cursor-pointer" onClick={() => setOpen(i)}>
                    <td className="font-medium">{i.data.employee.name}{(i.other_earnings || i.other_deductions) ? <span className="badge ml-2 bg-slate-100 text-slate-600">adjusted</span> : null}</td>
                    <td className="text-right tabular-nums">{s.days_present}{s.absent_days ? <span className="text-xs text-red-600"> −{s.absent_days}</span> : ''}</td>
                    <td className="text-right tabular-nums">{s.regular_hours}</td>
                    <td className="text-right tabular-nums">{s.ot_hours || '—'}</td>
                    <td className={`text-right tabular-nums ${s.late_minutes ? 'text-red-600' : 'text-slate-400'}`}>{s.late_minutes ? `${s.late_minutes}m` : '—'}</td>
                    <td className="text-right tabular-nums">{money(i.gross)}</td>
                    <td className="text-right tabular-nums text-slate-500">{money(i.total_deductions)}</td>
                    <td className="text-right font-semibold tabular-nums">{money(i.net)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {draft && (
        <button className="btn-ghost mt-4 text-red-600" onClick={async () => {
          if (!confirm('Delete this draft payroll run?')) return;
          await api.del(`/payroll/runs/${id}`);
          navigate('/admin/payroll');
        }}><Trash2 size={16} /> Delete draft</button>
      )}

      {open && <ItemDialog item={run.items.find((x) => x.id === open.id)} run={run} settings={settings} draft={draft} onClose={() => setOpen(null)}
        onPrint={(i) => print(<Payslip item={i} run={run} settings={settings} />)}
        onUpdated={(r) => setRun(r)} />}
      {portal}
    </div>
  );
}

function ItemDialog({ item, run, settings, draft, onClose, onPrint, onUpdated }) {
  const toast = useToast();
  const [adj, setAdj] = useState({ other_earnings: item.other_earnings || '', other_deductions: item.other_deductions || '', adjustment_note: item.adjustment_note || '' });
  const [busy, setBusy] = useState(false);
  const d = item.data;

  async function apply() {
    setBusy(true);
    try { onUpdated(await api.put(`/payroll/items/${item.id}`, { ...adj, other_earnings: Number(adj.other_earnings || 0), other_deductions: Number(adj.other_deductions || 0) })); toast('Updated'); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  async function remove() {
    if (!confirm(`Remove ${d.employee.name} from this payroll run?`)) return;
    onUpdated(await api.del(`/payroll/items/${item.id}`));
    onClose();
  }

  return (
    <Modal title={d.employee.name} size="xl" onClose={onClose} footer={
      <>
        {draft && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Remove from run</button>}
        <button className="btn-secondary" onClick={() => onPrint(item)}><Printer size={16} /> Print payslip</button>
      </>
    }>
      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="overflow-x-auto rounded-lg bg-slate-50 p-3"><Payslip item={item} run={run} settings={settings} /></div>
        <div className="space-y-4">
          {draft ? (
            <div className="space-y-3 rounded-xl ring-1 ring-slate-200 p-4">
              <p className="font-semibold">Adjustments</p>
              <Field label="Other earnings" hint="Bonus, holiday pay, commission…"><input className="input" type="number" step="any" min="0" value={adj.other_earnings} onChange={(e) => setAdj({ ...adj, other_earnings: e.target.value })} /></Field>
              <Field label="Other deductions" hint="Cash advance, loans, shortages…"><input className="input" type="number" step="any" min="0" value={adj.other_deductions} onChange={(e) => setAdj({ ...adj, other_deductions: e.target.value })} /></Field>
              <Field label="Note"><input className="input" value={adj.adjustment_note} onChange={(e) => setAdj({ ...adj, adjustment_note: e.target.value })} /></Field>
              <button className="btn-primary w-full" disabled={busy} onClick={apply}>{busy ? <Spinner /> : 'Apply & recalculate'}</button>
            </div>
          ) : <p className="text-sm text-slate-500">This payroll is finalized and can no longer be changed.</p>}
          {d.employer.length > 0 && (
            <div className="rounded-xl bg-slate-50 p-4 text-sm">
              <p className="mb-2 font-semibold">Employer share (not deducted)</p>
              {d.employer.map((e) => <div key={e.label} className="flex justify-between py-0.5"><span className="text-slate-600">{e.label}</span><span className="tabular-nums">{money(e.amount)}</span></div>)}
            </div>
          )}
          <div className="text-sm">
            <p className="mb-2 font-semibold">Daily breakdown</p>
            <div className="max-h-60 overflow-y-auto">
              {d.days.length === 0 ? <p className="text-slate-500">No completed time records in this period.</p> : d.days.map((x, i) => (
                <div key={i} className="flex justify-between border-b border-slate-100 py-1 text-xs">
                  <span>{date(x.date + 'T00:00')}</span>
                  <span className="tabular-nums text-slate-600">{minutesToHM(x.regularMin)}{x.otMin ? ` +${minutesToHM(x.otMin)} OT` : ''}{x.lateMin ? <span className="text-red-600"> · {x.lateMin}m late</span> : ''}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
