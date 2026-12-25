// DestinationSearch.tsx — "Where to?", shared by every layout: the search with favourites and recents, the row of
// quick chips and the "You are here" card. The campus can hide the chips, and recents with favourites.
import type { ReactNode } from 'react';
import { greeting, type Room } from '@campus-nav/core';
import { shortTitle } from '../data/floor';
import { useInterface } from '../data/viewerInterface';
import type { SearchSheet } from '../hooks/useSearchSheet';
import type { HomeProps } from '../layouts/types';
import { GpsIcon, StarIcon } from '../screens/icons';
import { RoomRow, RoomSearch } from './RoomList';
import { chipButton } from './Sheet';

const byId = (rooms: Room[], ids: string[]) => ids.map((id) => rooms.find((r) => r.id === id)).filter((r): r is Room => !!r);

/** "✓ Offline-ready": this phone can open the app and the map with no signal. */
export function OfflineBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--ui-success-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--ui-success-text)]" title="This map now works without signal or in airplane mode" data-testid="offline-ready">
      ✓ Offline-ready
    </span>
  );
}

export function HereCard({ hereLabel, offlineReady }: Pick<HomeProps, 'hereLabel' | 'offlineReady'>) {
  const { hero } = useInterface().effects;
  if (!hereLabel)
    return (
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
        <h1 className="text-xl font-bold">
          {hero && (
            <span className="block text-sm font-semibold text-[var(--ui-primary)]" data-testid="greeting">
              {greeting(new Date())}
              <span className="sr-only">. </span>
            </span>
          )}
          Where do you want to go?
        </h1>
        {offlineReady && <OfflineBadge />}
      </div>
    );
  return (
    <div className="mb-3 flex shrink-0 items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]" aria-hidden>
        <GpsIcon />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center justify-between gap-2 text-sm text-[var(--ui-muted)]">
          You are here {offlineReady && <OfflineBadge />}
        </p>
        <p className="line-clamp-2 font-semibold leading-snug">{hereLabel}</p>
      </div>
    </div>
  );
}

const Chips = ({ p, favourites, className }: { p: HomeProps; favourites: Room[]; className: string }) => (
  <div className={className} role="group" aria-label="Quick destinations">
    {favourites.map((room) => (
      <button key={room.id} type="button" onClick={() => p.onPick(room)} className={`${chipButton} inline-flex items-center gap-1.5`}>
        <span className="text-[var(--ui-primary)] [&_svg]:h-4 [&_svg]:w-4" aria-hidden>
          <StarIcon filled />
        </span>
        {shortTitle(room)}
      </button>
    ))}
    {p.presets.map((preset) => (
      <button key={preset.id} type="button" onClick={() => p.onPreset(preset)} className={chipButton}>
        {preset.label}
      </button>
    ))}
  </div>
);

/** One row that scrolls sideways, so the sheet stays low and the map large. */
export function QuickChips(p: HomeProps) {
  const { show } = useInterface();
  if (!show.quickChips) return null;
  return <Chips p={p} favourites={show.recents ? byId(p.rooms, p.favourites) : []} className="springs -mx-[var(--pad)] mt-[var(--gap)] flex shrink-0 gap-2 overflow-x-auto px-[var(--pad)] [scrollbar-width:none]" />;
}

export function DestinationSearch({ search, children, placeholder, ...p }: HomeProps & { search: SearchSheet; children?: ReactNode; placeholder?: string }) {
  const { show } = useInterface();
  const favourites = show.recents ? byId(p.rooms, p.favourites) : [];
  const recents = show.recents ? byId(p.rooms, p.recents).filter((r) => !p.favourites.includes(r.id)) : [];
  const onToggleFavourite = show.recents ? p.onToggleFavourite : undefined;
  const list = (title: string, rooms: Room[], favourite: boolean) =>
    rooms.length > 0 && (
      <>
        <h2 className="mt-3 px-2 text-sm font-semibold text-[var(--ui-muted)]">{title}</h2>
        <ul>
          {rooms.map((room) => (
            <RoomRow key={room.id} room={room} onPick={p.onPick} favourite={favourite} onToggleFavourite={onToggleFavourite} />
          ))}
        </ul>
      </>
    );
  return (
    <RoomSearch
      rooms={p.rooms}
      placeholder={placeholder ?? 'Search a room, name or number'}
      onPick={p.onPick}
      favourites={p.favourites}
      onToggleFavourite={onToggleFavourite}
      sheet={search}
      suggestions={
        <>
          {show.quickChips && <Chips p={p} favourites={[]} className="flex flex-wrap gap-2 py-1" />}
          {list('Favourites', favourites, true)}
          {list('Recent', recents, false)}
        </>
      }
    >
      {children}
    </RoomSearch>
  );
}
