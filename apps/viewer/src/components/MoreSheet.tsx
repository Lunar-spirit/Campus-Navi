// MoreSheet.tsx — everything used now and then, behind the one More button: this trip (share, favourite, voice,
// step-free), how the map turns, the campus's extras, and whatever the layout doesn't put on the screen itself.
import type { ReactNode } from 'react';
import type { CameraMode } from '../map/MapView';
import { ORIENTATION_ICONS } from '../screens/icons';
import Dialog from './Dialog';

export interface MoreItem {
  id: string;
  label: string;
  icon: ReactNode;
  onClick: () => void;
  on?: boolean; // a switch, and whether it is on (the sheet stays open)
  hint?: string;
}

export interface MoreProps {
  onClose: () => void;
  top?: ReactNode; // today's notices, where the layout doesn't show them
  trip: { title: string; items: MoreItem[] } | null;
  steps?: ReactNode;
  mode?: ReactNode;
  floors?: ReactNode;
  view: MoreItem[];
  orientation: { mode: CameraMode; facing: boolean; note: string | null; onChange: (mode: CameraMode) => void };
  campus: MoreItem[];
}

const ORIENTATIONS: Array<{ id: CameraMode; short: string; label: string }> = [
  { id: 'facing', short: 'Facing', label: 'Facing: map turns with your phone' },
  { id: 'heading', short: 'Route up', label: 'Route up' },
  { id: 'north', short: 'North up', label: 'North up' },
  { id: 'free', short: 'Free', label: 'Free rotate and tilt' },
];

export default function MoreSheet(p: MoreProps) {
  const tiles = (items: MoreItem[]) => (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
      {items.map((i) => (
        <button
          key={i.id}
          type="button"
          aria-pressed={i.on}
          title={i.hint}
          onClick={() => {
            if (i.on === undefined) p.onClose();
            i.onClick();
          }}
          className={`flex min-h-[var(--row)] items-center gap-3 rounded-[var(--ui-button-radius)] border px-3 py-1 text-left text-sm font-semibold ${i.on ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : 'border-[var(--ui-border)] active:bg-[var(--ui-surface)]'}`}
          data-testid={`more-${i.id}`}
        >
          {i.icon}
          <span className="min-w-0">{i.label}</span>
        </button>
      ))}
    </div>
  );
  const part = (title: string, body: ReactNode) => (
    <section className="grid gap-2" aria-label={title}>
      <h3 className="truncate text-sm font-semibold text-[var(--ui-muted)]">{title}</h3>
      {body}
    </section>
  );
  return (
    <Dialog title="More" onClose={p.onClose} testId="more-sheet">
      <div className="grid gap-4">
        {p.top}
        {p.trip && p.trip.items.length > 0 && part(p.trip.title, tiles(p.trip.items))}
        {p.mode && part('How to follow the route', p.mode)}
        {p.steps && part('All steps', p.steps)}
        {p.floors && part('Floors', p.floors)}
        {part(
          'Map',
          <>
            {p.view.length > 0 && tiles(p.view)}
            <div className="flex rounded-[var(--ui-button-radius)] bg-[var(--ui-surface)] p-1" role="radiogroup" aria-label="Map orientation">
              {ORIENTATIONS.filter((o) => o.id !== 'facing' || p.orientation.facing).map((o) => {
                const active = p.orientation.mode === o.id;
                return (
                  <button
                    key={o.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={o.label}
                    title={o.label}
                    className={`grid min-h-14 flex-1 place-items-center content-center gap-0.5 rounded-[calc(var(--ui-button-radius)-4px)] text-xs font-semibold ${active ? 'bg-[var(--ui-sheet)] text-[var(--ui-primary)] shadow' : 'text-[var(--ui-muted)]'}`}
                    onClick={() => p.orientation.onChange(o.id)}
                  >
                    {ORIENTATION_ICONS[o.id]}
                    {o.short}
                  </button>
                );
              })}
            </div>
            {p.orientation.note && <p className="text-sm text-[var(--ui-muted)]">{p.orientation.note}</p>}
          </>,
        )}
        {p.campus.length > 0 && part('Campus and settings', tiles(p.campus))}
      </div>
    </Dialog>
  );
}
