import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, LogIn, LogOut, ScanFace, UserCheck, AlertTriangle, CloudOff, CloudUpload, Clock } from 'lucide-react';
import { api } from '../api';
import { loadFace, detectFace } from '../lib/face';
import Camera from '../components/Camera';
import { PinPad, Spinner } from '../components/ui';
import { time, minutesToHM } from '../lib/format';
import { isNetworkError, isOnline, onNetChange } from '../offline/net';
import { onOutboxChange } from '../offline/outbox';

const MIN_FACE_SIZE = 0.18; // face width relative to frame
const SAME_FACE = 0.5;      // descriptor distance: the face that was just saved offline

const distance = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));

export default function TimeClock() {
  const cam = useRef(null);
  const [now, setNow] = useState(new Date());
  const [models, setModels] = useState('loading'); // loading | ready | failed
  const [camReady, setCamReady] = useState(false);
  const [mode, setMode] = useState('scan'); // scan | matched | pin | busy | done
  const [hint, setHint] = useState('');
  const [match, setMatch] = useState(null); // { employee, descriptor, confidence }
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [pinError, setPinError] = useState('');
  const [status, setStatus] = useState({ on_duty: [], enrolled: 0 });
  const unknown = useRef(0);
  const cooldown = useRef({ id: null, until: 0 }); // ignore whoever just punched for a few seconds
  const savedFace = useRef({ descriptor: null, until: 0 }); // the same, for a face saved without signal
  const [offline, setOffline] = useState(!isOnline());
  const [waiting, setWaiting] = useState(0); // punches saved on this device, not uploaded yet

  const refreshStatus = useCallback(() => api.get('/timeclock/status').then((s) => { setStatus(s); setOffline(Boolean(s.offline)); }).catch(() => {}), []);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  // Without signal, keep checking (this also notices when the signal is back).
  useEffect(() => { const t = setInterval(refreshStatus, offline ? 20000 : 60000); return () => clearInterval(t); }, [offline, refreshStatus]);
  useEffect(() => onNetChange((up) => { setOffline(!up); if (up) refreshStatus(); }), [refreshStatus]);
  // When saved punches finish uploading, show who is on duty now.
  const lastWaiting = useRef(0);
  useEffect(() => onOutboxChange((o) => {
    const n = o.entries.filter((e) => e.kind === 'punch' && !e.failed).length;
    if (n < lastWaiting.current) refreshStatus();
    lastWaiting.current = n;
    setWaiting(n);
  }), [refreshStatus]);
  useEffect(() => {
    refreshStatus();
    loadFace().then(() => setModels('ready')).catch(() => setModels('failed'));
  }, [refreshStatus]);

  // Continuous face scanning while idle.
  useEffect(() => {
    if (mode !== 'scan' || models !== 'ready' || !camReady || !status.enrolled) return;
    let stop = false;
    (async () => {
      while (!stop) {
        try {
          const face = await detectFace(cam.current?.video);
          if (stop) break;
          if (!face) { setHint(''); unknown.current = 0; }
          else if (face.size < MIN_FACE_SIZE) setHint('Move closer to the camera');
          else if (savedFace.current.descriptor && Date.now() < savedFace.current.until
                   && distance(face.descriptor, savedFace.current.descriptor) < SAME_FACE) {
            setHint('');
          } else {
            // No signal: faces are checked by the server, so save the punch and match it later.
            const noSignal = () => { setMatch({ offline: true, descriptor: face.descriptor }); setMode('matched'); };
            if (!isOnline()) { noSignal(); break; }
            setHint('Recognising…');
            let res;
            try {
              res = await api.post('/timeclock/identify', { descriptor: face.descriptor });
            } catch (e) {
              if (stop) break;
              if (isNetworkError(e)) { noSignal(); break; }
              throw e;
            }
            if (stop) break;
            if (res.match && res.match.id === cooldown.current.id && Date.now() < cooldown.current.until) {
              setHint('');
            } else if (res.match) {
              unknown.current = 0;
              setMatch({ employee: res.match, descriptor: face.descriptor, confidence: res.confidence });
              setMode('matched');
              break;
            } else {
              unknown.current++;
              setHint(unknown.current >= 3 ? 'Face not recognised. Use your PIN instead.' : 'Hold still…');
            }
          }
        } catch { /* keep scanning */ }
        await new Promise((r) => setTimeout(r, 350));
      }
    })();
    return () => { stop = true; };
  }, [mode, models, camReady, status.enrolled]);

  // Auto-reset screens.
  useEffect(() => {
    if (mode === 'matched') { const t = setTimeout(reset, 12000); return () => clearTimeout(t); }
    if (mode === 'done') { const t = setTimeout(reset, 5000); return () => clearTimeout(t); }
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  function reset() {
    setMode('scan'); setMatch(null); setResult(null); setError(''); setHint(''); setPinError('');
    unknown.current = 0;
  }

  async function punch(payload) {
    setMode('busy'); setError('');
    // The camera can take a few seconds to start on slower phones: wait for a frame.
    let photo = null;
    for (let i = 0; i < 20 && !photo; i++) {
      photo = cam.current?.capture() || null;
      if (!photo) await new Promise((r) => setTimeout(r, 250));
    }
    try {
      const res = await api.post('/timeclock/punch', { ...payload, photo });
      setResult(res);
      if (res.offline) {
        setOffline(true);
        if (payload.descriptor) savedFace.current = { descriptor: payload.descriptor, until: Date.now() + 30000 };
      } else {
        cooldown.current = { id: res.employee.id, until: Date.now() + 20000 };
        refreshStatus();
      }
      setMode('done');
    } catch (e) {
      if (payload.method === 'pin') { setPinError(e.message); setMode('pin'); }
      else { setError(e.message); setMode('scan'); }
    }
  }

  const faceOff = models === 'failed' || status.enrolled === 0;

  return (
    <div className="flex min-h-full flex-col bg-slate-950 text-white lg:h-full lg:flex-row">
      {/* Camera side */}
      <div className="relative flex flex-1 flex-col p-4 lg:p-6">
        <div className="mb-4 flex items-center justify-between">
          <a href="/" className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-white/10"><ArrowLeft size={16} /> Back to POS</a>
          <div className="flex items-center gap-3">
            {offline ? (
              <span className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-medium text-amber-300" title="Punches are saved on this device and uploaded when the signal is back">
                <CloudOff size={14} /> No signal{waiting ? ` · ${waiting} saved` : ''}
              </span>
            ) : waiting > 0 && (
              <span className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-slate-300"><CloudUpload size={14} /> Uploading {waiting}</span>
            )}
            <span className="hidden items-center gap-2 text-sm text-slate-400 sm:flex"><ScanFace size={18} /> Time Clock</span>
          </div>
        </div>
        <div className="relative mx-auto aspect-[4/3] w-full max-w-3xl overflow-hidden rounded-3xl ring-1 ring-white/10">
          <Camera ref={cam} className="h-full w-full" onReady={() => setCamReady(true)}>
            {/* Face guide */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className={`h-[70%] aspect-[3/4] rounded-[50%] border-4 transition ${mode === 'matched' ? 'border-brand-500' : hint.startsWith('Face not') ? 'border-amber-400' : 'border-white/40'}`} />
            </div>
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-5 text-center">
              {models === 'loading' && <p className="flex items-center justify-center gap-2 text-sm"><Spinner /> Loading face recognition…</p>}
              {models === 'ready' && status.enrolled > 0 && mode === 'scan' && <p className="text-lg font-semibold">{hint || 'Look at the camera to clock in or out'}</p>}
              {faceOff && models !== 'loading' && (
                <p className="text-sm text-slate-300">{models === 'failed'
                  ? (offline ? 'Face recognition needs signal the first time on this device.' : 'Face recognition could not load on this device.')
                  : (status.offline && !status.cached ? 'Face recognition needs signal once to start.' : 'No faces enrolled yet. A manager can enroll faces in Employees.')} Use your PIN.</p>
              )}
            </div>
          </Camera>

          {/* Matched confirmation */}
          {mode === 'matched' && match?.offline && (
            <Overlay>
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-slate-700"><CloudOff size={36} /></div>
              <p className="mt-4 text-2xl font-bold">No signal right now</p>
              <p className="mt-1 max-w-sm text-slate-300">Save your punch now. When the signal is back, your face is checked and you are clocked in or out at this time.</p>
              <div className="mt-6 flex gap-3">
                <button onClick={reset} className="rounded-xl bg-white/10 px-6 py-4 font-semibold hover:bg-white/20">Cancel</button>
                <button onClick={() => punch({ method: 'face', descriptor: match.descriptor })}
                  className="flex items-center gap-2 rounded-xl bg-brand-600 px-8 py-4 text-lg font-bold hover:bg-brand-500"><Clock /> Save punch</button>
              </div>
            </Overlay>
          )}
          {mode === 'matched' && match && !match.offline && (
            <Overlay>
              <Avatar emp={match.employee} />
              <p className="mt-3 text-2xl font-bold">Hi, {match.employee.name.split(' ')[0]}!</p>
              <p className="text-slate-300">{match.employee.clocked_in ? `On duty since ${time(match.employee.since)}` : 'You are not clocked in'}</p>
              <div className="mt-6 flex gap-3">
                <button onClick={reset} className="rounded-xl bg-white/10 px-6 py-4 font-semibold hover:bg-white/20">Not me</button>
                <button onClick={() => punch({ method: 'face', descriptor: match.descriptor, employee_id: match.employee.id, name: match.employee.name })}
                  className={`flex items-center gap-2 rounded-xl px-8 py-4 text-lg font-bold ${match.employee.clocked_in ? 'bg-red-600 hover:bg-red-500' : 'bg-brand-600 hover:bg-brand-500'}`}>
                  {match.employee.clocked_in ? <><LogOut /> Clock out</> : <><LogIn /> Clock in</>}
                </button>
              </div>
            </Overlay>
          )}
          {mode === 'busy' && <Overlay><Spinner className="h-10 w-10" /></Overlay>}
          {mode === 'done' && result?.offline && (
            <Overlay>
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-brand-600"><Clock size={40} /></div>
              <p className="mt-4 text-3xl font-bold">{result.employee ? `Thanks, ${result.employee.name.split(' ')[0]}!` : 'Punch saved'}</p>
              <p className="mt-1 text-xl">Saved at {time(result.time)}</p>
              <p className="mt-2 max-w-sm text-slate-300">No signal. It is recorded as your clock in or out when the signal is back.</p>
              <button onClick={reset} className="mt-6 rounded-xl bg-white/10 px-6 py-3 font-semibold hover:bg-white/20">Done</button>
            </Overlay>
          )}
          {mode === 'done' && result && !result.offline && (
            <Overlay>
              <div className={`flex h-20 w-20 items-center justify-center rounded-full ${result.action === 'in' ? 'bg-brand-600' : 'bg-slate-700'}`}><UserCheck size={40} /></div>
              <p className="mt-4 text-3xl font-bold">{result.employee.name}</p>
              <p className="mt-1 text-xl">{result.action === 'in' ? 'Clocked in' : 'Clocked out'} at {time(result.time)}</p>
              {result.action === 'in' && result.late_minutes > 0 && <p className="mt-2 rounded-lg bg-amber-500/20 px-3 py-1 text-amber-300">{result.late_minutes} minutes late</p>}
              {result.action === 'out' && <p className="mt-2 text-slate-300">Worked {minutesToHM(result.worked_minutes)} today. Thank you!</p>}
              <button onClick={reset} className="mt-6 rounded-xl bg-white/10 px-6 py-3 font-semibold hover:bg-white/20">Done</button>
            </Overlay>
          )}
        </div>

        {error && <p className="mx-auto mt-4 flex max-w-3xl items-center gap-2 rounded-xl bg-red-500/15 px-4 py-3 text-red-300"><AlertTriangle size={18} /> {error}</p>}

        <div className="mx-auto mt-5 flex w-full max-w-3xl justify-center">
          <button onClick={() => { setMode('pin'); setPinError(''); }} disabled={mode === 'busy'}
            className={`flex items-center gap-2 rounded-xl px-6 py-4 font-semibold ${faceOff || hint.startsWith('Face not') ? 'bg-brand-600 hover:bg-brand-500' : 'bg-white/10 hover:bg-white/20'}`}>
            <KeyRound size={20} /> Use PIN instead
          </button>
        </div>
      </div>

      {/* Info side */}
      <aside className="border-t border-white/10 bg-slate-900 p-6 lg:w-80 lg:border-l lg:border-t-0">
        <p className="text-5xl font-bold tabular-nums">{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</p>
        <p className="mt-1 text-slate-400">{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
        <h2 className="mb-3 mt-8 text-xs font-semibold uppercase tracking-wider text-slate-500">On duty ({status.on_duty.length})</h2>
        {status.offline && <p className="-mt-2 mb-3 text-xs text-amber-300/80">As of the last signal. Punches saved since then are not shown.</p>}
        {status.on_duty.length === 0 ? <p className="text-sm text-slate-500">Nobody is clocked in.</p> : (
          <ul className="space-y-3">
            {status.on_duty.map((e) => (
              <li key={e.id} className="flex items-center gap-3">
                <Avatar emp={e} small />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{e.name}</p>
                  <p className="text-xs text-slate-400">since {time(e.clock_in)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </aside>

      {mode === 'pin' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4" onMouseDown={(e) => e.target === e.currentTarget && reset()}>
          <div className="w-full max-w-sm rounded-3xl bg-slate-100 p-6 text-slate-900">
            <h2 className="mb-1 text-center text-lg font-bold">Enter your PIN</h2>
            <p className="mb-6 text-center text-sm text-slate-500">{offline ? 'No signal: your punch is saved and your PIN is checked when the signal is back.' : 'Your photo will be taken for the record.'}</p>
            <PinPad onSubmit={(pin) => punch({ method: 'pin', pin })} error={pinError} submitLabel="OK" />
            <button onClick={reset} className="btn-ghost mt-4 w-full">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

const Overlay = ({ children }) => (
  <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 p-6 text-center backdrop-blur-sm">{children}</div>
);

function Avatar({ emp, small }) {
  const size = small ? 'h-9 w-9 text-sm' : 'h-24 w-24 text-3xl';
  return emp.face_photo
    ? <img src={emp.face_photo} alt="" className={`${size} rounded-full object-cover ring-2 ring-white/20`} />
    : <div className={`${size} flex items-center justify-center rounded-full bg-slate-700 font-bold`}>{emp.name[0]}</div>;
}
