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
  const selectClass = 'w-full min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm';

  return (
    <details className="absolute left-2 right-2 top-2 z-[1000] rounded-xl bg-white/95 shadow-md backdrop-blur sm:left-auto sm:w-80">
      {/* The always-visible line; tap it to open or close the panel. */}
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 text-sm text-slate-700">
        <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">DEV</span>
        Route: {label(startId)} → {label(destId)}
      </summary>
      <div className="grid gap-2 px-3 pb-3">
        <label className="grid gap-1 text-xs text-slate-500">
          Start
          <select className={selectClass} value={startId} onChange={(e) => onChange(e.target.value, destId)}>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {roomTitle(r)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-slate-500">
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
          className="min-h-11 rounded-lg border border-slate-300 text-sm text-slate-700 active:bg-slate-100"
          onClick={() => onChange(destId, startId)}
        >
          ⇅ Swap
        </button>
      </div>
    </details>
  );
}
