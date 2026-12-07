import { useEffect, useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Lock, Printer, Wallet } from 'lucide-react';
import { api } from '../../api';
import { useAuth, useToast } from '../../context';
import { money, dateTime, time } from '../../lib/format';
import { PageHeader, Loading, Modal, Field, Spinner } from '../../components/ui';
import { usePrinter } from '../../lib/printer';
import { ShiftReport } from '../../components/ShiftReport';
export { ShiftReport };

export default function Shift() {
  const { settings } = useAuth();
  const toast = useToast();
  const [shift, setShift] = useState(undefined);
  const [dialog, setDialog] = useState(null);
  const { printShift, portal } = usePrinter();
  useEffect(() => { api.get('/shifts/current').then(setShift).catch((e) => toast(e.message, 'error')); }, [toast]);

  if (shift === undefined) return <Loading />;
  if (!shift) {
    return (
      <div className="mx-auto max-w-md">
        <PageHeader title="Shift" />
        <OpenShift onOpened={setShift} />
        {portal}
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Shift" subtitle={`Opened ${dateTime(shift.opened_at)}${shift.opened_by_name ? ` by ${shift.opened_by_name}` : ''}`} actions={
        <>
          <button className="btn-secondary" onClick={() => setDialog('in')}><ArrowDownCircle size={16} /> Pay in</button>
          <button className="btn-secondary" onClick={() => setDialog('out')}><ArrowUpCircle size={16} /> Pay out</button>
          <button className="btn-secondary" onClick={() => printShift(shift).catch(() => {})}><Printer size={16} /> Print</button>
          <button className="btn-danger" onClick={() => setDialog('close')}><Lock size={16} /> Close shift</button>
        </>
      } />

      <div className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="mb-3 font-semibold">Cash drawer</h2>
          <Row l="Starting cash" r={money(shift.opening_cash)} />
          <Row l="Cash sales" r={money(shift.cash_sales)} />
          <Row l="Cash refunds" r={money(shift.cash_refunds)} />
          <Row l="Paid in" r={money(shift.cash_in)} />
          <Row l="Paid out" r={money(-shift.cash_out)} />
          <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-lg font-bold"><span>Expected in drawer</span><span className="tabular-nums">{money(shift.expected)}</span></div>
        </div>
        <div className="card p-5">
          <h2 className="mb-3 font-semibold">Sales summary</h2>
          <Row l="Gross sales" r={money(shift.totals.gross)} />
          <Row l="Refunds" r={money(-shift.totals.refunds)} />
          <Row l="Discounts" r={money(-shift.totals.discounts)} />
          <Row l="Receipts" r={shift.totals.receipts} />
          <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-lg font-bold"><span>Net sales</span><span className="tabular-nums">{money(shift.totals.net)}</span></div>
          <div className="mt-3 space-y-1">
            {shift.payments.map((p) => <Row key={p.payment_type} l={<span className="text-slate-500">{p.payment_type}</span>} r={money(p.sales + p.refunds)} />)}
          </div>
        </div>
      </div>

      {shift.movements.length > 0 && (
        <div className="card mt-4 overflow-hidden">
          <table className="table">
            <thead><tr><th>Time</th><th>Type</th><th>Note</th><th>By</th><th className="text-right">Amount</th></tr></thead>
            <tbody>
              {shift.movements.map((m) => (
                <tr key={m.id}>
                  <td>{time(m.created_at)}</td>
                  <td>{m.type === 'in' ? 'Pay in' : 'Pay out'}</td>
                  <td className="text-slate-500">{m.note || '—'}</td>
                  <td>{m.employee_name}</td>
                  <td className={`text-right tabular-nums ${m.type === 'out' ? 'text-red-600' : ''}`}>{money(m.type === 'out' ? -m.amount : m.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(dialog === 'in' || dialog === 'out') && (
        <CashDialog type={dialog} onClose={() => setDialog(null)} onDone={(s) => { setShift(s); setDialog(null); toast('Saved'); }} />
      )}
      {dialog === 'close' && (
        <CloseDialog shift={shift} onClose={() => setDialog(null)} onDone={(s) => {
          setDialog(null);
          printShift(s).catch(() => {});
          setShift(null);
          toast('Shift closed');
        }} />
      )}
      {portal}
    </div>
  );
}

const Row = ({ l, r }) => <div className="flex justify-between py-1 text-sm"><span>{l}</span><span className="tabular-nums">{r}</span></div>;

function OpenShift({ onOpened }) {
  const [cash, setCash] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <form className="card p-6 text-center" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      try { onOpened(await api.post('/shifts/open', { opening_cash: Number(cash || 0) })); } catch (err) { toast(err.message, 'error'); setBusy(false); }
    }}>
      <Wallet className="mx-auto mb-2 text-brand-600" size={32} />
      <p className="mb-4 text-sm text-slate-500">No shift is open. Enter the starting cash in the drawer.</p>
      <input className="input mb-4 py-3 text-center text-xl" type="number" inputMode="decimal" min="0" step="any" placeholder="0.00" value={cash} onChange={(e) => setCash(e.target.value)} />
      <button className="btn-primary w-full" disabled={busy}>Open shift</button>
    </form>
  );
}

function CashDialog({ type, onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const toast = useToast();
  return (
    <Modal title={type === 'in' ? 'Pay in (add cash)' : 'Pay out (remove cash)'} size="sm" onClose={onClose} footer={
      <button className="btn-primary" disabled={!(Number(amount) > 0)} onClick={async () => {
        try { onDone(await api.post('/shifts/cash', { type, amount: Number(amount), note })); } catch (e) { toast(e.message, 'error'); }
      }}>Save</button>
    }>
      <Field label="Amount"><input className="input" type="number" inputMode="decimal" min="0" step="any" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Note" className="mt-3"><input className="input" placeholder={type === 'in' ? 'e.g. Additional change fund' : 'e.g. Bought ice, supplier payment'} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

function CloseDialog({ shift, onClose, onDone }) {
  const [actual, setActual] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const diff = actual === '' ? null : Number(actual) - shift.expected;
  return (
    <Modal title="Close shift" size="sm" onClose={onClose} footer={
      <button className="btn-danger" disabled={actual === '' || busy} onClick={async () => {
        setBusy(true);
        try { onDone(await api.post('/shifts/close', { actual_cash: Number(actual), notes })); } catch (e) { toast(e.message, 'error'); setBusy(false); }
      }}>{busy ? <Spinner /> : 'Close shift & print report'}</button>
    }>
      <p className="mb-4 text-sm text-slate-600">Expected cash in drawer: <b>{money(shift.expected)}</b></p>
      <Field label="Actual cash counted"><input className="input py-3 text-center text-xl" type="number" inputMode="decimal" min="0" step="any" autoFocus value={actual} onChange={(e) => setActual(e.target.value)} /></Field>
      {diff != null && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-center text-sm font-semibold ${Math.abs(diff) < 0.01 ? 'bg-brand-50 text-brand-800' : diff < 0 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
          {Math.abs(diff) < 0.01 ? 'Drawer balanced' : diff < 0 ? `Short by ${money(-diff)}` : `Over by ${money(diff)}`}
        </p>
      )}
      <Field label="Notes" className="mt-3"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
    </Modal>
  );
}
