// dashboard.tsx — the Dashboard layout: the home sheet is a set of cards (my next class, today, quick places,
// recents) under the search. Directions and map buttons are the Classic ones.
import { useState, type ReactNode } from 'react';
import type { Room } from '@campus-nav/core';
import { DestinationSearch, HereCard } from '../components/DestinationSearch';
import Notices, { hasNotices } from '../components/Notices';
import { RoomRow } from '../components/RoomList';
import Sheet, { primaryButton, secondaryButton } from '../components/Sheet';
import { shortTitle } from '../data/floor';
import { useInterface } from '../data/viewerInterface';
import { useSearchSheet } from '../hooks/useSearchSheet';
import { useSheetOpen } from '../hooks/useSheetOpen';
import { CalendarIcon, ChevronIcon, ClockIcon, GpsIcon, HistoryIcon, StarIcon } from '../screens/icons';
import { Directions, MapPieces } from './classic';
import type { HomeProps, LayoutModule } from './types';

const RECENTS = 3;
const TILES = 6;

function Card({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-[var(--ui-button-radius)] border border-[var(--ui-border)] p-3" aria-label={title}>
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--ui-muted)] [&_svg]:h-4 [&_svg]:w-4">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

function NextClass({ next }: { next: NonNullable<HomeProps['nextClass']> }) {
  return (
    <button type="button" onClick={next.onOpen} className="flex w-full items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary)] p-3 text-left text-[var(--ui-primary-text)] active:brightness-90" data-testid="card-next-class">
      <ClockIcon />
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{next.when}</span>
        <span className="block truncate font-bold">{next.title}</span>
        {next.place && <span className="block truncate text-sm">{next.place}</span>}
      </span>
      <span className="-rotate-90" aria-hidden>
        <ChevronIcon />
      </span>
    </button>
  );
}

function Home(p: HomeProps) {
  const search = useSearchSheet();
  const open = useSheetOpen();
  const { show } = useInterface();
  const byId = (ids: string[]) => ids.map((id) => p.rooms.find((r) => r.id === id)).filter((r): r is Room => !!r);
  const favourites = show.recents ? byId(p.favourites) : [];
  const recents = show.recents ? byId(p.recents).slice(0, RECENTS) : [];
  const tiles = [
    ...favourites.map((r) => ({ id: r.id, label: shortTitle(r), icon: <StarIcon filled />, onClick: () => p.onPick(r) })),
    ...p.presets.map((x) => ({ id: x.id, label: x.label, icon: <GpsIcon />, onClick: () => p.onPreset(x) })),
  ];
  const [all, setAll] = useState(false);
  const shown = all ? tiles : tiles.slice(0, TILES);
  return (
    <Sheet ref={p.sheetRef} label="Choose a destination" tall resizable search={search.expanded ? 'expanded' : 'collapsed'}>
      {!search.expanded && <HereCard hereLabel={p.hereLabel} offlineReady={p.offlineReady} />}
      <DestinationSearch {...p} search={search} />
      {!search.expanded && open && (
        <div className="springs mt-[var(--gap)] grid shrink-0 gap-[var(--gap)]" data-testid="dashboard-cards">
          {p.nextClass && <NextClass next={p.nextClass} />}
          {hasNotices(p) && (
            <Card title="Today" icon={<CalendarIcon />}>
              <Notices {...p} />
            </Card>
          )}
          {show.quickChips && tiles.length > 0 && (
            <Card title="Quick places" icon={<GpsIcon />}>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Quick destinations">
                {shown.map((t) => (
                  <button key={t.id} type="button" onClick={t.onClick} className="flex min-h-[var(--row)] items-center gap-2 rounded-[var(--ui-button-radius)] bg-[var(--ui-surface)] px-3 py-1 text-left text-sm font-semibold active:brightness-95">
                    <span className="text-[var(--ui-primary)] [&_svg]:h-[18px] [&_svg]:w-[18px]" aria-hidden>
                      {t.icon}
                    </span>
                    <span className="line-clamp-2 min-w-0 leading-tight">{t.label}</span>
                  </button>
                ))}
              </div>
              {tiles.length > TILES && (
                <button type="button" className="mt-1 min-h-11 w-full text-sm font-semibold text-[var(--ui-primary)]" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                  {all ? 'Show fewer' : `Show all ${tiles.length}`}
                </button>
              )}
            </Card>
          )}
          {recents.length > 0 && (
            <Card title="Recent" icon={<HistoryIcon />}>
              <ul className="-mx-2">
                {recents.map((r) => (
                  <RoomRow key={r.id} room={r} onPick={p.onPick} favourite={p.favourites.includes(r.id)} onToggleFavourite={p.onToggleFavourite} />
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
      {!search.expanded && (
        <button type="button" onClick={p.onScan} className={`mt-[var(--gap)] shrink-0 ${p.hereLabel ? secondaryButton : primaryButton}`}>
          {p.hereLabel ? 'Scan a different sticker' : 'Scan a sticker to start'}
        </button>
      )}
    </Sheet>
  );
}

const dashboard: LayoutModule = { more: new Set(), Home, Directions, MapPieces };
export default dashboard;
