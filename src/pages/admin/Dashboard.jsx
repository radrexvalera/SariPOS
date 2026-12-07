import { useEffect, useMemo, useState } from 'react';
import { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Download, AlertTriangle, ArrowUpRight, ArrowDownRight, Minus, Clock, Trophy, CalendarDays } from 'lucide-react';
import { api, qs } from '../../api';
import { useAuth, useToast } from '../../context';
import { money, num, dayKey, parseDay, rangeToIso, downloadCsv } from '../../lib/format';
import { PageHeader, DateRange, Loading } from '../../components/ui';
import { showTax, taxRate } from '../../../shared/settings.js';

// One hue for this period, a neutral gray for the period before (dataviz: one
// axis, entity colors fixed, text in text inks).
const BAR = '#059669';
const PREV = '#94a3b8';
const INK = '#64748b';

const fetchSummary = (from, to) => api.get('/reports/summary' + qs({ ...rangeToIso(from, to), tz: new Date().getTimezoneOffset() }));

/** The same number of days just before the chosen range. */
function previousRange({ from, to }) {
  const f = parseDay(from); const t = parseDay(to);
  const days = Math.round((t - f) / 86400000) + 1;
  const pTo = new Date(f); pTo.setDate(pTo.getDate() - 1);
  const pFrom = new Date(pTo); pFrom.setDate(pFrom.getDate() - (days - 1));
  return { from: dayKey(pFrom), to: dayKey(pTo), days };
}

const hourLabel = (h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
const dayLabel = (d) => parseDay(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const pct = (part, whole) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');

/** Change against the previous period: arrow + words, never color alone. */
function Delta({ cur, prev, upIsGood = true, label }) {
  if (prev == null) return null;
  if (!prev && !cur) return null;
  if (!prev) return <span className="text-xs text-slate-500">new vs {label}</span>;
  const change = (cur - prev) / Math.abs(prev);
  if (Math.abs(change) < 0.005) return <span className="inline-flex items-center gap-0.5 text-xs text-slate-500"><Minus size={12} /> same as {label}</span>;
  const up = change > 0;
  const good = up === upIsGood;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${good ? 'text-emerald-700' : 'text-red-700'}`}>
      <Icon size={13} /> {Math.abs(change * 100).toFixed(Math.abs(change) < 0.1 ? 1 : 0)}% {up ? 'up' : 'down'} vs {label}
    </span>
  );
}

function Kpi({ label, value, sub, delta, big }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 font-bold tabular-nums text-slate-900 ${big ? 'text-3xl' : 'text-2xl'}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
      {delta && <div className="mt-1.5">{delta}</div>}
    </div>
  );
}

function ChartTooltip({ active, payload, fmtLabel, metric, prevLabel }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const fmt = metric === 'net' ? money : (v) => num(v, 0);
  return (
    <div className="rounded-lg bg-white px-3 py-2 text-xs shadow-lg ring-1 ring-slate-200">
      <p className="font-semibold text-slate-900">{fmtLabel(p.key)}</p>
      <p className="mt-0.5 flex items-center gap-1.5 text-slate-600"><span className="h-2 w-2 rounded-sm" style={{ background: BAR }} />
        {metric === 'net' ? 'Sales' : 'Receipts'} <span className="font-semibold text-slate-900">{fmt(p[metric])}</span></p>
      {p.prev != null && (
        <p className="flex items-center gap-1.5 text-slate-600"><span className="h-0.5 w-2" style={{ background: PREV }} />
          {prevLabel} <span className="font-semibold text-slate-900">{fmt(p.prev)}</span></p>
      )}
    </div>
  );
}

function SalesChart({ data, fmtX, metric, prevLabel }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} stroke="#e2e8f0" />
        <XAxis dataKey="key" tickFormatter={fmtX} tick={{ fontSize: 11, fill: INK }} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} interval="preserveStartEnd" minTickGap={12} />
        <YAxis tickFormatter={(v) => num(v, 0)} tick={{ fontSize: 11, fill: INK }} axisLine={false} tickLine={false} width={56} allowDecimals={metric === 'net'} />
        <Tooltip content={<ChartTooltip fmtLabel={fmtX} metric={metric} prevLabel={prevLabel} />} cursor={{ fill: '#f1f5f9' }} />
        <Bar dataKey={metric} fill={BAR} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
        <Line dataKey="prev" type="monotone" stroke={PREV} strokeWidth={2} strokeDasharray="4 3" dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** Ranked list with an in-row magnitude bar (single hue) and the share of the total. */
function RankList({ rows, value, label, sub, total }) {
  const max = Math.max(1, ...rows.map(value));
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={i}>
          <div className="flex justify-between gap-3 text-sm">
            <span className="truncate text-slate-700">{label(r)}</span>
            <span className="whitespace-nowrap font-medium tabular-nums text-slate-900">
              {money(value(r))}
              <span className="ml-1 text-xs font-normal text-slate-500">{total ? pct(value(r), total) : ''}{sub ? ` · ${sub(r)}` : ''}</span>
            </span>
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

function Card({ title, children, className = '', action }) {
  return (
    <div className={`card p-5 ${className}`}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </div>
  );
}

function Segmented({ value, onChange, options }) {
  return (
    <div className="flex rounded-lg bg-slate-100 p-0.5" role="group">
      {options.map(([v, l]) => (
        <button key={v} onClick={() => onChange(v)} aria-pressed={value === v}
          className={`rounded-md px-2.5 py-1 text-xs font-semibold ${value === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>{l}</button>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const toast = useToast();
  const { settings } = useAuth();
  const [range, setRange] = useState({ from: dayKey(), to: dayKey() });
  const [data, setData] = useState(null);
  const [prev, setPrev] = useState(null);
  const [metric, setMetric] = useState('net');
  const [itemSort, setItemSort] = useState('net');

  const before = useMemo(() => previousRange(range), [range]);
  const singleDay = range.from === range.to;
  const prevLabel = singleDay ? (range.from === dayKey() ? 'yesterday' : 'the day before') : `previous ${before.days} days`;

  useEffect(() => {
    let live = true;
    setData(null); setPrev(null);
    fetchSummary(range.from, range.to).then((d) => live && setData(d)).catch((e) => toast(e.message, 'error'));
    fetchSummary(before.from, before.to).then((d) => live && setPrev(d)).catch(() => live && setPrev(false));
    return () => { live = false; };
  }, [range, before, toast]);

  const series = useMemo(() => {
    if (!data) return [];
    if (singleDay) {
      const p = prev ? prev.by_hour : [];
      const rows = data.by_hour.map((h, i) => ({ key: h.hour, net: h.net, receipts: h.receipts, prev: prev ? (p[i]?.[metric] ?? 0) : null }));
      // Business hours, plus any hour that had sales.
      const busy = rows.filter((r) => r.net || r.prev).map((r) => r.key);
      const lo = Math.min(6, ...busy); const hi = Math.max(22, ...busy);
      return rows.filter((r) => r.key >= lo && r.key <= hi);
    }
    const byDate = Object.fromEntries(data.by_day.map((d) => [d.date, d]));
    const prevByDate = prev ? Object.fromEntries(prev.by_day.map((d) => [d.date, d])) : {};
    const rows = [];
    const pd = parseDay(before.from);
    for (let d = parseDay(range.from); dayKey(d) <= range.to; d.setDate(d.getDate() + 1)) {
      const k = dayKey(d);
      rows.push({ key: k, net: byDate[k]?.net || 0, receipts: byDate[k]?.receipts || 0, prev: prev ? (prevByDate[dayKey(pd)]?.[metric] || 0) : null });
      pd.setDate(pd.getDate() + 1);
    }
    return rows;
  }, [data, prev, singleDay, range, before, metric]);

  const t = data?.totals;
  const pt = prev ? prev.totals : null;
  const vat = settings && t && showTax(settings, t.taxes);
  const netOfTax = t ? t.collected - t.taxes : 0;
  const margin = t && netOfTax > 0 ? Math.round((t.profit / netOfTax) * 100) : null;
  const peak = series.length ? series.reduce((a, b) => (b.net > a.net ? b : a)) : null;
  const items = data ? [...data.by_item].sort((a, b) => (itemSort === 'qty' ? b.qty - a.qty : b.net - a.net)) : [];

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
          {/* Headline numbers, each compared with the period before. */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi big label="Sales" value={money(t.collected)}
              sub={vat ? `${money(netOfTax)} before ${settings.tax_name || 'VAT'}` : `${money(t.gross)} before discounts`}
              delta={pt && <Delta cur={t.collected} prev={pt.collected} label={prevLabel} />} />
            <Kpi big label="Receipts" value={num(t.receipts, 0)} sub={`${num(data.by_item.reduce((n, i) => n + Number(i.qty), 0))} items sold`}
              delta={pt && <Delta cur={t.receipts} prev={pt.receipts} label={prevLabel} />} />
            <Kpi big label="Gross profit" value={money(t.profit)} sub={t.collected > 0 && !t.cost ? 'Item costs not set: add them under Items' : margin != null ? `${margin}% margin · ${money(t.cost)} cost` : `${money(t.cost)} cost`}
              delta={pt && <Delta cur={t.profit} prev={pt.profit} label={prevLabel} />} />
            <Kpi big label="Average sale" value={money(t.avg_ticket)} sub={t.receipts ? `${num(t.receipts, 0)} receipts` : 'No sales yet'}
              delta={pt && <Delta cur={t.avg_ticket} prev={pt.avg_ticket} label={prevLabel} />} />
          </div>
          <div className={`mt-3 grid grid-cols-2 gap-3 ${vat ? 'lg:grid-cols-3' : ''}`}>
            <Kpi label="Discounts" value={money(t.discounts)} sub={t.gross ? `${pct(t.discounts, t.gross)} of gross sales` : null}
              delta={pt && <Delta cur={t.discounts} prev={pt.discounts} upIsGood={false} label={prevLabel} />} />
            <Kpi label="Refunds" value={money(t.refunds)} sub={`${t.refund_count} refund${t.refund_count === 1 ? '' : 's'}`}
              delta={pt && <Delta cur={t.refunds} prev={pt.refunds} upIsGood={false} label={prevLabel} />} />
            {vat && (
              <Kpi label={settings.tax_name || 'VAT'} value={money(t.taxes)}
                sub={taxRate(settings) > 0 ? `${settings.tax_rate}% ${settings.tax_inclusive ? 'included in prices' : 'added at checkout'}` : `Turned off · from earlier sales`} />
            )}
          </div>

          {/* Highlights */}
          {t.receipts > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              {peak?.net > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 ring-1 ring-slate-200">
                  {singleDay ? <Clock size={14} className="text-slate-500" /> : <CalendarDays size={14} className="text-slate-500" />}
                  {singleDay ? 'Busiest hour' : 'Best day'}: <b>{singleDay ? hourLabel(peak.key) : dayLabel(peak.key)}</b> · {money(peak.net)}
                </span>
              )}
              {data.by_item[0] && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 ring-1 ring-slate-200">
                  <Trophy size={14} className="text-slate-500" /> Best seller: <b className="max-w-48 truncate">{[...data.by_item].sort((a, b) => b.qty - a.qty)[0].name}</b>
                </span>
              )}
            </div>
          )}

          <Card className="mt-4" title={singleDay ? 'By hour' : 'By day'} action={<Segmented value={metric} onChange={setMetric} options={[['net', 'Sales'], ['receipts', 'Receipts']]} />}>
            <SalesChart data={series} metric={metric} prevLabel={prevLabel} fmtX={singleDay ? hourLabel : dayLabel} />
            <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BAR }} /> {singleDay ? dayLabel(range.from) : 'This period'}</span>
              {prev && <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 border-t-2 border-dashed" style={{ borderColor: PREV }} /> {prevLabel[0].toUpperCase() + prevLabel.slice(1)}</span>}
            </div>
          </Card>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2" title="Items" action={<Segmented value={itemSort} onChange={setItemSort} options={[['net', 'By sales'], ['qty', 'By quantity']]} />}>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead><tr><th>Item</th><th className="text-right">Sold</th><th className="text-right">Sales</th><th className="hidden text-right sm:table-cell">Share</th><th className="text-right">Profit</th></tr></thead>
                  <tbody>
                    {items.slice(0, 15).map((i) => (
                      <tr key={i.name}>
                        <td>{i.name}</td>
                        <td className="text-right tabular-nums">{num(i.qty)}</td>
                        <td className="text-right tabular-nums">{money(i.net)}</td>
                        <td className="hidden text-right tabular-nums text-slate-500 sm:table-cell">{pct(i.net, t.gross)}</td>
                        <td className="text-right tabular-nums text-slate-500">{money(i.net - i.cost)}</td>
                      </tr>
                    ))}
                    {items.length === 0 && <tr><td colSpan={5} className="text-center text-slate-400">No sales</td></tr>}
                  </tbody>
                </table>
              </div>
              {items.length > 15 && <p className="mt-2 text-xs text-slate-500">Top 15 of {items.length}. Download the CSV for all items.</p>}
            </Card>
            <div className="space-y-4">
              <Card title="By category"><RankList rows={data.by_category} value={(r) => r.net} label={(r) => r.name} total={t.gross} /></Card>
              <Card title="By payment method"><RankList rows={data.by_payment} value={(r) => r.amount} label={(r) => r.name} sub={(r) => `${r.count}`} total={t.collected} /></Card>
            </div>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {data.by_order_type?.some((r) => r.name !== 'Not set') && (
              <Card title="By order type"><RankList rows={data.by_order_type} value={(r) => r.net} label={(r) => r.name} sub={(r) => `${r.receipts}`} total={t.collected} /></Card>
            )}
            <Card title="By employee"><RankList rows={data.by_employee} value={(r) => r.net} label={(r) => r.name} sub={(r) => `${r.receipts}`} total={t.collected} /></Card>
            {vat && (
              <Card title={`${settings.tax_name || 'VAT'} summary`}>
                <VatRow l={(settings.tax_name || 'VAT') === 'VAT' ? 'VATable sales' : 'Taxable sales'} r={money(t.taxed_sales ?? netOfTax)} />
                <VatRow l={settings.tax_name || 'VAT'} r={money(t.taxes)} />
                {t.taxed_sales != null && Math.abs(t.collected - t.taxed_sales - t.taxes) > 0.005 && (
                  <VatRow l={`Sales without ${settings.tax_name || 'VAT'}`} r={money(t.collected - t.taxed_sales - t.taxes)} />
                )}
                <div className="mt-1 flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold"><span>Total sales</span><span className="tabular-nums">{money(t.collected)}</span></div>
              </Card>
            )}
            {data.low_stock.length > 0 && (
              <Card title={<span className="flex items-center gap-2"><AlertTriangle size={16} className="text-amber-600" /> Low stock</span>}>
                <ul className="space-y-1 text-sm">
                  {data.low_stock.map((i) => <li key={i.id} className="flex justify-between"><span>{i.name}</span><span className="font-semibold tabular-nums text-red-600">{num(i.stock)} left</span></li>)}
                </ul>
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const VatRow = ({ l, r }) => <div className="flex justify-between py-1 text-sm"><span className="text-slate-600">{l}</span><span className="tabular-nums">{r}</span></div>;
