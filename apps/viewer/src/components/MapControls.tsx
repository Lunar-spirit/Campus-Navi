// MapControls.tsx — camera mode (Facing / North-up / Route-up / Free), 2D/3D, reset-to-north (Free only).
import type { ReactNode } from 'react';
import type { CameraMode } from '../map/MapView';

interface Props {
  cameraMode: CameraMode; // the chosen mode (Facing may be falling back to Route-up)
  facingAvailable: boolean; // phone has usable motion sensors (or may, after a tap on iPhone)
  onCameraMode: (mode: CameraMode) => void;
  threeD: boolean;
  onThreeD: (on: boolean) => void;
  bearing: number;
  onResetNorth: () => void;
  top: number;
  children?: ReactNode; // more buttons under the column (floor picker, GPS)
  leading?: ReactNode; // a button above the column (display & accessibility)
}

const btn = 'grid h-11 w-11 place-items-center rounded-full shadow-[var(--ui-shadow)] transition-colors';
const on = 'bg-[var(--ui-primary)] text-[var(--ui-primary-text)]';
const off = 'bg-[var(--ui-sheet)] text-[var(--ui-text)] active:bg-[var(--ui-surface)]';

export default function MapControls(p: Props) {
  const all: Array<{ id: CameraMode; label: string; icon: ReactNode }> = [
    {
      id: 'facing',
      label: 'Facing: map turns with your phone',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="7" y="8" width="10" height="14" rx="2" />
          <path d="M12 2l3 3.5h-6z" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'north',
      label: 'North up',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
          <path d="M12 3l5 16-5-3-5 3z" fill="currentColor" />
          <text x="12" y="23.5" textAnchor="middle" fontSize="6" fontWeight="700" fill="currentColor">N</text>
        </svg>
      ),
    },
    {
      id: 'heading',
      label: 'Route up',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
          <path d="M12 2l7 19-7-4-7 4z" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'free',
      label: 'Free rotate and tilt',
      icon: (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M20 12a8 8 0 1 1-2.3-5.6" />
          <path d="M20 4v4h-4" />
        </svg>
      ),
    },
  ];
  const modes = all.filter((m) => m.id !== 'facing' || p.facingAvailable);

  return (
    <div className="absolute right-3 z-[1000]" style={{ top: p.top }}>
    <div className="map-chrome flex flex-col items-center gap-2">
      {p.leading}
      <div className="flex flex-col gap-2 rounded-full bg-[var(--ui-sheet)]/0" role="radiogroup" aria-label="Map orientation">
        {modes.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={p.cameraMode === m.id}
            aria-label={m.label}
            title={m.label}
            className={`${btn} ${p.cameraMode === m.id ? on : off}`}
            onClick={() => p.onCameraMode(m.id)}
          >
            {m.icon}
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-pressed={p.threeD}
        aria-label="3D view"
        className={`${btn} ${p.threeD ? on : off} text-sm font-bold`}
        onClick={() => p.onThreeD(!p.threeD)}
      >
        3D
      </button>
      {p.cameraMode === 'free' && (
        <button type="button" aria-label="Reset to north" title="Reset to north" className={`${btn} ${off}`} onClick={p.onResetNorth}>
          <svg viewBox="0 0 24 24" width="24" height="24" style={{ transform: `rotate(${-p.bearing}deg)` }} aria-hidden>
            <path d="M12 3l3.5 9h-7z" fill="var(--ui-primary)" />
            <path d="M12 21l-3.5-9h7z" fill="var(--ui-muted)" />
          </svg>
        </button>
      )}
      {p.children}
    </div>
    </div>
  );
}
