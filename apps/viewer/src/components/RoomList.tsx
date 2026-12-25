// RoomList.tsx — the search box and room rows used when picking a destination or a start.
import { useEffect, useMemo, useState } from 'react';
import { searchRooms, type Room } from '@campus-nav/core';
import { iconButton } from './Sheet';
import type { SearchSheet } from '../hooks/useSearchSheet';
import { roomPlace, roomFloor, shortTitle } from '../data/floor';
import { logEvent } from '../data/events';

const FAILED_SEARCH_WAIT_MS = 1500; // a search that still finds nothing after this pause counts as failed
const failedTerms = new Set<string>(); // each failed term once per visit

export function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
      <path
        d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"
        fill={filled ? 'var(--ui-warning-text)' : 'none'}
        stroke={filled ? 'var(--ui-warning-text)' : 'currentColor'}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function RoomRow({ room, onPick, favourite, onToggleFavourite, hint }: {
  room: Room;
  onPick: (room: Room) => void;
  favourite?: boolean;
  onToggleFavourite?: (room: Room) => void;
  hint?: string;
}) {
  return (
    <li className="flex items-center gap-1">
      <button type="button" onClick={() => onPick(room)} className="flex min-h-12 flex-1 items-center gap-3 rounded-[var(--ui-button-radius)] px-2 text-left active:bg-[var(--ui-surface)]">
        <span className="grid h-9 min-w-9 shrink-0 place-items-center rounded-full bg-[var(--ui-primary-soft)] px-1.5 text-xs font-bold text-[var(--ui-primary)]">{room.label}</span>
        <span className="min-w-0">
          <span className="block truncate font-semibold">{room.name ?? `Room ${room.label}`}</span>
          {(hint || roomPlace(room)) && <span className="block truncate text-xs text-[var(--ui-muted)]">{[roomPlace(room), hint].filter(Boolean).join(' · ')}</span>}
        </span>
      </button>
      {onToggleFavourite && (
        <button type="button" className={iconButton} aria-label={favourite ? `Remove ${shortTitle(room)} from favourites` : `Add ${shortTitle(room)} to favourites`} aria-pressed={favourite} onClick={() => onToggleFavourite(room)}>
          <StarIcon filled={!!favourite} />
        </button>
      )}
    </li>
  );
}

/** Search box + live results. Collapsed: the box and `children`. Expanded: results, or `suggestions` while the box is empty. */
export function RoomSearch({ sheet, rooms, placeholder, onPick, favourites, onToggleFavourite, suggestions, children }: {
  sheet: SearchSheet;
  rooms: Room[];
  placeholder: string;
  onPick: (room: Room) => void;
  favourites?: string[];
  onToggleFavourite?: (room: Room) => void;
  suggestions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchRooms(rooms, query), [rooms, query]);
  // Anonymous: a search that found nothing (the words only, cleaned), or the room a search led to.
  const nothing = query.trim().length >= 2 && results.length === 0;
  useEffect(() => {
    if (!nothing) return;
    const term = query.trim().toLowerCase().replace(/\s+/g, ' ');
    const t = setTimeout(() => {
      if (failedTerms.has(term)) return;
      failedTerms.add(term);
      logEvent({ kind: 'search_fail', term });
    }, FAILED_SEARCH_WAIT_MS);
    return () => clearTimeout(t);
  }, [nothing, query]);
  const pickFound = (room: Room) => {
    logEvent({ kind: 'search', room: room.id, floor: roomFloor.get(room.id) });
    onPick(room);
  };
  return (
    <div className={sheet.expanded ? 'flex min-h-0 flex-1 flex-col' : 'flex shrink-0 flex-col'}>
      <div className="flex shrink-0 items-center gap-1">
      <label className="relative block min-w-0 flex-1">
        <span className="sr-only">{placeholder}</span>
        <svg viewBox="0 0 24 24" width="20" height="20" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ui-muted)]" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
        </svg>
        <input
          ref={sheet.inputRef}
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            sheet.expand();
          }}
          onFocus={sheet.expand}
          onClick={sheet.expand}
          placeholder={placeholder}
          enterKeyHint="search"
          autoComplete="off"
          className="min-h-12 w-full rounded-[var(--ui-button-radius)] border border-[var(--ui-border)] bg-[var(--ui-surface)] pl-10 pr-3 text-base text-[var(--ui-text)] outline-none focus:border-[var(--ui-primary)]"
        />
      </label>
      {sheet.expanded && (
        <button type="button" className={iconButton} aria-label="Close search" onClick={sheet.collapse}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      )}
      </div>
      {!sheet.expanded && children}
      {sheet.expanded && (
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {query.trim() === '' ? (
          suggestions
        ) : results.length === 0 ? (
          <p className="px-2 py-4 text-sm text-[var(--ui-muted)]">No rooms match “{query}”. Try a room number or another name.</p>
        ) : (
          <ul aria-label="Search results">
            {results.map((r) => (
              <RoomRow
                key={r.room.id}
                room={r.room}
                onPick={pickFound}
                favourite={favourites?.includes(r.room.id)}
                onToggleFavourite={onToggleFavourite}
                hint={r.matched !== r.room.label && r.matched !== r.room.name ? `also “${r.matched}”` : undefined}
              />
            ))}
          </ul>
        )}
      </div>
      )}
    </div>
  );
}
