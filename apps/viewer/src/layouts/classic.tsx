// classic.tsx — the Classic layout: floor chip at the top left, More, compass and 3D at the top right, "I'm lost"
// and Overview just above the sheet, and a sheet with the search or the directions.
import { useId, useState } from 'react';
import { DestinationSearch, HereCard, QuickChips } from '../components/DestinationSearch';
import { Controls, Detour, Instruction, ModeSwitch, Progress, StepList } from '../components/navParts';
import Notices from '../components/Notices';
import Sheet, { primaryButton, secondaryButton } from '../components/Sheet';
import { useInterface } from '../data/viewerInterface';
import { useSearchSheet } from '../hooks/useSearchSheet';
import { useSheetOpen } from '../hooks/useSheetOpen';
import { NAV_MODES } from '../nav/modes';
import { ChevronIcon, MODE_ICONS } from '../screens/icons';
import type { DirectionsProps, HomeProps, LayoutModule, MapPieces as Pieces } from './types';

function Home(p: HomeProps) {
  const search = useSearchSheet();
  const open = useSheetOpen();
  return (
    <Sheet ref={p.sheetRef} label="Choose a destination" tall resizable search={search.expanded ? 'expanded' : 'collapsed'}>
      {!search.expanded && (open || p.hereLabel) && <HereCard hereLabel={p.hereLabel} offlineReady={p.offlineReady} />}
      <DestinationSearch {...p} search={search}>
        {open && <QuickChips {...p} />}
        {open && (
          <div className="mt-2 empty:hidden">
            <Notices {...p} />
          </div>
        )}
      </DestinationSearch>
      {!search.expanded && (
        <button type="button" onClick={p.onScan} className={`mt-3 shrink-0 ${p.hereLabel ? secondaryButton : primaryButton}`}>
          {p.hereLabel ? 'Scan a different sticker' : 'Scan a sticker to start'}
        </button>
      )}
    </Sheet>
  );
}

const quiet = 'flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-[var(--ui-muted)] active:bg-[var(--ui-surface)]';

export function Directions({ sheetRef, ...p }: DirectionsProps) {
  const { show, buttons } = useInterface();
  const open = useSheetOpen();
  const [panel, setPanel] = useState<null | 'mode' | 'steps'>(null);
  const panelId = useId();
  const mode = NAV_MODES.find((m) => m.id === p.mode)!;
  const flip = (which: 'mode' | 'steps') => setPanel((v) => (v === which ? null : which));
  return (
    <Sheet ref={sheetRef} label="Directions" resizable>
      <div className="grid gap-[var(--gap)]">
        {open && !p.ui.arrived && (
          <div className="flex items-center">
            <p className="min-w-0 flex-1 truncate text-sm">
              <span className="text-[var(--ui-muted)]">To </span>
              <span className="font-semibold" data-destination>{p.destinationName}</span>
            </p>
            {show.modeSwitch && (
              <button type="button" className={quiet} aria-expanded={panel === 'mode'} aria-controls={panelId} aria-label={`Mode: ${mode.label}. Change`} onClick={() => flip('mode')} data-testid="mode-chip">
                {buttons === 'icons' ? MODE_ICONS[mode.id] : mode.label}
                <ChevronIcon up={panel === 'mode'} />
              </button>
            )}
            <button type="button" className={`${quiet} -mr-3`} aria-expanded={panel === 'steps'} aria-controls={panelId} onClick={() => flip('steps')} data-testid="step-list-toggle">
              <span aria-hidden>
                {p.ui.stepIndex + 1}/{p.steps.length}
              </span>
              <span className="sr-only">
                All steps (step {p.ui.stepIndex + 1} of {p.steps.length})
              </span>
              <ChevronIcon up={panel === 'steps'} />
            </button>
          </div>
        )}
        <div id={panelId} className="empty:hidden">
          {open && !p.ui.arrived && panel === 'mode' && show.modeSwitch && <ModeSwitch {...p} onPicked={() => setPanel(null)} />}
          {open && !p.ui.arrived && panel === 'steps' && <StepList {...p} />}
        </div>
        <Detour {...p} />
        <Instruction {...p} />
        {open && show.progressBar && <Progress {...p} />}
        <Controls {...p} />
      </div>
    </Sheet>
  );
}

export function MapPieces(p: Pieces) {
  return (
    <>
      <div className="fades absolute right-3 z-[1000]" style={{ top: p.top }}>
        <div className="map-chrome flex flex-col items-end gap-2">
          {p.more}
          {p.compass}
          {p.threeD}
          {p.gps}
        </div>
      </div>
      <div className="fades absolute left-3 z-[1000]" style={{ top: p.top }}>
        <div className="map-chrome">{p.floorChip}</div>
      </div>
      <div className="pointer-events-none absolute inset-x-3 z-[999] grid gap-2" style={{ bottom: p.bottom }}>
        {p.scaleBar}
        <div className="fades flex items-end justify-between">
          <div>{p.lost}</div>
          <div>{p.view}</div>
        </div>
      </div>
    </>
  );
}

const classic: LayoutModule = { more: new Set(), Home, Directions, MapPieces };
export default classic;
