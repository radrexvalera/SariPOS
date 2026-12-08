import { useEffect, useState } from 'react';
import { History, Printer } from 'lucide-react';
import { api } from '../../api';
import { useToast } from '../../context';
import { money, dateTime } from '../../lib/format';
import { PageHeader, Loading, Empty } from '../../components/ui';
import { usePrinter } from '../../lib/printer';

export default function Shifts() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const { printShift, portal } = usePrinter();
  useEffect(() => { api.get('/shifts').then(setList).catch((e) => toast(e.message, 'error')); }, [toast]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Shift history" subtitle="Cash drawer reconciliation per shift" />
      <div className="card overflow-hidden">
        {!list ? <Loading /> : list.length === 0 ? <Empty icon={History} title="No shifts yet" /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Register</th><th>Opened</th><th>Closed</th><th className="text-right">Net sales</th><th className="text-right">Expected cash</th><th className="text-right">Actual</th><th className="text-right">Difference</th><th /></tr></thead>
              <tbody>
                {list.map((s) => {
                  const diff = s.closed_at ? s.actual_cash - s.expected_cash : null;
                  return (
                    <tr key={s.id}>
                      <td className="font-medium">{s.device_name || 'Store'}</td>
                      <td className="whitespace-nowrap">{dateTime(s.opened_at)}<br /><span className="text-xs text-slate-500">{s.opened_by_name}</span></td>
                      <td className="whitespace-nowrap">{s.closed_at ? <>{dateTime(s.closed_at)}<br /><span className="text-xs text-slate-500">{s.closed_by_name}</span></> : <span className="badge bg-brand-100 text-brand-800">Open</span>}</td>
                      <td className="text-right tabular-nums">{money(s.totals.net)}</td>
                      <td className="text-right tabular-nums">{money(s.closed_at ? s.expected_cash : s.expected)}</td>
                      <td className="text-right tabular-nums">{s.closed_at ? money(s.actual_cash) : '—'}</td>
                      <td className={`text-right font-semibold tabular-nums ${diff == null ? '' : Math.abs(diff) < 0.01 ? 'text-brand-700' : 'text-red-600'}`}>{diff == null ? '—' : money(diff)}</td>
                      <td><button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" title="Print report" aria-label="Print report" onClick={() => printShift({ ...s, expected: s.closed_at ? s.expected_cash : s.expected }).catch(() => {})}><Printer size={16} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {portal}
    </div>
  );
}
