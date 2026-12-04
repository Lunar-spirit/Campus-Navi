// DevPanel.tsx — TEMPORARY panel for picking a start and destination while we build.
// Picking a sticker as the start simulates scanning it. Replaced by QR scanning and search later.
import type { QrRecord, Room } from '@campus-nav/core';
import { roomTitle } from '../data/floor';

interface Props {
  rooms: Room[];
  stickers: QrRecord[];
  startId: string; // a room id, or "qr:<shortId>"
  destId: string;
  onChange: (startId: string, destId: string) => void;
  onRescan?: () => void; // shown when the start is a sticker
}

export default function DevPanel({ rooms, stickers, startId, destId, onChange, onRescan }: Props) {
  const label = (id: string) => (id.startsWith('qr:') ? `QR ${id.slice(3)}` : (rooms.find((r) => r.id === id)?.label ?? '?'));
  const selectClass = 'w-full min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-sheet)] px-2 text-sm text-[var(--ui-text)]';
  const buttonClass = 'min-h-11 rounded-lg border border-[var(--ui-border)] text-sm active:bg-[var(--ui-surface)] disabled:opacity-40';

  return (
    <details className="absolute left-2 right-16 top-2 z-[1001] rounded-xl bg-[var(--ui-sheet)] text-[var(--ui-text)] shadow-[var(--ui-shadow)] sm:right-auto sm:w-80">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 text-sm">
        <span className="rounded bg-[var(--ui-warning)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ui-warning-text)]">DEV</span>
        Route: {label(startId)} → {label(destId)}
      </summary>
      <div className="grid gap-2 px-3 pb-3">
        <label className="grid gap-1 text-xs text-[var(--ui-muted)]">
          Start
          <select className={selectClass} value={startId} onChange={(e) => onChange(e.target.value, destId)}>
            <optgroup label="Scan a sticker">
              {stickers.map((q) => (
                <option key={q.shortId} value={`qr:${q.shortId}`}>
                  QR {q.shortId} · {q.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Rooms">
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {roomTitle(r)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="grid gap-1 text-xs text-[var(--ui-muted)]">
          Destination
          <select className={selectClass} value={destId} onChange={(e) => onChange(startId, e.target.value)}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {roomTitle(r)}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={buttonClass} disabled={!onRescan} onClick={onRescan}>
            ⌖ Scan again
          </button>
          <button type="button" className={buttonClass} disabled={startId.startsWith('qr:')} onClick={() => onChange(destId, startId)}>
            ⇅ Swap
          </button>
        </div>
      </div>
    </details>
  );
}
