// FloorPicker.tsx — the floor the map shows. FloorChip: one small chip on the map that opens the list;
// FloorList: a building's floors, top to bottom, and "Outside" (outdoors: one button per building).
import { useState } from 'react';
import { OUTDOOR_ID, type Campus } from '@campus-nav/core';
import { useInterface } from '../data/viewerInterface';
import { ChevronIcon, OutsideIcon } from '../screens/icons';
import { roundButton } from './MapButtons';

export interface FloorProps {
  campus: Campus;
  shownFloorId: string;
  youFloorId: string | null; // where "you" are (a dot on that button)
  onPick: (floorId: string) => void;
}

/** "Floor 2" → "2", "Ground floor" → "G", "Basement" → "B"; otherwise the first 3 letters. */
export function shortFloorLabel(label: string): string {
  const n = /(-?\d+)\s*$/.exec(label) ?? /^\s*(-?\d+)/.exec(label);
  if (n) return n[1];
  const w = label.trim();
  if (/^ground/i.test(w)) return 'G';
  if (/^basement/i.test(w)) return 'B';
  if (/^(lower|upper) ground/i.test(w)) return w[0].toUpperCase() + 'G';
  return w.slice(0, 3);
}

function useFloors({ campus, shownFloorId, youFloorId }: FloorProps) {
  const shown = campus.info.get(shownFloorId);
  const you = campus.info.get(youFloorId ?? '');
  const floors = shown?.outdoor
    ? campus.manifest.buildings.flatMap((b) => {
        const ground = campus.order.find((id) => campus.info.get(id)?.buildingId === b.id);
        return ground ? [{ id: ground, text: b.name, label: `Go inside ${b.name}`, on: false, here: you?.buildingId === b.id }] : [];
      })
    : campus.order
        .filter((id) => campus.info.get(id)?.buildingId === shown?.buildingId)
        .reverse()
        .map((id) => ({ id, text: campus.info.get(id)!.label, label: campus.info.get(id)!.label, on: id === shownFloorId, here: id === youFloorId }));
  const outdoor = campus.info.has(OUTDOOR_ID) ? { on: !!shown?.outdoor, here: youFloorId === OUTDOOR_ID } : null;
  return { shown, floors, outdoor };
}

const Here = () => <span className="h-3 w-3 shrink-0 rounded-full border-2 border-[var(--ui-sheet)] bg-[var(--marker-color)]" role="img" aria-label="you are here" />;

/** Every floor to choose from. `floating`: under the chip on the map; otherwise wrapped in a panel (More). */
export function FloorList({ floating, ...p }: FloorProps & { floating?: boolean }) {
  const { floors, outdoor } = useFloors(p);
  const item = (active: boolean) =>
    floating
      ? `${roundButton(active)} grid-flow-col gap-2 px-4 text-sm font-semibold`
      : `flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold ${active ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : 'border-[var(--ui-border)]'}`;
  return (
    <div className={floating ? 'flex flex-col items-start gap-2' : 'flex flex-wrap gap-2'} data-testid="floor-list">
      {floors.map((f) => (
        <button key={f.id} type="button" aria-label={f.label} aria-pressed={f.on} className={item(f.on)} onClick={() => p.onPick(f.id)}>
          {f.text}
          {f.here && <Here />}
        </button>
      ))}
      {outdoor && (
        <button type="button" aria-label="Outside" aria-pressed={outdoor.on} className={item(outdoor.on)} onClick={() => p.onPick(OUTDOOR_ID)}>
          <OutsideIcon />
          Outside
          {outdoor.here && <Here />}
        </button>
      )}
    </div>
  );
}

export default function FloorChip(p: FloorProps) {
  const [open, setOpen] = useState(false);
  const icons = useInterface().buttons === 'icons';
  const { shown } = useFloors(p);
  if (p.campus.order.length < 2) return null;
  const place = shown?.outdoor ? 'Outside' : (shown?.buildingName ?? '');
  const floor = shown?.outdoor ? '' : (shown?.label ?? '');
  return (
    <nav aria-label="Floors" className="flex flex-col items-start gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-label={icons ? `${[place, floor].filter(Boolean).join(', ')}. Change floor` : undefined}
        title="Change floor"
        className={`${roundButton()} grid-flow-col gap-1.5 px-4`}
        onClick={() => setOpen((v) => !v)}
        data-testid="floor-chip"
      >
        {icons ? (
          <span className="text-sm font-bold">{shown?.outdoor ? <OutsideIcon /> : shortFloorLabel(floor)}</span>
        ) : (
          <span className="grid max-w-36 text-left leading-tight">
            {floor && <span className="truncate text-sm font-semibold">{floor} </span>}
            <span className={`truncate ${floor ? 'text-xs text-[var(--ui-muted)]' : 'text-sm font-semibold'}`} data-testid="shown-floor">
              {place}
            </span>
            <span className="sr-only">. Change floor</span>
          </span>
        )}
        <ChevronIcon up={open} />
      </button>
      {open && (
        <FloorList
          {...p}
          floating
          onPick={(id) => {
            setOpen(false);
            p.onPick(id);
          }}
        />
      )}
    </nav>
  );
}
