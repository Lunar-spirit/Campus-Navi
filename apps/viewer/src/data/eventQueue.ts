// eventQueue.ts — the phone's queue of anonymous usage events (loaded on the first event). Events wait
// in IndexedDB, so they survive offline use and closing the tab, and go out in batches of up to 50:
// once 20 are waiting, 30 s after the oldest, when the page is hidden, or when the phone comes back
// online. Failed sends wait longer each time. The rules are pure in core (stats/events.ts); the
// request itself is in storage.ts. The service worker never sees these requests (they are POSTs to
// Supabase) and nothing here is precached.
import {
  EVENT_BATCH_MAX,
  EVENT_FLUSH_AFTER_MS,
  eventDay,
  flushDue,
  makeEvent,
  nextBatch,
  queueAdd,
  retryDelayMs,
  type QueuedEvent,
} from '@campus-nav/core';
import type { EventInput } from './events';
import { sendEvents } from './storage';

const DB = 'campus-nav-events';
const STORE = 'queue';
type Row = QueuedEvent & { campusId: string };

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
const done = (t: IDBTransaction) => new Promise<void>((res, rej) => ((t.oncomplete = () => res()), (t.onerror = t.onabort = () => rej(t.error))));

async function all(): Promise<Row[]> {
  const t = (await db()).transaction(STORE, 'readonly');
  const req = t.objectStore(STORE).getAll();
  await done(t);
  return req.result as Row[];
}
async function put(row: Omit<Row, 'id'>): Promise<void> {
  const t = (await db()).transaction(STORE, 'readwrite');
  t.objectStore(STORE).add(row);
  await done(t);
}
async function remove(ids: number[]): Promise<void> {
  if (!ids.length) return;
  const t = (await db()).transaction(STORE, 'readwrite');
  for (const id of ids) t.objectStore(STORE).delete(id);
  await done(t);
}

let timer: ReturnType<typeof setTimeout> | null = null;
let sending = false;
let again: false | 'due' | 'force' = false; // asked again while sending
let failures = 0;
let holdUntil = 0;
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void flush(true, true));
  addEventListener('pagehide', () => void flush(true, true));
  addEventListener('online', () => ((holdUntil = 0), void flush(true)));
}

function later(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => ((timer = null), void flush(false)), Math.max(1000, ms));
}

/** Queues one event (dropped if it carries anything it shouldn't) and sends when it's time. */
export async function add(campusId: string, input: EventInput): Promise<void> {
  listen();
  const event = makeEvent(input);
  if (!event) return;
  await put({ campusId, queuedAt: Date.now(), event });
  await flush(false);
}

const LOADED_AT = performance.timeOrigin; // when this page was opened

/** Sends what is left from earlier visits right away (this visit's own events wait their turn). */
export async function start(): Promise<void> {
  listen();
  const old = (await all()).some((r) => r.queuedAt < LOADED_AT - 1000);
  await flush(old);
}

/** Sends due batches, one campus at a time. `leaving`: the page is going away (keepalive request). */
async function flush(force: boolean, leaving = false): Promise<void> {
  if (sending) return void (again = force || again === 'force' ? 'force' : 'due'); // one at a time: run again afterwards
  sending = true;
  try {
    const now = Date.now();
    const rows = await all();
    // Drop stale and surplus events (per the queue limits) before anything else.
    const kept = new Set(queueAdd([], rows, eventDay()).map((r) => r.id));
    await remove(rows.filter((r) => !kept.has(r.id)).map((r) => r.id));
    const queue = rows.filter((r) => kept.has(r.id));
    if (!queue.length) return;
    if (!navigator.onLine || now < holdUntil) return void later(Math.max(holdUntil - now, EVENT_FLUSH_AFTER_MS));
    if (!flushDue(queue, now, force)) return void later(EVENT_FLUSH_AFTER_MS - (now - Math.min(...queue.map((r) => r.queuedAt))));
    for (const campusId of new Set(queue.map((r) => r.campusId))) {
      let left = queue.filter((r) => r.campusId === campusId);
      while (left.length) {
        const batch = nextBatch(left, EVENT_BATCH_MAX) as Row[];
        const answer = await sendEvents(campusId, batch.map((r) => r.event), leaving);
        if (answer.status === 'locked') {
          holdUntil = Date.now() + answer.retryAfter * 1000;
          return void later(answer.retryAfter * 1000);
        }
        await remove(batch.map((r) => r.id)); // ok, or refused for good (off / invalid): either way not again
        left = left.filter((r) => !batch.includes(r));
      }
    }
    failures = 0;
  } catch {
    failures++;
    holdUntil = Date.now() + retryDelayMs(failures);
    later(retryDelayMs(failures));
  } finally {
    sending = false;
    const next = again;
    again = false;
    if (next) void flush(next === 'force');
  }
}
