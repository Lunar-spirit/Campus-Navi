// PickStart.tsx — a shared link (/to/:roomId): the destination is known; find out where you are.
import { forwardRef } from 'react';
import type { Room } from '@campus-nav/core';
import Sheet, { iconButton, primaryButton } from '../components/Sheet';
import { RoomSearch } from '../components/RoomList';
import { useSearchSheet } from '../hooks/useSearchSheet';
import { ShareIcon, StarIcon } from './icons';
import { roomTitle } from '../data/floor';

interface Props {
  destination: Room;
  rooms: Room[];
  favourite: boolean;
  onToggleFavourite?: () => void; // missing: the campus hides favourites
  onShare?: () => void; // missing: the campus hides sharing
  onScan: () => void;
  onPickStart: (room: Room) => void;
}

const PickStart = forwardRef<HTMLElement, Props>(function PickStart(p, ref) {
  const search = useSearchSheet();
  return (
    <Sheet ref={ref} label="Where are you?" tall search={search.expanded ? 'expanded' : 'collapsed'}>
      {!search.expanded && (
      <>
      <div className="mb-3 flex shrink-0 items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-[var(--ui-muted)]">Going to</p>
          <p className="w-fit max-w-full truncate text-xl font-bold" data-destination>{roomTitle(p.destination)}</p>
        </div>
        {p.onToggleFavourite && <button type="button" className={iconButton} aria-label={p.favourite ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={p.favourite} onClick={p.onToggleFavourite}>
          <StarIcon filled={p.favourite} />
        </button>}
        {p.onShare && <button type="button" className={iconButton} aria-label="Share this destination" onClick={p.onShare}>
          <ShareIcon />
        </button>}
      </div>

      <button type="button" onClick={p.onScan} className={`shrink-0 ${primaryButton}`}>
        Scan the nearest sticker
      </button>
      <p className="mb-2 mt-4 shrink-0 text-sm text-[var(--ui-muted)]">No sticker nearby? Pick the room you’re next to:</p>
      </>
      )}
      <RoomSearch sheet={search} rooms={p.rooms.filter((r) => r.id !== p.destination.id)} placeholder="Room you're next to" onPick={p.onPickStart} />
    </Sheet>
  );
});

export default PickStart;
