// PickStart.tsx — a shared link (/to/:roomId): the destination is known; find out where you are.
import { forwardRef } from 'react';
import type { Room } from '@campus-nav/core';
import Sheet, { iconButton, primaryButton } from '../components/Sheet';
import { RoomSearch, StarIcon } from '../components/RoomList';
import { useSearchSheet } from '../hooks/useSearchSheet';
import { ShareIcon } from './icons';
import { roomTitle } from '../data/floor';

interface Props {
  destination: Room;
  rooms: Room[];
  favourite: boolean;
  onToggleFavourite: () => void;
  onShare: () => void;
  onReport?: () => void; // "Report wrong info" about this room (when the campus turned it on)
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
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ui-primary)]">Going to</p>
          <p className="truncate text-lg font-bold">{roomTitle(p.destination)}</p>
        </div>
        <button type="button" className={iconButton} aria-label={p.favourite ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={p.favourite} onClick={p.onToggleFavourite}>
          <StarIcon filled={p.favourite} />
        </button>
        <button type="button" className={iconButton} aria-label="Share this destination" onClick={p.onShare}>
          <ShareIcon />
        </button>
      </div>

      <button type="button" onClick={p.onScan} className={`shrink-0 ${primaryButton}`}>
        Scan the nearest sticker
      </button>
      <p className="mb-2 mt-4 shrink-0 text-sm text-[var(--ui-muted)]">No sticker nearby? Pick the room you’re next to:</p>
      </>
      )}
      <RoomSearch sheet={search} rooms={p.rooms.filter((r) => r.id !== p.destination.id)} placeholder="Room you're next to" onPick={p.onPickStart} />
      {p.onReport && !search.expanded && (
        <button type="button" onClick={p.onReport} className="mt-2 min-h-10 shrink-0 self-center text-sm font-semibold text-[var(--ui-primary)]">
          Something wrong about this room? Report it
        </button>
      )}
    </Sheet>
  );
});

export default PickStart;
