// RoomList.tsx — the search box and room rows used when picking a destination or a start.
import { useEffect, useMemo, useRef, useState } from 'react';
import { searchRooms, type Room } from '@campus-nav/core';
import { iconButton } from './Sheet';
import { ChevronIcon, SearchIcon, StarIcon } from '../screens/icons';
import type { SearchSheet } from '../hooks/useSearchSheet';
import { roomPlace, roomFloor, shortTitle } from '../data/floor';
import { logEvent } from '../data/events';
import { previewRoom } from '../data/searchState';
import { useInterface } from '../data/viewerInterface';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';

const FAILED_SEARCH_WAIT_MS = 1500; // a search that still finds nothing after this pause counts as failed
const failedTerms = new Set<string>(); // each failed term once per visit

export function RoomRow({ room, onPick, favourite, onToggleFavourite, hint }: {
  room: Room;
  onPick: (room: Room) => void;
  favourite?: boolean;
  onToggleFavourite?: (room: Room) => void;
  hint?: string;
}) {
  return (
    <li className="flex items-center gap-1" data-room={room.id}>
      <button type="button" onClick={() => onPick(room)} className="flex min-h-[var(--row)] flex-1 items-center gap-3 rounded-[var(--ui-button-radius)] px-2 text-left active:bg-[var(--ui-surface)]">
        <span className="grid h-10 min-w-10 shrink-0 place-items-center rounded-full bg-[var(--ui-primary-soft)] px-1.5 text-xs font-bold text-[var(--ui-primary)]">{room.label}</span>
        <span className="min-w-0">
          <span className="block w-fit max-w-full truncate font-semibold" data-room-title>{room.name ?? `Room ${room.label}`}</span>
          {(hint || roomPlace(room)) && <span className="block truncate text-xs text-[var(--ui-muted)]">{[roomPlace(room), hint].filter(Boolean).join(' · ')}</span>}
        </span>
      </button>
      {onToggleFavourite && (
        <button type="button" className={iconButton} aria-label={favourite ? `Remove ${shortTitle(room)} from favourites` : `Add ${shortTitle(room)} to favourites`} aria-pressed={favourite} onClick={() => onToggleFavourite(room)}>
          <span className={favourite ? 'text-[var(--ui-primary)]' : ''}>
            <StarIcon filled={!!favourite} />
          </span>
        </button>
      )}
    </li>
  );
}

const PREVIEW_WAIT_MS = 140; // a result stays at the top this long before the map goes there

/** The live search preview: which result the map shows while the list is scrolled, touched or walked with the keyboard. */
function useResultPreview(sheet: SearchSheet) {
  const calm = usePrefersReducedMotion();
  const on = useInterface().effects.searchPreview && !calm;
  const list = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (!on) return { ref: list };
  const show = (li: Element | null | undefined) => {
    const id = li?.getAttribute('data-room');
    if (!id) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      list.current?.querySelectorAll('[data-shown]').forEach((x) => x.removeAttribute('data-shown'));
      list.current?.querySelector(`[data-room="${CSS.escape(id)}"]`)?.setAttribute('data-shown', '');
      previewRoom(id);
    }, PREVIEW_WAIT_MS);
  };
  return {
    ref: list,
    onScroll: () => {
      const box = list.current!;
      const { top } = box.getBoundingClientRect();
      const rows = [...box.querySelectorAll('[data-room]')];
      const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
      show(atEnd ? rows.at(-1) : rows.find((r) => r.getBoundingClientRect().bottom > top + 24));
    },
    // A finger moving over the results puts the keyboard away; a list too short to scroll follows the finger.
    onTouchMove: (e: React.TouchEvent) => {
      sheet.browse();
      const box = list.current!;
      if (box.scrollHeight <= box.clientHeight + 2) show(document.elementFromPoint(e.touches[0].clientX, e.touches[0].clientY)?.closest('[data-room]'));
    },
    onWheel: sheet.browse,
    onFocus: (e: React.FocusEvent) => {
      if (!(e.target as Element).matches(':focus-visible')) return;
      sheet.browse();
      show((e.target as Element).closest('[data-room]'));
    },
  };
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
  const preview = useResultPreview(sheet);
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
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ui-muted)]">
          <SearchIcon />
        </span>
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
          className="min-h-[var(--row)] w-full rounded-[var(--ui-button-radius)] border border-[var(--ui-border)] bg-[var(--ui-surface)] pl-10 pr-3 text-base text-[var(--ui-text)] outline-none focus:border-[var(--ui-primary)]"
        />
      </label>
      {sheet.expanded && (
        <button type="button" className={iconButton} aria-label="Close search" onClick={sheet.collapse}>
          <ChevronIcon />
        </button>
      )}
      </div>
      {!sheet.expanded && children}
      {sheet.expanded && (
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain" {...preview}>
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
