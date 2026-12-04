// DevPanel.tsx — TEMPORARY panel for picking a start and destination room while we build.
// It will be replaced by QR scanning and room search in phase 3.
import type { Room } from '@campus-nav/core';
import { roomTitle } from '../data/floor';

interface Props {
  rooms: Room[];
  startId: string;
  destId: string;
  onChange: (startId: string, destId: string) => void;
}

export default function DevPanel({ rooms, startId, destId, onChange }: Props) {
  const label = (id: string) => rooms.find((r) => r.id === id)?.label ?? '?';
  const selectClass = 'w-full min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-sheet)] px-2 text-sm text-[var(--ui-text)]';

  return (
    <details className="absolute left-2 right-16 top-2 z-[1001] rounded-xl bg-[var(--ui-sheet)] text-[var(--ui-text)] shadow-[var(--ui-shadow)] sm:right-auto sm:w-80">
      {/* The always-visible line; tap it to open or close the panel. */}
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 text-sm">
        <span className="rounded bg-[var(--ui-warning)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--ui-warning-text)]">DEV</span>
        Route: {label(startId)} → {label(destId)}
      </summary>
      <div className="grid gap-2 px-3 pb-3">
        <label className="grid gap-1 text-xs text-[var(--ui-muted)]">
          Start
          <select className={selectClass} value={startId} onChange={(e) => onChange(e.target.value, destId)}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {roomTitle(r)}
              </option>
            ))}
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
        <button
          type="button"
          className="min-h-11 rounded-lg border border-[var(--ui-border)] text-sm active:bg-[var(--ui-surface)]"
          onClick={() => onChange(destId, startId)}
        >
          ⇅ Swap
        </button>
      </div>
    </details>
  );
}
