import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Download, AlertTriangle } from 'lucide-react';
import { api, qs } from '../../api';
import { useToast } from '../../context';
import { money, num, dayKey, rangeToIso, downloadCsv } from '../../lib/format';
import { PageHeader, DateRange, Loading, Stat } from '../../components/ui';

const BAR = '#059669';
const INK = '#64748b';

function ChartTooltip({ active, payload, label, fmtLabel }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200">
      <p className="font-semibold text-slate-900">{fmtLabel ? fmtLabel(label) : label}</p>
      <p className="mt-0.5 text-slate-600">Net sales <span className="font-semibold text-slate-900">{money(p.net)}</span></p>
      <p className="text-slate-600">Receipts <span className="font-semibold text-slate-900">{p.receipts}</span></p>
    </div>
  );
}

function SalesChart({ data, xKey, fmtX }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} stroke="#e2e8f0" />
        <XAxis dataKey={xKey} tickFormatter={fmtX} tick={{ fontSize: 11, fill: INK }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} interval="preserveStartEnd" minTickGap={12} />
        <YAxis tickFormatter={(v) => num(v, 0)} tick={{ fontSize: 11, fill: INK }} axisLine={false} tickLine={false} width={56} />
        <Tooltip content={<ChartTooltip fmtLabel={fmtX} />} cursor={{ fill: '#f1f5f9' }} />
        <Bar dataKey="net" fill={BAR} radius={[4, 4, 0, 0]} maxBarSize={36} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Ranked list with an in-row magnitude bar (single hue). */
function RankList({ rows, value, label, sub }) {
  const max = Math.max(1, ...rows.map(value));
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={i}>
          <div className="flex justify-between gap-3 text-sm">
            <span className="truncate text-slate-700">{label(r)}</span>
            <span className="whitespace-nowrap tabular-nums font-medium text-slate-900">{money(value(r))}{sub && <span className="ml-1 text-xs font-normal text-slate-500">{sub(r)}</span>}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-slate-100">
            <div className="h-1.5 rounded-full" style={{ width: `${Math.max(0, (value(r) / max) * 100)}%`, background: BAR }} />
          </div>
        </li>
      ))}
      {rows.length === 0 && <li className="text-sm text-slate-400">No sales</li>}
    </ul>
  );
}

export default function Dashboard() {
  const toast = useToast();
  const [range, setRange] = useState({ from: dayKey(), to: dayKey() });
  const [data, setData] = useState(null);

  useEffect(() => {
    setData(null);
    api.get('/reports/summary' + qs({ ...rangeToIso(range.from, range.to), tz: new Date().getTimezoneOffset() }))
      .then(setData).catch((e) => toast(e.message, 'error'));
  }, [range, toast]);

  const singleDay = range.from === range.to;
  // Fill in days with no sales so gaps show as zero bars.
  const days = [];
  if (data && !singleDay) {
    const byDate = Object.fromEntries(data.by_day.map((d) => [d.date, d]));
    for (let d = new Date(range.from + 'T00:00'); dayKey(d) <= range.to; d.setDate(d.getDate() + 1)) {
      days.push(byDate[dayKey(d)] || { date: dayKey(d), net: 0, receipts: 0 });
    }
  }
  const hours = data ? data.by_hour.filter((h, i, a) => h.net !== 0 || (i >= 6 && i <= 22) || a.slice(0, i).some((x) => x.net) && a.slice(i).some((x) => x.net)) : [];
  const t = data?.totals;

  function exportItems() {
    downloadCsv(`item_sales_${range.from}_${range.to}.csv`, [['Item', 'Qty sold', 'Net sales', 'Cost', 'Profit'],
      ...data.by_item.map((i) => [i.name, i.qty, i.net, i.cost, (i.net - i.cost).toFixed(2)])]);
  }

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Sales dashboard" actions={data && <button className="btn-secondary" onClick={exportItems}><Download size={16} /> Item sales CSV</button>} />
      <div className="mb-5"><DateRange value={range} onChange={setRange} /></div>
      {!data ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Net sales" value={money(t.collected)} sub={`${money(t.gross)} gross`} />
            <Stat label="Receipts" value={t.receipts} sub={`avg ${money(t.avg_ticket)}`} />
            <Stat label="Discounts" value={money(t.discounts)} />
            <Stat label="Refunds" value={money(t.refunds)} sub={`${t.refund_count} refunds`} tone={t.refunds > 0 ? 'bad' : undefined} />
            <Stat label="Gross profit" value={money(t.profit)} sub={`after ${money(t.taxes)} tax & ${money(t.cost)} cost`} />
          </div>

          <div className="card mt-4 p-5">
            <h2 className="mb-3 font-semibold">{singleDay ? 'Net sales by hour' : 'Net sales by day'}</h2>
            {singleDay
              ? <SalesChart data={hours} xKey="hour" fmtX={(h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`} />
              : <SalesChart data={days} xKey="date" fmtX={(d) => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} />}
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <div className="card p-5 lg:col-span-2">
              <h2 className="mb-3 font-semibold">Top items</h2>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead><tr><th>Item</th><th className="text-right">Sold</th><th className="text-right">Net sales</th><th className="text-right">Profit</th></tr></thead>
                  <tbody>
                    {data.by_item.slice(0, 12).map((i) => (
                      <tr key={i.name}>
                        <td>{i.name}</td>
                        <td className="text-right tabular-nums">{num(i.qty)}</td>
                        <td className="text-right tabular-nums">{money(i.net)}</td>
                        <td className="text-right tabular-nums text-slate-500">{money(i.net - i.cost)}</td>
                      </tr>
                    ))}
                    {data.by_item.length === 0 && <tr><td colSpan={4} className="text-center text-slate-400">No sales</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="space-y-4">
              <div className="card p-5">
                <h2 className="mb-3 font-semibold">By category</h2>
                <RankList rows={data.by_category} value={(r) => r.net} label={(r) => r.name} />
              </div>
              <div className="card p-5">
                <h2 className="mb-3 font-semibold">By payment method</h2>
                <RankList rows={data.by_payment} value={(r) => r.amount} label={(r) => r.name} sub={(r) => `· ${r.count}`} />
              </div>
              <div className="card p-5">
                <h2 className="mb-3 font-semibold">By employee</h2>
                <RankList rows={data.by_employee} value={(r) => r.net} label={(r) => r.name} sub={(r) => `· ${r.receipts}`} />
              </div>
              {data.low_stock.length > 0 && (
                <div className="card p-5">
                  <h2 className="mb-3 flex items-center gap-2 font-semibold"><AlertTriangle size={16} className="text-amber-600" /> Low stock</h2>
                  <ul className="space-y-1 text-sm">
                    {data.low_stock.map((i) => <li key={i.id} className="flex justify-between"><span>{i.name}</span><span className="font-semibold tabular-nums text-red-600">{num(i.stock)} left</span></li>)}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
