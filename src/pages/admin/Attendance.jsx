import { useEffect, useMemo, useState } from 'react';
import { Plus, CalendarClock, Download, Trash2, ScanFace, KeyRound, PenLine, CloudOff } from 'lucide-react';
import { api, qs } from '../../api';
import { useToast } from '../../context';
import { date, time, minutesToHM, dayKey, rangeToIso, toLocalInput, downloadCsv } from '../../lib/format';
import { PageHeader, DateRange, Loading, Empty, Modal, Field } from '../../components/ui';

const METHOD = { face: [ScanFace, 'Face'], pin: [KeyRound, 'PIN'], manual: [PenLine, 'Manual'] };

export default function Attendance() {
  const toast = useToast();
  const [range, setRange] = useState(() => { const f = new Date(); f.setDate(f.getDate() - 6); return { from: dayKey(f), to: dayKey() }; });
  const [empId, setEmpId] = useState('');
  const [emps, setEmps] = useState([]);
  const [rows, setRows] = useState(null);
  const [editing, setEditing] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [reviews, setReviews] = useState([]); // offline punches the server could not place

  const load = () => {
    setRows(null);
    api.get('/attendance/reviews').then(setReviews).catch(() => {});
    api.get('/attendance' + qs({ ...rangeToIso(range.from, range.to), employee_id: empId })).then(setRows).catch((e) => toast(e.message, 'error'));
  };
  useEffect(() => { api.get('/employees').then(setEmps); }, []);
  useEffect(load, [range, empId]); // eslint-disable-line react-hooks/exhaustive-deps

  const summary = useMemo(() => {
    const m = new Map();
    for (const r of rows || []) {
      const s = m.get(r.employee_id) || { name: r.employee_name, days: new Set(), worked: 0, late: 0, lateCount: 0, ot: 0, open: 0 };
      s.days.add(new Date(r.clock_in).toDateString());
      s.worked += r.worked_minutes; s.late += r.late_minutes; s.ot += r.ot_minutes;
      if (r.late_minutes) s.lateCount++;
      if (!r.clock_out) s.open++;
      m.set(r.employee_id, s);
    }
    return [...m.values()];
  }, [rows]);

  async function save() {
    try {
      const body = { ...editing, clock_in: new Date(editing.clock_in).toISOString(), clock_out: editing.clock_out ? new Date(editing.clock_out).toISOString() : null };
      if (editing.id) await api.put(`/attendance/${editing.id}`, body); else await api.post('/attendance', body);
      if (editing.review_id) await api.post(`/attendance/reviews/${editing.review_id}/dismiss`).catch(() => {});
      setEditing(null); load(); toast('Saved');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!confirm('Delete this time record?')) return;
    await api.del(`/attendance/${editing.id}`);
    setEditing(null); load();
  }
  async function dismiss(r) {
    if (!confirm('Dismiss this punch? It will not be added to attendance.')) return;
    try { await api.post(`/attendance/reviews/${r.id}/dismiss`); setReviews((list) => list.filter((x) => x.id !== r.id)); } catch (e) { toast(e.message, 'error'); }
  }
  const addFromReview = (r) => setEditing({
    employee_id: r.employee_id || emps[0]?.id, clock_in: toLocalInput(r.punched_at), clock_out: '', notes: 'Offline punch', review_id: r.id,
  });

  function exportCsv() {
    downloadCsv(`attendance_${range.from}_${range.to}.csv`, [
      ['Employee', 'Date', 'Clock in', 'Clock out', 'Worked (h)', 'Regular (h)', 'Overtime (h)', 'Late (min)', 'In method', 'Out method', 'Notes'],
      ...(rows || []).map((r) => [r.employee_name, dayKey(new Date(r.clock_in)), time(r.clock_in), r.clock_out ? time(r.clock_out) : '',
        (r.worked_minutes / 60).toFixed(2), (r.regular_minutes / 60).toFixed(2), (r.ot_minutes / 60).toFixed(2), r.late_minutes, r.in_method, r.out_method || '', r.notes || '']),
    ]);
  }

  const Method = ({ m }) => { const [Icon, label] = METHOD[m] || [PenLine, m]; return m ? <Icon size={14} className="inline text-slate-400" aria-label={label} /> : null; };
  const Thumb = ({ src }) => (src ? <button onClick={(e) => { e.stopPropagation(); setPhoto(src); }}><img src={src} alt="" className="h-8 w-8 rounded-md object-cover ring-1 ring-slate-200" /></button> : null);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Attendance" subtitle="Clock-ins from the time clock, with photos" actions={
        <>
          <button className="btn-secondary" onClick={exportCsv} disabled={!rows?.length}><Download size={16} /> Export</button>
          <button className="btn-primary" onClick={() => setEditing({ employee_id: emps[0]?.id, clock_in: '', clock_out: '', notes: '' })}><Plus size={16} /> Add record</button>
        </>
      } />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <DateRange value={range} onChange={setRange} />
        <select className="input w-auto" value={empId} onChange={(e) => setEmpId(e.target.value)}>
          <option value="">All employees</option>
          {emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </div>

      {reviews.length > 0 && (
        <div className="card mb-4 border-amber-200 bg-amber-50 p-4">
          <h2 className="flex items-center gap-2 font-semibold text-amber-900"><CloudOff size={18} /> Offline punches to check ({reviews.length})</h2>
          <p className="mt-1 text-sm text-amber-800">A device without signal saved these, and they could not be recorded on their own. Add the right time record (or fix an existing one), then dismiss.</p>
          <ul className="mt-3 divide-y divide-amber-200/70">
            {reviews.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
                {r.photo ? <Thumb src={r.photo} /> : <div className="h-8 w-8 rounded-md bg-amber-100" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">{r.employee_name || 'Unknown person'} · {date(r.punched_at)}, {time(r.punched_at)} <Method m={r.method} /></p>
                  <p className="text-xs text-slate-600">{r.reason}</p>
                </div>
                <div className="flex gap-2">
                  <button className="btn-secondary btn-sm" onClick={() => addFromReview(r)}>Add record</button>
                  <button className="btn-ghost btn-sm" onClick={() => dismiss(r)}>Dismiss</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {summary.length > 0 && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {summary.map((s) => (
            <div key={s.name} className="card p-4">
              <p className="font-semibold">{s.name}</p>
              <div className="mt-2 grid grid-cols-4 gap-2 text-center text-xs text-slate-500">
                <div><p className="text-base font-bold text-slate-900">{s.days.size}</p>days</div>
                <div><p className="text-base font-bold text-slate-900">{(s.worked / 60).toFixed(1)}</p>hours</div>
                <div><p className={`text-base font-bold ${s.lateCount ? 'text-red-600' : 'text-slate-900'}`}>{s.lateCount}</p>late ({s.late}m)</div>
                <div><p className="text-base font-bold text-slate-900">{(s.ot / 60).toFixed(1)}</p>OT hrs</div>
              </div>
              {s.open > 0 && <p className="mt-2 text-xs text-amber-700">{s.open} open record{s.open > 1 ? 's' : ''} (not clocked out)</p>}
            </div>
          ))}
        </div>
      )}

      <div className="card overflow-hidden">
        {!rows ? <Loading /> : rows.length === 0 ? <Empty icon={CalendarClock} title="No time records in this period" /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Employee</th><th>Date</th><th>Clock in</th><th>Clock out</th><th>Worked</th><th>Late</th><th>OT</th><th>Notes</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="cursor-pointer" onClick={() => setEditing({ ...r, clock_in: toLocalInput(r.clock_in), clock_out: toLocalInput(r.clock_out) })}>
                    <td className="font-medium">{r.employee_name}</td>
                    <td className="whitespace-nowrap">{date(r.clock_in)}</td>
                    <td><div className="flex items-center gap-2"><Thumb src={r.in_photo} /><span className="whitespace-nowrap">{time(r.clock_in)} <Method m={r.in_method} /></span></div></td>
                    <td>{r.clock_out ? <div className="flex items-center gap-2"><Thumb src={r.out_photo} /><span className="whitespace-nowrap">{time(r.clock_out)} <Method m={r.out_method} /></span></div> : <span className="badge bg-amber-100 text-amber-800">Open</span>}</td>
                    <td className="tabular-nums">{r.clock_out ? minutesToHM(r.worked_minutes) : '—'}</td>
                    <td className={r.late_minutes ? 'font-semibold text-red-600' : 'text-slate-400'}>{r.late_minutes ? `${r.late_minutes}m` : '—'}</td>
                    <td className="tabular-nums">{r.ot_minutes ? minutesToHM(r.ot_minutes) : '—'}</td>
                    <td className="max-w-48 truncate text-xs text-slate-500">{r.notes}{r.edited_by_name && <span className="block">Edited by {r.edited_by_name}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <Modal title={editing.id ? `Edit · ${editing.employee_name}` : editing.review_id ? 'Add record from offline punch' : 'Add time record'} size="sm" onClose={() => setEditing(null)} footer={
          <>
            {editing.id && <button className="btn-ghost mr-auto text-red-600" onClick={remove}><Trash2 size={16} /> Delete</button>}
            <button className="btn-primary" disabled={!editing.clock_in} onClick={save}>Save</button>
          </>
        }>
          <div className="space-y-3">
            {!editing.id && (
              <Field label="Employee">
                <select className="input" value={editing.employee_id} onChange={(e) => setEditing({ ...editing, employee_id: e.target.value })}>
                  {emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Clock in"><input className="input" type="datetime-local" value={editing.clock_in} onChange={(e) => setEditing({ ...editing, clock_in: e.target.value })} /></Field>
            <Field label="Clock out"><input className="input" type="datetime-local" value={editing.clock_out || ''} onChange={(e) => setEditing({ ...editing, clock_out: e.target.value })} /></Field>
            <Field label="Notes / reason for change"><input className="input" value={editing.notes || ''} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} /></Field>
            {editing.id && (editing.in_photo || editing.out_photo) && (
              <div className="flex gap-2">
                {editing.in_photo && <img src={editing.in_photo} alt="Clock-in" className="h-24 rounded-lg" />}
                {editing.out_photo && <img src={editing.out_photo} alt="Clock-out" className="h-24 rounded-lg" />}
              </div>
            )}
          </div>
        </Modal>
      )}
      {photo && <Modal onClose={() => setPhoto(null)} size="md" title="Time clock photo"><img src={photo} alt="" className="w-full rounded-lg" /></Modal>}
    </div>
  );
}
