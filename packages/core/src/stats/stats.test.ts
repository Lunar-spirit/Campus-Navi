import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { importMap } from '../editor/exportMap';
import type { StudioDoc } from '../editor/doc';
import { projectFloors } from '../editor/project';
import type { QrRecord } from '../schema';
import { searchRooms } from '../search';
import {
  addRoomAlias,
  buildDashboard,
  cleanSearchTerm,
  EVENT_FLUSH_AFTER_MS,
  EVENT_FLUSH_COUNT,
  eventDay,
  flushDue,
  makeEvent,
  nextBatch,
  projectRooms,
  queueAdd,
  RepeatFilter,
  retryDelayMs,
  UsageEventSchema,
  type EventCount,
  type QueuedEvent,
} from './index';

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const sampleDoc = (): StudioDoc => {
  const r = importMap(copy([...sampleFloors.values()]), copy(sampleManifest));
  if (!('doc' in r) || !r.doc) throw new Error('sample did not open');
  return r.doc;
};

describe('anonymous events', () => {
  it('keeps search terms that are words and drops anything personal', () => {
    expect(cleanSearchTerm('  Physics   LAB ')).toBe('physics lab');
    expect(cleanSearchTerm('room 214')).toBe('room 214');
    expect(cleanSearchTerm('x')).toBeNull();
    expect(cleanSearchTerm('asha@gmail.com')).toBeNull();
    expect(cleanSearchTerm('98450 12345')).toBeNull();
    expect(cleanSearchTerm('call 9845012345')).toBeNull();
    expect(cleanSearchTerm('1AB21CS001')).toBeNull();
    expect(cleanSearchTerm('1ab 21 cs 001')).toBeNull();
    expect(cleanSearchTerm('www.college.edu')).toBeNull();
    expect(cleanSearchTerm('!!!')).toBeNull();
    expect(cleanSearchTerm('a'.repeat(80))).toHaveLength(60);
  });

  it('carries only the day, never the time, and nothing it doesn’t need', () => {
    const now = new Date(2026, 11, 19, 15, 42, 7);
    expect(eventDay(now)).toBe('2026-12-19');
    const scan = makeEvent({ kind: 'scan', sticker: 'A3F9K2', floor: 'B1-F1' }, now)!;
    expect(scan).toEqual({ kind: 'scan', day: '2026-12-19', sticker: 'a3f9k2', floor: 'B1-F1' });
    expect(makeEvent({ kind: 'search_fail', term: 'canteen upstairs' }, now)).toEqual({ kind: 'search_fail', day: '2026-12-19', term: 'canteen upstairs' });
    expect(makeEvent({ kind: 'search_fail', term: 'me@x.com' }, now)).toBeNull();
    expect(makeEvent({ kind: 'search', term: 'library', room: 'B1-F1-R001' }, now)).toEqual({ kind: 'search', day: '2026-12-19', room: 'B1-F1-R001' }); // found: the room, not the words
    expect(makeEvent({ kind: 'ar_drift', sticker: 'a3f9k2', value: -1.234 }, now)).toMatchObject({ value: 1.23 });
    expect(makeEvent({ kind: 'ar_drift', sticker: 'a3f9k2' }, now)).toBeNull();
    expect(makeEvent({ kind: 'scan', sticker: 'not a sticker!' }, now)).toBeNull();
    // the schema has no place for anything else
    expect(Object.keys(UsageEventSchema.shape).sort()).toEqual(['day', 'floor', 'kind', 'room', 'sticker', 'term', 'value']);
    expect(UsageEventSchema.safeParse({ kind: 'scan', day: '2026-12-19T15:42:07Z' }).success).toBe(false);
  });

  it('queues offline, sends in batches, drops the oldest and stale ones', () => {
    const q = (id: number, at: number, day = '2026-12-19'): QueuedEvent => ({ id, queuedAt: at, event: { kind: 'scan', day, sticker: 'a3f9k2' } });
    let queue: QueuedEvent[] = [];
    queue = queueAdd(queue, [q(1, 1000)], '2026-12-19');
    expect(flushDue(queue, 1000 + EVENT_FLUSH_AFTER_MS - 1)).toBe(false);
    expect(flushDue(queue, 1000 + EVENT_FLUSH_AFTER_MS)).toBe(true);
    expect(flushDue(queue, 1001, true)).toBe(true);
    expect(flushDue([], 1e12, true)).toBe(false);
    queue = queueAdd(queue, Array.from({ length: EVENT_FLUSH_COUNT - 1 }, (_, i) => q(i + 2, 1001)), '2026-12-19');
    expect(flushDue(queue, 1002)).toBe(true);
    const big = queueAdd([], Array.from({ length: 600 }, (_, i) => q(i, i)), '2026-12-19');
    expect(big).toHaveLength(500);
    expect(big[0].id).toBe(100); // the oldest went
    expect(nextBatch(big)).toHaveLength(50);
    expect(nextBatch(big)[0].id).toBe(100);
    expect(queueAdd([q(1, 1, '2026-10-01'), q(2, 2, '2026-12-01')], [], '2026-12-19').map((x) => x.id)).toEqual([2]);
    expect(retryDelayMs(1)).toBe(30_000);
    expect(retryDelayMs(3)).toBe(120_000);
    expect(retryDelayMs(20)).toBe(30 * 60_000);
  });

  it('does not count the same sticker twice in ten minutes', () => {
    const f = new RepeatFilter();
    expect(f.fresh('scan:a3f9k2', 0)).toBe(true);
    expect(f.fresh('scan:a3f9k2', 60_000)).toBe(false);
    expect(f.fresh('scan:b7m4p9', 60_000)).toBe(true);
    expect(f.fresh('scan:a3f9k2', 11 * 60_000)).toBe(true);
  });
});

describe('dashboard', () => {
  const doc = sampleDoc();
  const rooms = projectRooms(doc);
  const stickers: QrRecord[] = projectFloors(doc).flatMap((f) => f.floor.qrRecords);
  const [s1, s2, s3] = stickers;
  const someRoom = rooms.find((r) => !r.hidden)!;
  const rows: EventCount[] = [
    { day: '2026-11-01', kind: 'scan', sticker: s2.shortId, n: 4 }, // then nothing for weeks
    { day: '2026-12-10', kind: 'scan', sticker: s1.shortId, n: 7 },
    { day: '2026-12-18', kind: 'scan', sticker: s1.shortId, n: 3 },
    { day: '2026-12-18', kind: 'scan', sticker: 'zzzz99', n: 2 }, // an old sticker still on a wall
    { day: '2026-12-18', kind: 'search', room: someRoom.id, n: 5 },
    { day: '2026-12-18', kind: 'search_fail', term: 'xerox shop', n: 3 },
    { day: '2026-12-17', kind: 'search_fail', term: 'xerox shop', n: 2 },
    { day: '2026-12-18', kind: 'search_fail', term: someRoom.label.toLowerCase(), n: 1 }, // found now
    { day: '2026-12-18', kind: 'route_start', room: someRoom.id, n: 4 },
    { day: '2026-12-18', kind: 'arrive', room: someRoom.id, n: 3 },
    { day: '2026-12-18', kind: 'lost', sticker: s1.shortId, floor: s1.floorId, n: 2 },
    { day: '2026-12-18', kind: 'ar_drift', sticker: s1.shortId, n: 2, valueSum: 5 },
    { day: '2025-01-01', kind: 'scan', sticker: s3?.shortId ?? s1.shortId, n: 99 }, // outside the window
  ];
  const d = buildDashboard(rows, stickers, rooms, '2026-10-21', '2026-12-19');

  it('adds up the days in the window', () => {
    expect(d.days).toHaveLength(60);
    expect(d.totals).toMatchObject({ scans: 16, searches: 5, failed: 6, starts: 4, arrivals: 3, lost: 2 });
    expect(d.totals.completion).toBeCloseTo(0.75);
    expect(d.days.find((x) => x.day === '2026-12-18')).toMatchObject({ scans: 5, searches: 5, failed: 4, starts: 4, arrivals: 3 });
  });

  it('shows sticker health, problems first', () => {
    const by = Object.fromEntries(d.stickers.map((s) => [s.shortId, s]));
    expect(by[s1.shortId]).toMatchObject({ scans: 10, lastScan: '2026-12-18', lostScans: 2, driftM: 2.5, status: 'drift' });
    expect(by[s2.shortId]).toMatchObject({ scans: 4, status: 'quiet' });
    expect(by[s2.shortId].advice).toMatch(/47 days/);
    if (s3) expect(by[s3.shortId].status).toBe('never');
    expect(d.stickers[0].status).toBe('quiet');
    expect(d.stickers.at(-1)!.status).not.toBe('quiet');
    expect(d.unknownStickers).toEqual([{ shortId: 'zzzz99', scans: 2, lastDay: '2026-12-18' }]);
  });

  it('lists failed searches, most asked first, fixed ones last', () => {
    expect(d.failedSearches[0]).toMatchObject({ term: 'xerox shop', count: 5, lastDay: '2026-12-18', nowFound: false });
    expect(d.failedSearches.at(-1)!.nowFound).toBe(true);
    expect(d.routes[0]).toMatchObject({ room: someRoom.id, starts: 4, arrivals: 3, rate: 0.75 });
    expect(d.lostByFloor).toEqual([{ floor: s1.floorId, count: 2 }]);
  });

  it('adds a failed search as a room alias in one step, on any floor, and then finds it', () => {
    const parked = projectFloors(doc).find((f) => !f.active && f.floor.rooms.some((r) => !r.hidden))!;
    const room = parked.floor.rooms.find((r) => !r.hidden)!;
    expect(searchRooms(projectRooms(doc), 'xerox shop')).toHaveLength(0);
    const r = addRoomAlias(doc, room.id, 'xerox shop');
    expect(r.added).toBe(true);
    expect(searchRooms(projectRooms(r.doc), 'xerox shop')[0].room.id).toBe(room.id);
    expect(buildDashboard(rows, stickers, projectRooms(r.doc), '2026-10-21', '2026-12-19').failedSearches.find((f) => f.term === 'xerox shop')!.nowFound).toBe(true);
    expect(addRoomAlias(r.doc, room.id, 'Xerox  Shop').added).toBe(false); // already there
    const active = doc.floor.rooms.find((x) => !x.hidden)!;
    const a = addRoomAlias(doc, active.id, 'front office');
    expect(a.added).toBe(true);
    expect(a.doc.floor.rooms.find((x) => x.id === active.id)!.aliases).toContain('front office');
    expect(addRoomAlias(doc, 'no-such-room', 'x y').added).toBe(false);
  });
});
