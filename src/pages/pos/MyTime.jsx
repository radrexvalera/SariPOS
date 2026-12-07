import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { api } from '../../api';
import { useToast } from '../../context';
import { date, time, minutesToHM } from '../../lib/format';
import { PageHeader, Loading, Empty } from '../../components/ui';

export default function MyTime() {
  const [rows, setRows] = useState(null);
  const toast = useToast();
  useEffect(() => { api.get('/attendance/mine').then(setRows).catch((e) => toast(e.message, 'error')); }, [toast]);
  const total = (rows || []).reduce((s, r) => s + r.worked_minutes, 0);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="My time card" subtitle={rows ? `Last ${rows.length} records · ${minutesToHM(total)} worked` : ''}
        actions={<a href="/timeclock" className="btn-primary"><Clock size={16} /> Clock in / out</a>} />
      <div className="card overflow-hidden">
        {!rows ? <Loading /> : rows.length === 0 ? <Empty icon={Clock} title="No time records yet" /> : (
          <table className="table">
            <thead><tr><th>Date</th><th>In</th><th>Out</th><th>Worked</th><th>Late</th><th>Overtime</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{date(r.clock_in)}</td>
                  <td>{time(r.clock_in)}</td>
                  <td>{r.clock_out ? time(r.clock_out) : <span className="badge bg-brand-100 text-brand-800">On duty</span>}</td>
                  <td>{r.clock_out ? minutesToHM(r.worked_minutes) : '—'}</td>
                  <td className={r.late_minutes ? 'text-red-600' : 'text-slate-400'}>{r.late_minutes ? `${r.late_minutes}m` : '—'}</td>
                  <td>{r.ot_minutes ? minutesToHM(r.ot_minutes) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
