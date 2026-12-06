// search.ts — typo-tolerant room search over labels, names and aliases. Hidden rooms never appear.
import type { Room } from './schema';

export interface SearchResult {
  room: Room;
  score: number; // 0–100, higher is better
  matched: string; // the label / name / alias that matched
}

/** Lower case, no accents or punctuation, single spaces, without filler words like "room". */
export function normalizeQuery(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !['room', 'rm', 'the', 'no'].includes(w))
    .join(' ');
}

/** Edit distance allowing one swap of neighbouring letters ("teh" → "the" = 1). */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const isNumber = (w: string) => /^\d+$/.test(w);

/** How well one query word matches one candidate word (0–1). Numbers must match exactly or as a prefix. */
function wordScore(q: string, c: string): number {
  if (q === c) return 1;
  if (c.startsWith(q) && q.length >= (isNumber(q) ? 1 : 2)) return 0.9;
  if (isNumber(q) || isNumber(c)) return 0;
  const allowed = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0;
  if (allowed === 0) return 0;
  // Compare against the same-length start of the candidate too, so "phys" + typo still finds "physics".
  const best = Math.min(editDistance(q, c), c.length > q.length ? editDistance(q, c.slice(0, q.length)) + 0.5 : Infinity);
  return best <= allowed ? 0.75 - 0.1 * best : 0;
}

/** Score of a whole query against one candidate text (0–100). */
function textScore(query: string, candidate: string): number {
  const c = normalizeQuery(candidate);
  if (!c) return 0;
  if (query === c) return 100;
  if (c.startsWith(query)) return 92 - Math.min(10, c.length - query.length);
  if (` ${c}`.includes(` ${query}`)) return 80;
  const qWords = query.split(' ');
  const cWords = c.split(' ');
  let total = 0;
  for (const q of qWords) {
    const best = Math.max(0, ...cWords.map((w) => wordScore(q, w)));
    if (best === 0) return 0; // every word typed must match something
    total += best;
  }
  return (total / qWords.length) * 70;
}

/** Rooms matching the query, best first. Hidden rooms are never returned. */
export function searchRooms(rooms: Room[], query: string, limit = 8): SearchResult[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const results: SearchResult[] = [];
  for (const room of rooms) {
    if (room.hidden) continue;
    let best = { score: 0, matched: '' };
    for (const text of [room.label, room.name ?? '', ...room.aliases]) {
      const score = textScore(q, text);
      if (score > best.score) best = { score, matched: text };
    }
    if (best.score >= 45) results.push({ room, ...best });
  }
  return results.sort((a, b) => b.score - a.score || a.room.label.localeCompare(b.room.label, undefined, { numeric: true })).slice(0, limit);
}
