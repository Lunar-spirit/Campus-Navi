// FloorPicker.tsx — switch the floor (or outdoors) the map shows. Inside a building: its floors, top
// to bottom, and "Outside". Outdoors: one button per building (its ground floor).
import { OUTDOOR_ID, type Campus } from '@campus-nav/core';

interface Props {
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

/** A building's short name: initials of its words ("Science Block" → "SB"). */
function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 3).toUpperCase() : name.slice(0, 3);
}

const btn = 'relative grid h-11 w-11 place-items-center rounded-full text-sm font-bold shadow-[var(--ui-shadow)] transition-colors';
const on = 'bg-[var(--ui-primary)] text-[var(--ui-primary-text)]';
const off = 'bg-[var(--ui-sheet)] text-[var(--ui-text)] active:bg-[var(--ui-surface)]';

export default function FloorPicker({ campus, shownFloorId, youFloorId, onPick }: Props) {
  if (campus.order.length < 2) return null;
  const shown = campus.info.get(shownFloorId);
  const youDot = (id: string, buildingId?: string) =>
    (youFloorId === id || (buildingId && campus.info.get(youFloorId ?? '')?.buildingId === buildingId)) && (
      <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-[var(--ui-sheet)] bg-[var(--marker-color,var(--ui-primary))]" aria-label="you are here" />
    );
  const hasOutdoor = campus.info.has(OUTDOOR_ID);

  let buttons: Array<{ id: string; text: string; label: string; buildingId?: string }>;
  if (shown?.outdoor) {
    buttons = campus.manifest.buildings
      .map((b) => {
        const ground = campus.order.find((id) => campus.info.get(id)?.buildingId === b.id);
        return ground ? { id: ground, text: initials(b.name), label: `Go inside ${b.name}`, buildingId: b.id } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
  } else {
    buttons = campus.order
      .filter((id) => campus.info.get(id)?.buildingId === shown?.buildingId)
      .reverse()
      .map((id) => ({ id, text: shortFloorLabel(campus.info.get(id)!.label), label: campus.info.get(id)!.label }));
  }

  return (
    <nav aria-label="Floors" className="flex flex-col items-center gap-2">
      <span className="max-w-20 truncate rounded-full bg-[var(--ui-sheet)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ui-muted)] shadow-[var(--ui-shadow)]" data-testid="shown-floor">
        {shown?.outdoor ? 'Outside' : shown?.buildingName}
      </span>
      {buttons.map((b) => (
        <button
          key={b.id}
          type="button"
          aria-label={b.label}
          title={b.label}
          aria-pressed={!shown?.outdoor && b.id === shownFloorId}
          className={`${btn} ${!shown?.outdoor && b.id === shownFloorId ? on : off}`}
          onClick={() => onPick(b.id)}
        >
          {b.text}
          {youDot(b.id, b.buildingId)}
        </button>
      ))}
      {hasOutdoor && (
        <button type="button" aria-label="Outside" title="Outside" aria-pressed={!!shown?.outdoor} className={`${btn} ${shown?.outdoor ? on : off}`} onClick={() => onPick(OUTDOOR_ID)}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 3l5 8h-3l4 6H6l4-6H7z" />
            <path d="M12 17v4" />
          </svg>
          {youDot(OUTDOOR_ID)}
        </button>
      )}
    </nav>
  );
}
