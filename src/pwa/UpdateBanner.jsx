import { RefreshCw } from 'lucide-react';
import { applyUpdate, useUpdateReady } from './pwa';

/** Offers the new version; it never reloads by itself (that could interrupt a sale). */
export default function UpdateBanner() {
  if (!useUpdateReady()) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[90] flex items-center justify-center gap-3 bg-slate-900 px-4 py-2 text-sm text-white">
      <span>A new version of SarapPOS is ready.</span>
      <button onClick={applyUpdate} className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-1 font-semibold text-slate-900"><RefreshCw size={14} /> Update</button>
    </div>
  );
}
