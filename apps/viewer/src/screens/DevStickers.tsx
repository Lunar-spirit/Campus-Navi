// DevStickers.tsx — /test-qr (also /dev/qr): test QR codes for the site it runs on (live or local):
// one that opens the app, and every sticker of the campus as printable codes.
// Each code holds the full link (…/q/<shortId>) so a phone's normal camera opens the viewer.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { allStickers } from '@campus-nav/core';
import { LINK_PREFIX } from '../data/campusLink';
import { campus } from '../data/floor';

/** The live address (VITE_PUBLIC_URL at build time), else the address this page was opened on. */
function defaultBase(): string {
  return (import.meta.env.VITE_PUBLIC_URL as string | undefined)?.trim() || location.origin;
}

export default function DevStickers() {
  const [base, setBase] = useState(defaultBase);
  const [svgs, setSvgs] = useState<Record<string, string>>({});
  const [home, setHome] = useState('');
  const root = `${base.replace(/\/+$/, '')}${LINK_PREFIX}/`;
  const link = (shortId: string) => `${root}q/${shortId}`;

  useEffect(() => {
    let alive = true;
    Promise.all(
      allStickers(campus).map(async (q) => [q.shortId, await QRCode.toString(link(q.shortId), { type: 'svg', errorCorrectionLevel: 'M', margin: 2 })] as const),
    ).then((pairs) => alive && setSvgs(Object.fromEntries(pairs)));
    QRCode.toString(root, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 }).then((svg) => alive && setHome(svg));
    return () => {
      alive = false;
    };
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="dev-stickers min-h-dvh bg-white p-6 font-[family-name:var(--ui-font)] text-black">
      <header className="no-print mb-6 grid gap-3">
        <h1 className="text-2xl font-bold">Test QR codes</h1>
        <section className="flex items-center gap-4 rounded border border-neutral-300 p-3" aria-label="Open this site">
          <div aria-label={`QR code for ${root}`} className="h-32 w-32 shrink-0 [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: home }} />
          <p className="text-sm">
            Scan with a phone on mobile data (Wi-Fi off) to test the live site: <strong className="break-all font-mono">{root}</strong>. Then scan a sticker below: it should open “You are here”.
          </p>
        </section>
        <h2 className="text-xl font-bold">Stickers ({allStickers(campus).length})</h2>
        <p className="text-sm text-neutral-600">
          Print at 100% scale (no “fit to page”). Each sticker is printed at its stored size. Stick it on the wall at the stored height, facing into the corridor.
        </p>
        <label className="grid gap-1 text-sm">
          Link address the codes open (your phone must reach it, e.g. https://192.168.0.103:5173)
          <input value={base} onChange={(e) => setBase(e.target.value)} className="min-h-11 rounded border border-neutral-300 px-3" spellCheck={false} />
        </label>
        <button type="button" onClick={() => window.print()} className="min-h-11 w-fit rounded bg-black px-5 font-semibold text-white">
          Print
        </button>
      </header>

      <div className="flex flex-wrap gap-6">
        {allStickers(campus).map((q) => (
          <figure key={q.shortId} className="sticker break-inside-avoid border border-dashed border-neutral-400 p-3" style={{ width: `${q.sizeMm + 10}mm` }}>
            <div aria-label={`QR code for ${link(q.shortId)}`} style={{ width: `${q.sizeMm}mm`, height: `${q.sizeMm}mm` }} className="[&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: svgs[q.shortId] ?? '' }} />
            <figcaption className="mt-1 text-[9pt] leading-tight">
              <strong className="block font-mono text-[11pt]">{q.shortId}</strong>
              {q.label}
              <span className="block text-neutral-600">
                {q.heightM} m high · {q.sizeMm} mm
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </main>
  );
}
