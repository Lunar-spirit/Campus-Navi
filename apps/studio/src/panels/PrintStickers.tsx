// PrintStickers.tsx — "Print stickers": one A4 PDF with every sticker of the campus (or only the new and
// changed ones) at its exact size, then "mark as printed" so the next sheet holds only what changed.
// The PDF code and the QR library load on the first click.
import { useMemo, useState } from 'react';
import { markPrinted, projectOf, type StudioDoc } from '@campus-nav/core';
import { allProjectStickers, linksAreLocal, printedOf, stickerLink, stickerPrintState, stickersFor } from '../print/stickerLinks';
import { VIEWER_URL } from '../design/PhonePreview';

const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40';
const primary = 'rounded bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40';

export default function PrintStickers({ doc, onEdit }: { doc: StudioDoc; onEdit: (d: StudioDoc) => void }) {
  const all = useMemo(() => allProjectStickers(doc), [doc]);
  const todo = useMemo(() => stickersFor(doc, true), [doc]);
  const changed = todo.filter((q) => stickerPrintState(doc, q) === 'changed').length;
  const [only, setOnly] = useState<boolean | null>(null); // null: new and changed when there are any
  const onlyNew = only ?? (todo.length > 0 && todo.length < all.length);
  const [made, setMade] = useState<{ ids: string[]; pages: number; tooBig: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const chosen = onlyNew ? todo : all;

  const make = async () => {
    setBusy(true);
    setError('');
    try {
      const { makeStickerPdf } = await import('../print/makeStickerPdf');
      const name = doc.campusName;
      const { pdf, layout } = makeStickerPdf(doc, chosen, `${name} stickers${onlyNew ? ' (new and changed)' : ''}`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(pdf);
      a.download = `stickers-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'campus'}${onlyNew ? '-new' : ''}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      setMade({ ids: layout.placed.map((p) => p.shortId), pages: layout.pages.length, tooBig: layout.tooBig });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const markDone = () => {
    if (!made) return;
    const printed = markPrinted(printedOf(doc), all.filter((q) => made.ids.includes(q.shortId)), (q) => stickerLink(doc, q), new Set(all.map((q) => q.shortId)));
    onEdit({ ...doc, project: { ...projectOf(doc), printedStickers: printed } });
    setMade(null);
  };

  if (!all.length) return null;
  return (
    <section className="grid gap-2 rounded border border-indigo-200 bg-indigo-50/50 p-2" aria-label="Print stickers">
      <h3 className="font-semibold">Print stickers</h3>
      <p className="text-xs text-slate-600">
        {all.length} sticker{all.length === 1 ? '' : 's'} on the campus · {todo.length - changed} new · {changed} changed since printing
      </p>
      <fieldset className="grid gap-1 text-sm">
        <legend className="sr-only">Which stickers</legend>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="which-stickers" checked={!onlyNew} onChange={() => setOnly(false)} /> All {all.length}
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name="which-stickers" checked={onlyNew} disabled={!todo.length} onChange={() => setOnly(true)} /> Only new or changed ({todo.length})
        </label>
      </fieldset>
      {linksAreLocal() && (
        <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">
          The codes will open <b>{VIEWER_URL}</b>, this computer. Set <code>VITE_VIEWER_URL</code> to the live viewer address before printing real stickers.
        </p>
      )}
      <button className={primary} disabled={busy || !chosen.length} onClick={() => void make()}>
        {busy ? 'Making the PDF…' : `Make PDF (${chosen.length})`}
      </button>
      {made && (
        <div className="grid gap-1.5 rounded bg-white p-2 text-xs" role="status">
          <p>
            Saved {made.ids.length} sticker{made.ids.length === 1 ? '' : 's'} on {made.pages} A4 page{made.pages === 1 ? '' : 's'}. Print at <b>100% / Actual size</b> and check the 100 mm line at the top with a ruler.
          </p>
          {made.tooBig.length > 0 && <p className="text-red-700">Too big for A4, left out: {made.tooBig.join(', ')}.</p>}
          <button className={btn} onClick={markDone}>
            Mark these {made.ids.length} as printed
          </button>
        </div>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </section>
  );
}
