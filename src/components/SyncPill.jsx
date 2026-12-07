// Shows whether the phone has signal and how many sales or shift actions are
// waiting to be uploaded. Tap it for the list, "Upload now" and "Try again".
import { useEffect, useState } from 'react';
import { CloudOff, CloudUpload, Cloud, AlertTriangle, RefreshCw, Trash2 } from 'lucide-react';
import { discard, flush, onOutboxChange, retryFailed } from '../offline/outbox';
import { isOnline, onNetChange } from '../offline/net';
import { useAuth } from '../context';
import { Modal, Spinner } from './ui';
import { dateTime } from '../lib/format';

export function useSync() {
  const [status, setStatus] = useState({ pending: 0, failed: 0, flushing: false, entries: [] });
  const [online, setOnlineState] = useState(isOnline());
  useEffect(() => onOutboxChange(setStatus), []);
  useEffect(() => onNetChange(setOnlineState), []);
  return { ...status, online };
}

export default function SyncPill({ dark = false, className = '' }) {
  const s = useSync();
  const [open, setOpen] = useState(false);
  let tone; let Icon; let text;
  if (s.failed) { tone = 'bg-red-100 text-red-800'; Icon = AlertTriangle; text = `${s.failed} not uploaded`; }
  else if (!s.online) { tone = 'bg-amber-100 text-amber-900'; Icon = CloudOff; text = s.pending ? `Offline · ${s.pending} waiting` : 'Offline'; }
  else if (s.pending) { tone = 'bg-sky-100 text-sky-900'; Icon = CloudUpload; text = `Uploading ${s.pending}`; }
  else { tone = dark ? 'bg-slate-800 text-slate-300' : 'bg-emerald-50 text-emerald-800'; Icon = Cloud; text = 'Online'; }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Sync status"
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${tone} ${className}`}>
        <Icon size={14} /> {text}
      </button>
      {open && <SyncDialog s={s} onClose={() => setOpen(false)} />}
    </>
  );
}

function SyncDialog({ s, onClose }) {
  const { can } = useAuth();
  const [busy, setBusy] = useState(false);
  const run = async (fn) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  return (
    <Modal title="Uploads" onClose={onClose} footer={
      <>
        {s.failed > 0 && <button className="btn-secondary mr-auto" disabled={busy} onClick={() => run(retryFailed)}><RefreshCw size={16} /> Try again</button>}
        <button className="btn-primary" disabled={busy || s.flushing || !s.entries.length} onClick={() => run(flush)}>
          {busy || s.flushing ? <Spinner /> : 'Upload now'}
        </button>
      </>
    }>
      <p className="mb-3 text-sm text-slate-600">
        {s.online ? 'Connected.' : 'No signal right now.'} Sales and shift changes are saved on this phone first and uploaded
        automatically when there is signal. Keep selling as usual.
      </p>
      {!s.entries.length ? (
        <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Everything is uploaded.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {s.entries.map((e) => (
            <li key={e.id} className="flex items-start gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{e.label || e.kind}</p>
                <p className="text-xs text-slate-500">{dateTime(e.created_at)}{e.failed ? ' · not uploaded' : ' · waiting'}</p>
                {e.error && <p className="mt-0.5 text-xs text-red-700">{e.error}</p>}
              </div>
              {e.failed && can('manager') && (
                <button className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Discard ${e.label || e.kind}`}
                  onClick={() => window.confirm(`Discard “${e.label || e.kind}” for good? It will not reach the server or reports.`) && discard(e.id)}>
                  <Trash2 size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
