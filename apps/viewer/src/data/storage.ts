// storage.ts — ALL of the viewer's database calls (CLAUDE.md: one storage file per app). Visitors
// never sign in and can't read any table: they may only call four database functions,
// exam_lookup, submit_report and log_events (rate limited) and sticker_campus (supabase/migrations). Plain fetch keeps the first load small.
const URL_ = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/+$/, '') ?? '';
const KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

/** True when this build can reach Supabase (the student features need it). */
export const cloudConfigured = (): boolean => !!URL_ && !!KEY;

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(res.status >= 500 ? 'The server had a problem. Try again in a minute.' : `Request refused (${res.status}).`);
  return (await res.json()) as T;
}

/** The college a sticker belongs to (stickers are unique across all of them), or null. */
export const stickerCampus = (shortId: string) => rpc<string | null>('sticker_campus', { p_short: shortId });

export type ExamAnswer =
  | { status: 'ok'; hall: string; seat: string; exam: string }
  | { status: 'wrong'; triesLeft: number }
  | { status: 'locked'; retryAfter: number }
  | { status: 'off' };

/** The student's own exam hall and seat (USN + college PIN). The server limits wrong tries. */
export const examLookup = (campusId: string, usn: string, pin: string) => rpc<ExamAnswer>('exam_lookup', { p_campus: campusId, p_usn: usn, p_pin: pin });

export type ReportAnswer = { status: 'ok' | 'off' | 'invalid' } | { status: 'locked'; retryAfter: number };

/** Anonymous "report wrong info" (goes to the Studio inbox). */
export const submitReport = (campusId: string, floorId: string | null, roomId: string | null, message: string) =>
  rpc<ReportAnswer>('submit_report', { p_campus: campusId, p_floor: floorId, p_room: roomId, p_message: message });

export type EventsAnswer = { status: 'ok'; saved: number; skipped: number } | { status: 'off' | 'invalid' } | { status: 'locked'; retryAfter: number };

/**
 * Anonymous usage events, a batch at a time (log_events checks every field and rate limits). With
 * `keepalive` the request outlives the page (sent while the tab is being hidden or closed).
 */
export async function sendEvents(campusId: string, events: unknown[], keepalive = false): Promise<EventsAnswer> {
  const res = await fetch(`${URL_}/rest/v1/rpc/log_events`, {
    method: 'POST',
    keepalive,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_campus: campusId, p_events: events }),
  });
  if (res.status === 404) return { status: 'off' }; // this database has no analytics yet
  if (!res.ok) throw new Error(`Events refused (${res.status}).`);
  return (await res.json()) as EventsAnswer;
}
