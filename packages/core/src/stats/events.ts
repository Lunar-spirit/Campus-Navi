// events.ts — anonymous usage events from phones, and the rules that keep them anonymous: no user,
// device or session id, no time finer than the day, and no free text except a cleaned search term
// that can't hold an email address, phone number or student number. Plus the offline queue's rules
// (pure): what is kept, when a batch goes out, how big it is.

import { z } from 'zod';

export const EVENT_KINDS = ['scan', 'search', 'search_fail', 'route_start', 'arrive', 'lost', 'ar_drift'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

const Id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/);
/** One event as it is queued and sent. `day` is the phone's local date (YYYY-MM-DD), nothing finer. */
export const UsageEventSchema = z.object({
  kind: z.enum(EVENT_KINDS),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sticker: z.string().regex(/^[a-z0-9]{4,12}$/).optional(), // scan, lost (the sticker scanned), ar_drift
  floor: Id.optional(), // where it happened
  room: Id.optional(), // search: the room picked; route_start / arrive: the destination
  term: z.string().min(2).max(60).optional(), // search_fail only, cleaned
  value: z.number().min(0).max(1000).optional(), // ar_drift: metres
});
export type UsageEvent = z.infer<typeof UsageEventSchema>;

export const EVENT_BATCH_MAX = 50; // events in one request (the database refuses more)
export const EVENT_QUEUE_MAX = 500; // kept on the phone while offline; the oldest go first
export const EVENT_FLUSH_COUNT = 20; // send as soon as this many are waiting...
export const EVENT_FLUSH_AFTER_MS = 30_000; // ...or this long after the oldest waiting one was queued
export const EVENT_MAX_AGE_DAYS = 30; // older queued events are dropped (and refused by the database)

/** The phone's local date: all the time an event carries. */
export function eventDay(now: Date = new Date()): string {
  const p = (v: number) => String(v).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * A search term safe to store: lower case, single spaces, 2–60 characters, and null when it could be
 * personal (an email or web address, 5+ digits in a row such as a phone or roll number, a student
 * number like 1AB21CS001) or has no letters or digits at all.
 */
export function cleanSearchTerm(raw: string): string | null {
  const t = raw.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  if (t.length < 2) return null;
  if (/@|https?:|www\.|\.(com|in|org|edu|net)\b/.test(t)) return null;
  if (/\d[\d\s-]{3,}\d/.test(t) && (t.match(/\d/g) ?? []).length >= 5) return null;
  if (/\b\d[a-z]{2}\d{2}[a-z]{2,3}\d{3}\b/.test(t.replace(/\s/g, ''))) return null; // USN-like
  if (!/[\p{L}\p{N}]/u.test(t)) return null;
  return t.slice(0, 60).trim();
}

/** A checked event, or null when it carries something it shouldn't (it is then never queued). */
export function makeEvent(e: Omit<UsageEvent, 'day'> & { day?: string }, now: Date = new Date()): UsageEvent | null {
  const ev: Record<string, unknown> = { kind: e.kind, day: e.day ?? eventDay(now) };
  if (e.sticker) ev.sticker = e.sticker.toLowerCase();
  if (e.floor) ev.floor = e.floor;
  if (e.room) ev.room = e.room;
  if (e.kind === 'search_fail') {
    const term = e.term ? cleanSearchTerm(e.term) : null;
    if (!term) return null;
    ev.term = term;
  }
  if (e.kind === 'ar_drift') {
    if (!(typeof e.value === 'number' && Number.isFinite(e.value))) return null;
    ev.value = Math.min(1000, Math.round(Math.abs(e.value) * 100) / 100);
  }
  const ok = UsageEventSchema.safeParse(ev);
  return ok.success ? ok.data : null;
}

/** A queued event (the time it was queued stays on the phone; it decides when to send, nothing else). */
export interface QueuedEvent {
  id: number;
  queuedAt: number;
  event: UsageEvent;
}

/** The queue after adding events: the oldest dropped beyond the limit, and stale ones forgotten. */
export function queueAdd(queue: QueuedEvent[], add: QueuedEvent[], today: string, max = EVENT_QUEUE_MAX): QueuedEvent[] {
  const fresh = [...queue, ...add].filter((q) => daysBetween(q.event.day, today) <= EVENT_MAX_AGE_DAYS);
  return fresh.slice(Math.max(0, fresh.length - max));
}

/** Whether to send now. `force`: the page is being hidden or the phone came back online. */
export function flushDue(queue: QueuedEvent[], now: number, force = false): boolean {
  if (!queue.length) return false;
  if (force || queue.length >= EVENT_FLUSH_COUNT) return true;
  return now - Math.min(...queue.map((q) => q.queuedAt)) >= EVENT_FLUSH_AFTER_MS;
}

/** The next batch to send (oldest first). */
export function nextBatch(queue: QueuedEvent[], max = EVENT_BATCH_MAX): QueuedEvent[] {
  return [...queue].sort((a, b) => a.queuedAt - b.queuedAt || a.id - b.id).slice(0, max);
}

/** Wait before trying again after a failed send: 30 s, 1, 2, 4 … up to 30 minutes. */
export function retryDelayMs(failures: number): number {
  return Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, failures - 1));
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Repeats the phone doesn't send again: the same sticker or route within `windowMs`. */
export class RepeatFilter {
  private seen = new Map<string, number>();
  constructor(private windowMs = 10 * 60_000) {}
  /** True the first time a key is seen in the window. */
  fresh(key: string, now: number): boolean {
    const last = this.seen.get(key);
    if (last !== undefined && now - last < this.windowMs) return false;
    this.seen.set(key, now);
    return true;
  }
}
