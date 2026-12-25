// Notices.tsx — what matters today, on the first screen: an exam day, today's event, closures.
import type { Room } from '@campus-nav/core';

export interface NoticesProps {
  onPick: (room: Room) => void;
  examDay?: { message?: string; halls: Room[]; onSeat?: () => void }; // today is an exam day
  events?: Array<{ id: string; name: string; onOpen: () => void }>; // today's events
  closures?: string[]; // closures in force: "Floor cleaning (closed until 6 pm today)"
}

export const hasNotices = (p: NoticesProps): boolean => !!(p.examDay || p.events?.length || p.closures?.length);

export default function Notices(p: NoticesProps) {
  if (!hasNotices(p)) return null;
  return (
    <div className="grid shrink-0 gap-[var(--gap)]">
      {p.examDay && (
        <div className="rounded-[var(--ui-button-radius)] border-2 border-[var(--ui-primary)] p-3" data-testid="exam-day">
          <h2 className="font-bold">Exam day</h2>
          {p.examDay.message && <p className="text-sm">{p.examDay.message}</p>}
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Exam halls">
            {p.examDay.halls.map((h) => (
              <button key={h.id} type="button" onClick={() => p.onPick(h)} className="min-h-11 rounded-full bg-[var(--ui-primary)] px-4 text-sm font-semibold text-[var(--ui-primary-text)]">
                {h.name ?? `Room ${h.label}`}
              </button>
            ))}
            {p.examDay.onSeat && (
              <button type="button" onClick={p.examDay.onSeat} className="min-h-11 rounded-full border border-[var(--ui-primary)] px-4 text-sm font-semibold text-[var(--ui-primary)]">
                Find my seat
              </button>
            )}
          </div>
        </div>
      )}
      {p.events?.map((e) => (
        <button key={e.id} type="button" onClick={e.onOpen} className="flex min-h-11 items-center gap-2 rounded-[var(--ui-button-radius)] bg-[var(--event-color)] px-3 text-left text-sm font-semibold text-[var(--ui-primary-text)]" data-testid="event-banner">
          <span className="flex-1">{e.name} is on today: places and tours</span>
          <span aria-hidden>→</span>
        </button>
      ))}
      {!!p.closures?.length && (
        <p className="rounded-[var(--ui-button-radius)] bg-[var(--ui-warning)] px-3 py-2 text-sm text-[var(--ui-warning-text)]" data-testid="closures-note">
          <span className="font-semibold">Closed: </span>
          {p.closures.join('; ')}. Routes go round {p.closures.length > 1 ? 'them' : 'it'}.
        </p>
      )}
    </div>
  );
}
