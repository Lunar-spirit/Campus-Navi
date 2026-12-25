// skeleton.tsx — grey shapes of the map while it loads (or, with that effect off, the words).
import { useInterface } from '../data/viewerInterface';

const ROOMS = ['8% 16% 26% 15%', '38% 16% 22% 15%', '64% 16% 28% 15%', '8% 40% 30% 18%', '42% 40% 18% 18%', '64% 40% 28% 18%'];

export function MapLoading() {
  const { skeleton } = useInterface().effects;
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-[var(--ui-muted)]" role="status" data-testid="map-loading">
      <span className={skeleton ? 'sr-only' : ''}>Loading map…</span>
      {skeleton && (
        <div className="absolute inset-0 bg-[var(--map-background)]" aria-hidden data-testid="map-skeleton">
          {ROOMS.map((r) => {
            const [left, top, width, height] = r.split(' ');
            return <span key={r} className="skeleton absolute rounded-[var(--ui-button-radius)]" style={{ left, top, width, height }} />;
          })}
        </div>
      )}
    </div>
  );
}
