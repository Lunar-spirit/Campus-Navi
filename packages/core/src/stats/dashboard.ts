// dashboard.ts — the Studio dashboard from daily event counts: per-day totals, sticker health, failed
// searches (with rooms to offer as "add as alias"), route completion per destination, "I'm lost" by floor.

import type { QrRecord, Room } from '../schema';
import { normalizeQuery, searchRooms } from '../search';
import { daysBetween, type EventKind } from './events';

/** One row of the database's daily summary (`event_summary`): how many events with these fields that day. */
export interface EventCount {
  day: string;
  kind: EventKind;
  sticker?: string | null;
  floor?: string | null;
  room?: string | null;
  term?: string | null;
  n: number;
  valueSum?: number | null; // ar_drift: sum of metres
}

export type StickerStatus = 'never' | 'quiet' | 'drift' | 'ok';
export interface StickerHealth {
  shortId: string;
  label: string;
  floorId: string;
  scans: number;
  lastScan: string | null;
  lostScans: number; // "I'm lost" scans made at this sticker
  driftM: number | null; // average AR drift found when lining up here
  status: StickerStatus;
  advice: string;
}
export interface FailedSearch {
  term: string;
  count: number;
  lastDay: string;
  nowFound: boolean; // the map finds it now (an alias or name was added since)
  suggestions: string[]; // room ids that might be meant, best first
}
export interface RouteStat {
  room: string;
  starts: number;
  arrivals: number;
  rate: number | null;
}
export interface DayTotals {
  day: string;
  scans: number;
  searches: number;
  failed: number;
  starts: number;
  arrivals: number;
}
export interface Dashboard {
  from: string;
  to: string;
  days: DayTotals[];
  totals: { scans: number; searches: number; failed: number; starts: number; arrivals: number; lost: number; completion: number | null };
  stickers: StickerHealth[];
  unknownStickers: Array<{ shortId: string; scans: number; lastDay: string }>;
  failedSearches: FailedSearch[];
  routes: RouteStat[];
  lostByFloor: Array<{ floor: string; count: number }>;
}

export const QUIET_AFTER_DAYS = 14; // no scan for this long, while others are scanned: check the sticker
export const DRIFT_WARN_M = 1.5; // AR lines up this far off on average: check its position and height
const MIN_DRIFT_SAMPLES = 2;

const addDays = (day: string, d: number) => new Date(Date.parse(`${day}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

/** Rooms that might be meant by a failed search: any room matching one of its words. */
export function aliasSuggestions(rooms: Room[], term: string, limit = 5): string[] {
  const words = normalizeQuery(term).split(' ').filter((w) => w.length >= 3 || /^\d+$/.test(w));
  const score = new Map<string, number>();
  for (const w of words) for (const r of searchRooms(rooms, w, 20)) score.set(r.room.id, (score.get(r.room.id) ?? 0) + r.score);
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
}

/**
 * Everything the dashboard shows, for the days `from`..`to` (inclusive). `stickers` and `rooms` are the
 * current map, so a sticker never scanned still shows up and a fixed search no longer needs work.
 */
export function buildDashboard(rows: EventCount[], stickers: QrRecord[], rooms: Room[], from: string, to: string): Dashboard {
  const inRange = rows.filter((r) => r.day >= from && r.day <= to);
  const days = new Map<string, DayTotals>();
  for (let d = from; d <= to; d = addDays(d, 1)) days.set(d, { day: d, scans: 0, searches: 0, failed: 0, starts: 0, arrivals: 0 });
  const totals = { scans: 0, searches: 0, failed: 0, starts: 0, arrivals: 0, lost: 0, completion: null as number | null };
  const scans = new Map<string, { n: number; last: string }>();
  const lost = new Map<string, number>();
  const drift = new Map<string, { n: number; sum: number }>();
  const failed = new Map<string, { n: number; last: string }>();
  const routes = new Map<string, { starts: number; arrivals: number }>();
  const lostFloor = new Map<string, number>();
  let lastAnyScan: string | null = null;

  for (const r of inRange) {
    const day = days.get(r.day);
    const n = r.n;
    switch (r.kind) {
      case 'scan':
        totals.scans += n;
        if (day) day.scans += n;
        if (r.sticker) {
          const s = scans.get(r.sticker) ?? { n: 0, last: r.day };
          scans.set(r.sticker, { n: s.n + n, last: r.day > s.last ? r.day : s.last });
        }
        if (!lastAnyScan || r.day > lastAnyScan) lastAnyScan = r.day;
        break;
      case 'search':
        totals.searches += n;
        if (day) day.searches += n;
        break;
      case 'search_fail':
        totals.failed += n;
        if (day) day.failed += n;
        if (r.term) {
          const f = failed.get(r.term) ?? { n: 0, last: r.day };
          failed.set(r.term, { n: f.n + n, last: r.day > f.last ? r.day : f.last });
        }
        break;
      case 'route_start':
      case 'arrive': {
        const start = r.kind === 'route_start';
        totals[start ? 'starts' : 'arrivals'] += n;
        if (day) day[start ? 'starts' : 'arrivals'] += n;
        if (r.room) {
          const s = routes.get(r.room) ?? { starts: 0, arrivals: 0 };
          s[start ? 'starts' : 'arrivals'] += n;
          routes.set(r.room, s);
        }
        break;
      }
      case 'lost':
        totals.lost += n;
        if (r.sticker) lost.set(r.sticker, (lost.get(r.sticker) ?? 0) + n);
        if (r.floor) lostFloor.set(r.floor, (lostFloor.get(r.floor) ?? 0) + n);
        break;
      case 'ar_drift':
        if (r.sticker) {
          const d = drift.get(r.sticker) ?? { n: 0, sum: 0 };
          drift.set(r.sticker, { n: d.n + n, sum: d.sum + (r.valueSum ?? 0) });
        }
        break;
    }
  }
  totals.completion = totals.starts ? Math.min(1, totals.arrivals / totals.starts) : null;

  const onMap = new Set(stickers.map((q) => q.shortId));
  const health: StickerHealth[] = stickers.map((q) => {
    const s = scans.get(q.shortId);
    const d = drift.get(q.shortId);
    const driftM = d && d.n ? Math.round((d.sum / d.n) * 100) / 100 : null;
    let status: StickerStatus = 'ok';
    let advice = 'Working.';
    if (!s) {
      status = 'never';
      advice = 'No scans yet. Is it on the wall, at the right height, and easy to see?';
    } else if (lastAnyScan && daysBetween(s.last, lastAnyScan) >= QUIET_AFTER_DAYS) {
      status = 'quiet';
      advice = `No scans for ${daysBetween(s.last, lastAnyScan)} days while others are scanned. It may be torn off or covered.`;
    }
    if (status === 'ok' && d && d.n >= MIN_DRIFT_SAMPLES && driftM !== null && driftM > DRIFT_WARN_M) {
      status = 'drift';
      advice = `AR lines up ${driftM} m off here on average. Check its place, facing and height in the Studio.`;
    }
    return { shortId: q.shortId, label: q.label, floorId: q.floorId, scans: s?.n ?? 0, lastScan: s?.last ?? null, lostScans: lost.get(q.shortId) ?? 0, driftM, status, advice };
  });
  const rank: Record<StickerStatus, number> = { never: 1, quiet: 0, drift: 2, ok: 3 };
  health.sort((a, b) => rank[a.status] - rank[b.status] || b.scans - a.scans || a.shortId.localeCompare(b.shortId));

  const failedSearches: FailedSearch[] = [...failed.entries()]
    .map(([term, f]) => ({ term, count: f.n, lastDay: f.last, nowFound: searchRooms(rooms, term, 1).length > 0, suggestions: aliasSuggestions(rooms, term) }))
    .sort((a, b) => Number(a.nowFound) - Number(b.nowFound) || b.count - a.count || b.lastDay.localeCompare(a.lastDay) || a.term.localeCompare(b.term));

  return {
    from,
    to,
    days: [...days.values()],
    totals,
    stickers: health,
    unknownStickers: [...scans.entries()].filter(([id]) => !onMap.has(id)).map(([shortId, s]) => ({ shortId, scans: s.n, lastDay: s.last })).sort((a, b) => b.scans - a.scans),
    failedSearches,
    routes: [...routes.entries()]
      .map(([room, s]) => ({ room, ...s, rate: s.starts ? Math.min(1, s.arrivals / s.starts) : null }))
      .sort((a, b) => b.starts - a.starts || a.room.localeCompare(b.room)),
    lostByFloor: [...lostFloor.entries()].map(([floor, count]) => ({ floor, count })).sort((a, b) => b.count - a.count),
  };
}
