// KioskLink.tsx — the address to open on a lobby screen: pick the sticker where the screen stands, copy the link.
import { useState, type ReactNode } from 'react';
import { campusPath, type StudioDoc } from '@campus-nav/core';
import { allProjectStickers, linksAreLocal, stickerCampusId } from '../print/stickerLinks';
import { VIEWER_URL } from './PhonePreview';

export default function KioskLink({ doc, children }: { doc: StudioDoc; children: ReactNode }) {
  const stickers = allProjectStickers(doc);
  const [at, setAt] = useState('');
  const [copied, setCopied] = useState(false);
  const place = stickers.some((q) => q.shortId === at) ? at : (stickers[0]?.shortId ?? '');
  const link = `${VIEWER_URL}${campusPath(stickerCampusId(doc))}/kiosk/${place ? `?from=qr:${place}` : ''}`;
  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm" data-testid="kiosk-link">
      <p className="font-medium">Kiosk link</p>
      {stickers.length ? (
        <label className="grid gap-1">
          <span>The screen stands at</span>
          <select className="rounded border border-slate-300 bg-white px-2 py-1" value={place} onChange={(e) => setAt(e.target.value)}>
            {stickers.map((q) => (
              <option key={q.shortId} value={q.shortId}>
                {q.label} ({q.shortId})
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-xs text-slate-500">Place a sticker where the screen stands, so routes start there.</p>
      )}
      <code className="select-all break-all rounded bg-white px-2 py-1 text-xs">{link}</code>
      <div className="flex items-center gap-2">
        <button type="button" className="rounded border border-slate-300 bg-white px-3 py-1" onClick={() => void copy()}>
          Copy link
        </button>
        <a className="rounded border border-slate-300 bg-white px-3 py-1" href={link} target="_blank" rel="noreferrer">
          Open
        </a>
        <span role="status" className="text-xs text-emerald-700">
          {copied && 'Copied'}
        </span>
      </div>
      <p className="text-xs text-slate-500">
        Open it on the lobby screen after publishing.{linksAreLocal() && ' This address is this computer; the live Studio shows the live one.'}
      </p>
      {children}
    </div>
  );
}
