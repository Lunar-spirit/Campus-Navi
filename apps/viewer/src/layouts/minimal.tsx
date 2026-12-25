// minimal.tsx — the Minimal layout: a search bar, then the route. One instruction and one main button; everything
// else is behind More (a Recenter button comes up only after moving the map away).
import { DestinationSearch } from '../components/DestinationSearch';
import { Controls, Detour, Instruction } from '../components/navParts';
import Sheet from '../components/Sheet';
import { useSearchSheet } from '../hooks/useSearchSheet';
import type { DirectionsProps, HomeProps, LayoutModule, MapPieces as Pieces } from './types';

function Home(p: HomeProps) {
  const search = useSearchSheet();
  return (
    <Sheet ref={p.sheetRef} label="Choose a destination" tall search={search.expanded ? 'expanded' : 'collapsed'}>
      <h1 className="sr-only">{p.hereLabel ? `You are here: ${p.hereLabel}` : 'Where do you want to go?'}</h1>
      <DestinationSearch {...p} search={search} placeholder="Where do you want to go?" />
    </Sheet>
  );
}

function Directions({ sheetRef, ...p }: DirectionsProps) {
  return (
    <Sheet ref={sheetRef} label="Directions">
      <div className="grid gap-[var(--gap)]">
        <Detour {...p} />
        <Instruction {...p} />
        <Controls {...p} />
      </div>
    </Sheet>
  );
}

function MapPieces(p: Pieces) {
  return (
    <>
      <div className="fades absolute right-3 z-[1000]" style={{ top: p.top }}>
        <div className="map-chrome">{p.more}</div>
      </div>
      <div className="pointer-events-none absolute inset-x-3 z-[999] flex items-end justify-between" style={{ bottom: p.bottom }}>
        <div>{p.scaleBar}</div>
        <div>{!p.following && p.view}</div>
      </div>
    </>
  );
}

const minimal: LayoutModule = { more: new Set(['notices', 'scan', 'floors', 'mode', 'steps', 'threeD', 'gps', 'lost', 'overview']), Home, Directions, MapPieces };
export default minimal;
