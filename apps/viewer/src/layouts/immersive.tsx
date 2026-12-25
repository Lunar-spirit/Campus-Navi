// immersive.tsx — the Immersive layout: the 3D map fills the screen; the search or the directions are one small
// card floating over it, with the goal at the top like in a game. The rest is behind More.
import { DestinationSearch, QuickChips } from '../components/DestinationSearch';
import { Controls, Detour, Instruction, Progress } from '../components/navParts';
import Sheet, { iconButton } from '../components/Sheet';
import { useInterface } from '../data/viewerInterface';
import { useSearchSheet } from '../hooks/useSearchSheet';
import { useSheetOpen } from '../hooks/useSheetOpen';
import { FlagIcon, ScanIcon } from '../screens/icons';
import { greeting } from '@campus-nav/core';
import type { DirectionsProps, HomeProps, LayoutModule, MapPieces as Pieces } from './types';

const GOAL_PX = 56; // the goal's row at the top, while walking

function Home(p: HomeProps) {
  const search = useSearchSheet();
  const open = useSheetOpen();
  const { hero } = useInterface().effects;
  return (
    <Sheet ref={p.sheetRef} label="Choose a destination" floating resizable search={search.expanded ? 'expanded' : 'collapsed'}>
      {!search.expanded && (
        <div className="mb-2 flex shrink-0 items-center gap-2">
          <h1 className="min-w-0 flex-1 font-bold leading-snug">
            {p.hereLabel ? (
              <>
                <span className="block text-sm font-semibold text-[var(--ui-muted)]">You are here</span>
                <span className="line-clamp-2">{p.hereLabel}</span>
              </>
            ) : (
              <>
                {hero && (
                  <span className="block text-sm font-semibold text-[var(--ui-primary)]" data-testid="greeting">
                    {greeting(new Date())}
                    <span className="sr-only">. </span>
                  </span>
                )}
                Where do you want to go?
              </>
            )}
          </h1>
          <button type="button" className={`${iconButton} bg-[var(--ui-primary)] !text-[var(--ui-primary-text)]`} onClick={p.onScan} aria-label={p.hereLabel ? 'Scan a different sticker' : 'Scan a sticker to start'} title="Scan a sticker">
            <ScanIcon />
          </button>
        </div>
      )}
      <DestinationSearch {...p} search={search}>
        {open && <QuickChips {...p} />}
      </DestinationSearch>
    </Sheet>
  );
}

function Directions({ sheetRef, ...p }: DirectionsProps) {
  const { show } = useInterface();
  const open = useSheetOpen();
  return (
    <>
      <div className="pointer-events-none absolute left-3 right-[calc(var(--control)+1.5rem)] top-3 z-[1000]">
        <p className="hud map-chrome inline-flex h-11 max-w-full items-center gap-2 rounded-full px-4 text-sm font-semibold text-[var(--ui-text)] shadow-[var(--ui-shadow)]" data-testid="goal">
          <span className="text-[var(--ui-primary)] [&_svg]:h-[18px] [&_svg]:w-[18px]" aria-hidden>
            <FlagIcon />
          </span>
          <span className="sr-only">Going to </span>
          <span className="truncate" data-destination>
            {p.destinationName}
          </span>
        </p>
      </div>
      <Sheet ref={sheetRef} label="Directions" floating resizable>
        <div className="grid gap-[var(--gap)]">
          <Detour {...p} />
          <Instruction {...p} />
          {open && show.progressBar && !p.ui.arrived && <Progress {...p} />}
          <Controls {...p} />
        </div>
      </Sheet>
    </>
  );
}

function MapPieces(p: Pieces) {
  const walking = p.view !== null;
  return (
    <>
      <div className="immersive-haze pointer-events-none absolute inset-0 z-[400]" aria-hidden />
      <div className="fades absolute right-3 z-[1000]" style={{ top: p.top }}>
        <div className="map-chrome flex flex-col items-end gap-2">
          {p.more}
          {p.compass}
        </div>
      </div>
      <div className="fades absolute left-3 z-[1000]" style={{ top: p.top + (walking ? GOAL_PX : 0) }}>
        <div className="map-chrome">{p.floorChip}</div>
      </div>
      <div className="pointer-events-none absolute inset-x-3 z-[999] flex items-end justify-between" style={{ bottom: p.bottom + 12 }}>
        <div>{p.scaleBar}</div>
        <div>{!p.following && p.view}</div>
      </div>
    </>
  );
}

const immersive: LayoutModule = { more: new Set(['notices', 'mode', 'steps', 'gps', 'lost', 'overview']), Home, Directions, MapPieces };
export default immersive;
