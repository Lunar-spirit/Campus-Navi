// Scanner.tsx — in-app QR scanner (loaded only when opened). After a sticker is read the camera is
// stopped and every video track ended, so the camera light goes off straight away.
import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { primaryButton, secondaryButton } from '../components/Sheet';
import { CAMPUS_ID, openOnCampus } from '../data/campusLink';
import { campusFromScan, stickerIdFromScan } from '../router';

interface Props {
  title: string; // e.g. "Scan the nearest sticker"
  onScanned: (shortId: string) => void;
  onClose: () => void;
  onSearchInstead?: () => void;
}

let regionCounter = 0;

/** Stops one scanner and every camera track it opened (belt and braces after html5-qrcode's own stop). */
async function stopScanner(scanner: Html5Qrcode, region: HTMLElement): Promise<void> {
  const streams = [...region.querySelectorAll('video')].map((v) => v.srcObject as MediaStream | null);
  try {
    if (scanner.isScanning) await scanner.stop();
    scanner.clear();
  } catch {
    /* already stopped */
  }
  for (const stream of [...streams, ...[...region.querySelectorAll('video')].map((v) => v.srcObject as MediaStream | null)]) {
    stream?.getTracks().forEach((t) => t.stop());
  }
  region.remove();
}

export default function Scanner({ title, onScanned, onClose, onSearchInstead }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<() => Promise<void>>(async () => {});
  const doneRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const stop = () => stopRef.current();

  useEffect(() => {
    // Each start gets its own element and its own stop, so a quick close/reopen never leaves a camera on.
    let cancelled = false;
    let started = false;
    const region = document.createElement('div');
    region.id = `qr-scanner-region-${++regionCounter}`;
    region.className = 'absolute inset-0';
    hostRef.current!.appendChild(region);
    const scanner = new Html5Qrcode(region.id, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
    let stopping: Promise<void> | null = null;
    const stopThis = () => (stopping ??= stopScanner(scanner, region));
    stopRef.current = stopThis;
    // Start one tick later: a mount that is undone straight away (React dev double-mount, a very quick
    // close) then never touches the camera at all.
    const timer = window.setTimeout(() => {
    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 12, qrbox: (w, h) => ({ width: Math.floor(Math.min(w, h) * 0.7), height: Math.floor(Math.min(w, h) * 0.7) }) },
        async (text) => {
          if (doneRef.current) return;
          const id = stickerIdFromScan(text);
          if (!id) {
            setHint('That QR code isn’t a campus sticker. Try another.');
            return;
          }
          doneRef.current = true;
          await stop(); // release the camera before moving on
          const other = campusFromScan(text);
          if (other && other !== CAMPUS_ID) openOnCampus(other, id); // a sticker of another college
          else onScanned(id);
        },
        () => {
          /* no code in this frame */
        },
      )
      .then(() => {
        started = true;
        if (cancelled) void stopThis(); // closed while the camera was still starting
      })
      .catch((e: unknown) => {
        const name = (e as { name?: string })?.name ?? String(e);
        setError(
          /NotAllowed|Permission/i.test(name)
            ? 'Camera access is blocked. Allow the camera for this site in your browser settings, or search instead.'
            : /NotFound|Overconstrained|no camera/i.test(name)
              ? 'No camera was found on this device. You can search for the room instead.'
              : 'The camera could not start. Close other apps using it and try again, or search instead.',
        );
        void stopThis();
      });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (started) void stopThis(); // a start still in progress is stopped as soon as it finishes
      else region.remove();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fixed inset-0 z-[2000] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex items-center gap-3 p-4">
        <h1 className="flex-1 text-xl font-bold">{title}</h1>
      </div>
      <div className="relative flex-1">
        <div ref={hostRef} className="absolute inset-0 [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />
        {!error && (
          <p className="absolute inset-x-4 bottom-6 rounded-[var(--ui-button-radius)] bg-black/60 p-3 text-center text-sm">
            {hint ?? 'Point the camera at the QR sticker on the wall.'}
          </p>
        )}
      </div>
      {!error && (
        <div className="grid p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => void stop().then(onClose)} className="min-h-[var(--action)] rounded-[var(--ui-button-radius)] bg-white/15 px-4 font-semibold">
            Close
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="m-4 rounded-[var(--ui-radius)] bg-[var(--ui-sheet)] p-4 text-[var(--ui-text)]">
          <p>{error}</p>
          <div className="mt-3 grid gap-2">
            {onSearchInstead && (
              <button type="button" className={primaryButton} onClick={onSearchInstead}>
                Search instead
              </button>
            )}
            <button type="button" className={secondaryButton} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
