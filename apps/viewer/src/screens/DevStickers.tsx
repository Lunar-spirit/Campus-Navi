// DevStickers.tsx — /dev/qr: the sample stickers as printable QR codes (development only).
// Each code holds the full link (…/q/<shortId>) so a phone's normal camera opens the viewer.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { allStickers } from '@campus-nav/core';
import { campus } from '../data/floor';

function defaultBase(): string {
  return location.origin;
}

export default function DevStickers() {
  const [base, setBase] = useState(defaultBase);
  const [svgs, setSvgs] = useState<Record<string, string>>({});
  const link = (shortId: string) => `${base.replace(/\/+$/, '')}/q/${shortId}`;

  useEffect(() => {
    let alive = true;
    Promise.all(
      allStickers(campus).map(async (q) => [q.shortId, await QRCode.toString(link(q.shortId), { type: 'svg', errorCorrectionLevel: 'M', margin: 2 })] as const),
    ).then((pairs) => alive && setSvgs(Object.fromEntries(pairs)));
    return () => {
      alive = false;
    };
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="dev-stickers min-h-dvh bg-white p-6 font-[family-name:var(--ui-font)] text-black">
      <header className="no-print mb-6 grid gap-3">
        <h1 className="text-2xl font-bold">Test stickers ({allStickers(campus).length})</h1>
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
