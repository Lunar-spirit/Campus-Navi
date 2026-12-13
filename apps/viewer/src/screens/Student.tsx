// Student.tsx — student screens, no login: my section's timetable today (next class highlighted, with
// Navigate), exam hall & seat lookup (checked on the server, rate limited) and "report wrong info".
import { forwardRef, useEffect, useMemo, useState } from 'react';
import { highlightedClass, todaysClasses, type Room, type Timetable } from '@campus-nav/core';
import Sheet, { iconButton, primaryButton, secondaryButton } from '../components/Sheet';
import { campusKey } from '../data/campusLink';
import { examLookup, submitReport, type ExamAnswer } from '../data/storage';

const SECTION_KEY = campusKey('campus-nav:section');
const readSection = () => {
  try {
    return localStorage.getItem(SECTION_KEY);
  } catch {
    return null;
  }
};
const saveSection = (id: string) => {
  try {
    localStorage.setItem(SECTION_KEY, id);
  } catch {
    /* not remembered */
  }
};

const field = 'min-h-12 w-full rounded-[var(--ui-button-radius)] border border-[var(--ui-border)] bg-[var(--ui-sheet)] px-3 text-base';

function Header({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="mb-2 flex shrink-0 items-center gap-2">
      <button type="button" className={iconButton} onClick={onBack} aria-label="Back">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </button>
      <h1 className="text-xl font-bold">{title}</h1>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Timetable
// ─────────────────────────────────────────────────────────────

interface TimetableProps {
  timetable: Timetable | null;
  rooms: Map<string, Room>;
  onNavigate: (room: Room) => void;
  onBack: () => void;
  now?: () => Date;
}

export const TimetableScreen = forwardRef<HTMLElement, TimetableProps>(function TimetableScreen({ timetable, rooms, onNavigate, onBack, now = () => new Date() }, ref) {
  const sections = timetable?.sections ?? [];
  const [section, setSection] = useState<string | null>(() => {
    const saved = readSection();
    return saved && sections.some((s) => s.id === saved) ? saved : null;
  });
  const [clock, setClock] = useState(now);
  useEffect(() => {
    const t = window.setInterval(() => setClock(now()), 30_000); // the highlight moves on as classes end
    return () => window.clearInterval(t);
  }, [now]);
  const classes = useMemo(() => (timetable && section ? todaysClasses(timetable, section, clock) : []), [timetable, section, clock]);
  const hl = highlightedClass(classes, clock);
  const name = sections.find((s) => s.id === section)?.name;

  return (
    <Sheet ref={ref} label="My timetable" tall>
      <Header title={name ? `${name} · today` : 'My timetable'} onBack={onBack} />
      {!sections.length && <p className="text-[var(--ui-muted)]">This campus hasn’t published timetables yet.</p>}
      {sections.length > 0 && (
        <label className="mb-2 grid shrink-0 gap-1 text-sm font-semibold">
          {section ? 'Section' : 'Pick your section once; this phone remembers it.'}
          <select
            className={field}
            value={section ?? ''}
            onChange={(e) => {
              setSection(e.target.value || null);
              if (e.target.value) saveSection(e.target.value);
            }}
          >
            <option value="">Choose…</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {section && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!classes.length && <p className="py-2 text-[var(--ui-muted)]">No classes today.</p>}
          {classes.length > 0 && hl.kind === null && <p className="pb-2 text-sm text-[var(--ui-muted)]">Classes are over for today.</p>}
          <ol className="grid gap-2" aria-label="Today’s classes">
            {classes.map((c, i) => {
              const room = c.roomId ? rooms.get(c.roomId) : undefined;
              const on = hl.index === i;
              return (
                <li
                  key={`${c.start}-${i}`}
                  aria-current={on ? 'true' : undefined}
                  className={`flex items-center gap-3 rounded-[var(--ui-button-radius)] p-3 ${on ? 'bg-[var(--ui-primary-soft)] ring-2 ring-[var(--ui-primary)]' : 'bg-[var(--ui-surface)]'}`}
                >
                  <div className="w-14 shrink-0 text-sm tabular-nums">
                    <div className="font-semibold">{c.start}</div>
                    <div className="text-[var(--ui-muted)]">{c.end}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    {on && <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ui-primary)]">{hl.kind === 'now' ? 'Now' : 'Next'}</p>}
                    <p className="truncate font-semibold">{c.subject}</p>
                    <p className="truncate text-sm text-[var(--ui-muted)]">{[c.room && `Room ${c.room}`, c.teacher].filter(Boolean).join(' · ')}</p>
                  </div>
                  {room && (
                    <button type="button" onClick={() => onNavigate(room)} className={`shrink-0 ${on ? primaryButton : secondaryButton} min-h-11 px-3 text-sm`} aria-label={`Navigate to ${c.subject}, room ${room.label}`}>
                      Navigate
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </Sheet>
  );
});

// ─────────────────────────────────────────────────────────────
// Exam hall & seat
// ─────────────────────────────────────────────────────────────

interface ExamProps {
  campusId: string;
  rooms: Room[];
  onNavigate: (room: Room) => void;
  onBack: () => void;
}

const minutes = (s: number) => Math.max(1, Math.ceil(s / 60));

export const ExamScreen = forwardRef<HTMLElement, ExamProps>(function ExamScreen({ campusId, rooms, onNavigate, onBack }, ref) {
  const [usn, setUsn] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<ExamAnswer | null>(null);
  const [error, setError] = useState('');
  // The hall is usually a room on the map ("Hall 2 (S102)" or "S102"): offer Navigate when it is.
  const hallRoom = useMemo(() => {
    if (answer?.status !== 'ok') return undefined;
    const h = answer.hall.toLowerCase();
    return rooms.find((r) => [r.label, r.name ?? '', ...r.aliases].some((n) => n && (h === n.toLowerCase() || h.includes(`(${n.toLowerCase()})`))));
  }, [answer, rooms]);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const a = await examLookup(campusId, usn, pin);
      setAnswer(a);
      if (a.status === 'ok') setPin('');
    } catch (e) {
      setError(navigator.onLine ? (e as Error).message : 'You’re offline. Exam lookup needs a connection.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet ref={ref} label="Exam hall and seat" tall>
      <Header title="Exam hall & seat" onBack={onBack} />
      {answer?.status === 'ok' ? (
        <div className="grid gap-3" role="status">
          <div className="rounded-[var(--ui-button-radius)] bg-[var(--ui-success-soft)] p-4 text-[var(--ui-success-text)]">
            {answer.exam && <p className="text-sm font-semibold">{answer.exam}</p>}
            <p className="text-2xl font-bold">{answer.hall}</p>
            <p className="text-lg">
              Seat <b>{answer.seat}</b>
            </p>
          </div>
          {hallRoom && (
            <button type="button" className={primaryButton} onClick={() => onNavigate(hallRoom)}>
              Navigate to {hallRoom.label}
            </button>
          )}
          <button type="button" className={secondaryButton} onClick={() => (setAnswer(null), setUsn(''))}>
            Look up another
          </button>
        </div>
      ) : (
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void submit())}>
          <p className="text-sm text-[var(--ui-muted)]">Enter your USN and the exam PIN the college gave you. Only your own hall and seat are shown.</p>
          <label className="grid gap-1 text-sm font-semibold">
            USN
            <input className={`${field} uppercase`} value={usn} onChange={(e) => setUsn(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={20} />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Exam PIN
            <input className={field} value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" autoComplete="off" required maxLength={64} />
          </label>
          {answer?.status === 'wrong' && (
            <p role="alert" className="rounded-[var(--ui-button-radius)] bg-[var(--ui-warning)] p-3 text-[var(--ui-warning-text)]">
              That USN and PIN don’t match. {answer.triesLeft} {answer.triesLeft === 1 ? 'try' : 'tries'} left before it locks for 15 minutes.
            </p>
          )}
          {answer?.status === 'locked' && (
            <p role="alert" className="rounded-[var(--ui-button-radius)] bg-[var(--ui-warning)] p-3 text-[var(--ui-warning-text)]">
              Too many wrong tries. Locked for {minutes(answer.retryAfter)} more minute{minutes(answer.retryAfter) === 1 ? '' : 's'}. Ask the exam cell if you’ve lost your PIN.
            </p>
          )}
          {answer?.status === 'off' && <p role="alert">Exam lookup isn’t open right now.</p>}
          {error && <p role="alert">{error}</p>}
          <button type="submit" className={primaryButton} disabled={busy || !usn.trim() || !pin}>
            {busy ? 'Checking…' : 'Show my seat'}
          </button>
        </form>
      )}
    </Sheet>
  );
});

// ─────────────────────────────────────────────────────────────
// Report wrong info
// ─────────────────────────────────────────────────────────────

interface ReportProps {
  campusId: string;
  room: Room | null;
  floorId: string | null;
  onBack: () => void;
}

export const ReportScreen = forwardRef<HTMLElement, ReportProps>(function ReportScreen({ campusId, room, floorId, onBack }, ref) {
  const [text, setText] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | string>('idle');
  const send = async () => {
    setState('sending');
    try {
      const a = await submitReport(campusId, floorId, room?.id ?? null, text.trim());
      if (a.status === 'ok') setState('sent');
      else if (a.status === 'locked') setState('You’ve sent a lot of reports. Please try again later.');
      else if (a.status === 'invalid') setState('Please write a few words.');
      else setState('Reports are turned off for this campus.');
    } catch (e) {
      setState(navigator.onLine ? (e as Error).message : 'You’re offline. Try again when you have signal.');
    }
  };
  return (
    <Sheet ref={ref} label="Report wrong info">
      <Header title="Report wrong info" onBack={onBack} />
      {state === 'sent' ? (
        <div className="grid gap-3" role="status">
          <p>Thanks! The map team will look at it.</p>
          <button type="button" className={primaryButton} onClick={onBack}>
            Done
          </button>
        </div>
      ) : (
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void send())}>
          {room && (
            <p className="text-sm">
              About room <b>{room.label}</b>
              {room.name ? ` · ${room.name}` : ''}
            </p>
          )}
          <label className="grid gap-1 text-sm font-semibold">
            What’s wrong?
            <textarea
              className={`${field} min-h-24 py-2`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={500}
              placeholder="e.g. Room 214 is now the Physics office; the corridor past the canteen is closed"
              required
            />
          </label>
          <p className="text-xs text-[var(--ui-muted)]">Anonymous: no name, phone or location is sent.</p>
          {state !== 'idle' && state !== 'sending' && <p role="alert">{state}</p>}
          <button type="submit" className={primaryButton} disabled={state === 'sending' || text.trim().length < 3}>
            {state === 'sending' ? 'Sending…' : 'Send report'}
          </button>
        </form>
      )}
    </Sheet>
  );
});
