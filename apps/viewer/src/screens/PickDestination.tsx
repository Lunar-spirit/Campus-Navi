// PickDestination.tsx — "Where to?": search, visitor shortcuts, favourites and recents.
// Shown after scanning a sticker (with "you are here") or when opening the app with no link.
import { forwardRef } from 'react';
import type { Preset, Room } from '@campus-nav/core';
import Sheet, { primaryButton, secondaryButton } from '../components/Sheet';
import { RoomRow, RoomSearch } from '../components/RoomList';

interface Props {
  rooms: Room[];
  presets: Preset[];
  hereLabel: string | null; // the scanned sticker's place, or null if we don't know where you are
  favourites: string[];
  recents: string[];
  onPick: (room: Room) => void;
  onPreset: (preset: Preset) => void;
  onToggleFavourite: (room: Room) => void;
  onScan: () => void;
  offlineReady: boolean; // the app and map work without a connection now
  links?: Array<{ label: string; onClick: () => void }>; // student features: timetable, exam seat, report
}

/** "✓ Offline-ready": this phone can open the app and the map with no signal. */
export function OfflineBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--ui-success-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--ui-success-text)]" title="This map now works without signal or in airplane mode" data-testid="offline-ready">
      ✓ Offline-ready
    </span>
  );
}

const PickDestination = forwardRef<HTMLElement, Props>(function PickDestination(p, ref) {
  const byId = (ids: string[]) => ids.map((id) => p.rooms.find((r) => r.id === id)).filter((r): r is Room => !!r);
  const favouriteRooms = byId(p.favourites);
  const recentRooms = byId(p.recents).filter((r) => !p.favourites.includes(r.id));

  return (
    <Sheet ref={ref} label="Choose a destination" tall>
      {p.hereLabel ? (
        <div className="mb-3 flex shrink-0 items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary-soft)] p-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--ui-primary)] text-[var(--ui-primary-text)]" aria-hidden>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-[var(--ui-primary)]">
              You are here {p.offlineReady && <OfflineBadge />}
            </p>
            <p className="line-clamp-2 font-semibold leading-snug">{p.hereLabel}</p>
          </div>
        </div>
      ) : (
        <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
          <h1 className="text-xl font-bold">Where do you want to go?</h1>
          {p.offlineReady && <OfflineBadge />}
        </div>
      )}

      <RoomSearch rooms={p.rooms} placeholder="Search a room, name or number" onPick={p.onPick} favourites={p.favourites} onToggleFavourite={p.onToggleFavourite}>
        <div className="flex flex-wrap gap-2 py-1" role="group" aria-label="Quick destinations">
          {p.presets.map((preset) => (
            <button key={preset.id} type="button" onClick={() => p.onPreset(preset)} className="min-h-10 rounded-full border border-[var(--ui-border)] px-4 text-sm font-semibold active:bg-[var(--ui-surface)]">
              {preset.label}
            </button>
          ))}
        </div>
        {favouriteRooms.length > 0 && (
          <>
            <h2 className="mt-3 px-2 text-xs font-semibold uppercase tracking-wide text-[var(--ui-muted)]">Favourites</h2>
            <ul>
              {favouriteRooms.map((room) => (
                <RoomRow key={room.id} room={room} onPick={p.onPick} favourite onToggleFavourite={p.onToggleFavourite} />
              ))}
            </ul>
          </>
        )}
        {recentRooms.length > 0 && (
          <>
            <h2 className="mt-3 px-2 text-xs font-semibold uppercase tracking-wide text-[var(--ui-muted)]">Recent</h2>
            <ul>
              {recentRooms.map((room) => (
                <RoomRow key={room.id} room={room} onPick={p.onPick} favourite={false} onToggleFavourite={p.onToggleFavourite} />
              ))}
            </ul>
          </>
        )}
      </RoomSearch>

      <button type="button" onClick={p.onScan} className={`mt-3 shrink-0 ${p.hereLabel ? secondaryButton : primaryButton}`}>
        {p.hereLabel ? 'Scan a different sticker' : 'Scan a sticker to start'}
      </button>
      {!!p.links?.length && (
        <nav className="mt-2 flex shrink-0 flex-wrap justify-center gap-x-5 gap-y-1" aria-label="Student">
          {p.links.map((l) => (
            <button key={l.label} type="button" onClick={l.onClick} className="min-h-10 text-sm font-semibold text-[var(--ui-primary)] underline-offset-2 active:underline">
              {l.label}
            </button>
          ))}
        </nav>
      )}
    </Sheet>
  );
});

export default PickDestination;
