import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { CameraOff } from 'lucide-react';

/**
 * Live front-camera preview. Exposes:
 *   ref.current.video      – the <video> element (for face detection)
 *   ref.current.capture()  – returns a JPEG data URL of the current frame
 */
const Camera = forwardRef(function Camera({ className = '', onReady, mirrored = true, children }, ref) {
  const videoRef = useRef(null);
  const [error, setError] = useState(null);

  useImperativeHandle(ref, () => ({
    get video() { return videoRef.current; },
    capture(maxWidth = 480) {
      const v = videoRef.current;
      if (!v || !v.videoWidth) return null;
      const scale = Math.min(1, maxWidth / v.videoWidth);
      const c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * scale);
      c.height = Math.round(v.videoHeight * scale);
      const ctx = c.getContext('2d');
      if (mirrored) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
      ctx.drawImage(v, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8);
    },
  }), [mirrored]);

  useEffect(() => {
    let stream;
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(window.isSecureContext
          ? 'This browser does not support camera access.'
          : 'The camera needs a secure connection. Open SarapPOS via https:// or on this computer via http://localhost.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
        onReady?.();
      } catch (e) {
        setError(e.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access in the browser settings, then reload.'
          : e.name === 'NotFoundError' ? 'No camera was found on this device.' : `Could not start the camera (${e.message}).`);
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`relative overflow-hidden bg-slate-900 ${className}`}>
      {error ? (
        <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-slate-300">
          <CameraOff size={32} className="text-slate-500" />
          {error}
        </div>
      ) : (
        <video ref={videoRef} playsInline muted className="h-full w-full object-cover" style={mirrored ? { transform: 'scaleX(-1)' } : undefined} />
      )}
      {!error && children}
    </div>
  );
});

export default Camera;
