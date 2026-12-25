// Extras.tsx — guided tours (with today's event), one tour's stops, and the exits view (shown only:
// never routed to, with a clear disclaimer).
import { forwardRef } from 'react';
import { EXITS_DISCLAIMER, exitTitle, floorName, type CampusEvent, type Exit, type Room, type Tour } from '@campus-nav/core';
import Sheet, { primaryButton, secondaryButton } from '../components/Sheet';
import { campus, roomPlace, roomTitle } from '../data/floor';

const backLink = 'min-h-11 self-start rounded-full px-2 text-sm font-semibold text-[var(--ui-primary)] underline-offset-2 active:underline';

/** Today's events and the tours visitors can take. */
export const ToursScreen = forwardRef<HTMLElement, { tours: Tour[]; events: CampusEvent[]; onOpen: (tour: Tour) => void; onBack: () => void }>(function ToursScreen(p, ref) {
  return (
    <Sheet ref={ref} label="Tours" tall>
      <button type="button" className={backLink} onClick={p.onBack}>
        ← Back
      </button>
      <div className="min-h-0 overflow-y-auto">
        {p.events.map((e) => (
          <div key={e.id} className="mb-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary-soft)] p-3" data-testid="event-card">
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ui-primary)]">Today</p>
            <h2 className="text-xl font-bold">{e.name}</h2>
            {e.description && <p className="text-sm">{e.description}</p>}
            {e.places.length > 0 && <p className="mt-1 text-sm">Marked on the map: {e.places.map((x) => x.label).filter(Boolean).join(', ') || `${e.places.length} places`}</p>}
          </div>
        ))}
        <h1 className="text-xl font-bold">Guided tours</h1>
        {p.tours.length === 0 ? (
          <p className="mt-2 text-[var(--ui-muted)]">No tours today.</p>
        ) : (
          <ul className="mt-2 grid gap-2">
            {p.tours.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => p.onOpen(t)} className="w-full rounded-[var(--ui-button-radius)] border border-[var(--ui-border)] p-3 text-left active:bg-[var(--ui-surface)]">
                  <span className="block font-semibold">{t.name}</span>
                  <span className="block text-sm text-[var(--ui-muted)]">
                    {t.stops.length} stops{t.description ? ` · ${t.description}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
});

/** One tour: its stops in order, and how to start. */
export const TourScreen = forwardRef<
  HTMLElement,
  { tour: Tour; stops: Array<{ room: Room; note?: string }>; startLabel: string | null; onStart: () => void; onStartAtFirst: () => void; onScan: () => void; onBack: () => void }
>(function TourScreen(p, ref) {
  return (
    <Sheet ref={ref} label={p.tour.name} tall>
      <button type="button" className={backLink} onClick={p.onBack}>
        ← All tours
      </button>
      <h1 className="text-xl font-bold">{p.tour.name}</h1>
      {p.tour.description && <p className="text-sm text-[var(--ui-muted)]">{p.tour.description}</p>}
      <ol className="mt-2 min-h-0 overflow-y-auto" aria-label="Stops" tabIndex={0} data-testid="tour-stops">
        {p.stops.map((s, i) => (
          <li key={`${s.room.id}-${i}`} className="flex gap-3 border-b border-[var(--ui-border)] py-2 last:border-b-0">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--tour-color)] text-sm font-bold text-[var(--ui-primary-text)]" aria-hidden>
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">
                <span className="sr-only">Stop {i + 1}: </span>
                {roomTitle(s.room)}
              </span>
              <span className="block text-sm text-[var(--ui-muted)]">{[roomPlace(s.room), s.note].filter(Boolean).join(' · ')}</span>
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-3 grid shrink-0 gap-2">
        {p.startLabel ? (
          <button type="button" className={primaryButton} onClick={p.onStart} data-testid="tour-start">
            Start from {p.startLabel}
          </button>
        ) : (
          <>
            <button type="button" className={primaryButton} onClick={p.onScan}>
              Scan a sticker to start
            </button>
            <button type="button" className={secondaryButton} onClick={p.onStartAtFirst} data-testid="tour-start-first">
              I’m at stop 1 ({p.stops[0] ? roomTitle(p.stops[0].room) : ''})
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
});

/** Exits and safety equipment on the floor shown, with the disclaimer. Nothing here routes anywhere. */
export const ExitsScreen = forwardRef<HTMLElement, { floorId: string; exits: Exit[]; signedOff: { by: string; on: string }; onBack: () => void }>(function ExitsScreen(p, ref) {
  return (
    <Sheet ref={ref} label="Exits and safety equipment" tall>
      <button type="button" className={backLink} onClick={p.onBack}>
        ← Back
      </button>
      <h1 className="text-xl font-bold">Exits and safety equipment</h1>
      <p role="note" className="mt-2 rounded-[var(--ui-button-radius)] bg-[var(--ui-warning)] p-3 text-sm font-semibold text-[var(--ui-warning-text)]" data-testid="exits-disclaimer">
        {EXITS_DISCLAIMER}
      </p>
      <h2 className="mt-3 text-sm font-semibold uppercase tracking-wide text-[var(--ui-muted)]">{floorName(campus, p.floorId)}</h2>
      {p.exits.length === 0 ? (
        <p className="mt-1 text-[var(--ui-muted)]">None marked on this floor. Pick another floor on the map.</p>
      ) : (
        <ul className="mt-1 min-h-0 overflow-y-auto" aria-label="Exits and equipment on this floor" tabIndex={0} data-testid="exits-list">
          {p.exits.map((x) => (
            <li key={x.id} className="border-b border-[var(--ui-border)] py-2 last:border-b-0">
              {exitTitle(x)}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-[var(--ui-muted)]">
        Checked by {p.signedOff.by} on {p.signedOff.on}.
      </p>
    </Sheet>
  );
});
