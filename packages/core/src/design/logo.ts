// logo.ts — the splash: the campus's initials as a few strokes, and which line of the map each stroke starts
// from. Everything is in a unit square (0–1, y down); the viewer moves the line ends. Pure.
import type { Campus } from '../campus';
import type { Point } from '../schema';

export type Line = [Point, Point];

// Letters as strokes on a 2 × 4 grid: "x y x y …", strokes separated by "|".
const STROKES: Record<string, string> = {
  A: '0 4 1 0 2 4|0.4 2.6 1.6 2.6', B: '0 0 0 4 1.4 4 2 3 1.4 2 0 2|0 0 1.4 0 2 1 1.4 2', C: '2 0.6 1.3 0 0.6 0 0 0.9 0 3.1 0.6 4 1.3 4 2 3.4', D: '0 0 0 4 1.1 4 2 3 2 1 1.1 0 0 0',
  E: '2 0 0 0 0 4 2 4|0 2 1.5 2', F: '2 0 0 0 0 4|0 2 1.5 2', G: '2 0.6 1.3 0 0.6 0 0 0.9 0 3.1 0.6 4 1.4 4 2 3.2 2 2.2 1.1 2.2', H: '0 0 0 4|2 0 2 4|0 2 2 2', I: '1 0 1 4|0.4 0 1.6 0|0.4 4 1.6 4',
  J: '2 0 2 3.1 1.4 4 0.6 4 0 3.2', K: '0 0 0 4|2 0 0 2.3|0.7 1.7 2 4', L: '0 0 0 4 2 4', M: '0 4 0 0 1 2.2 2 0 2 4', N: '0 4 0 0 2 4 2 0', O: '0.7 0 1.3 0 2 0.9 2 3.1 1.3 4 0.7 4 0 3.1 0 0.9 0.7 0',
  P: '0 4 0 0 1.4 0 2 1.1 1.4 2.2 0 2.2', Q: '0.7 0 1.3 0 2 0.9 2 3.1 1.3 4 0.7 4 0 3.1 0 0.9 0.7 0|1.2 2.9 2 4', R: '0 4 0 0 1.4 0 2 1.1 1.4 2.2 0 2.2|1 2.2 2 4', S: '2 0.6 1.4 0 0.6 0 0 0.8 0.5 1.8 1.5 2.2 2 3.2 1.4 4 0.6 4 0 3.4',
  T: '0 0 2 0|1 0 1 4', U: '0 0 0 3.1 0.6 4 1.4 4 2 3.1 2 0', V: '0 0 1 4 2 0', W: '0 0 0.5 4 1 1.6 1.5 4 2 0', X: '0 0 2 4|2 0 0 4', Y: '0 0 1 2 2 0|1 2 1 4', Z: '0 0 2 0 0 4 2 4',
  '0': '0.7 0 1.3 0 2 0.9 2 3.1 1.3 4 0.7 4 0 3.1 0 0.9 0.7 0', '1': '0.3 0.8 1 0 1 4', '2': '0 0.8 0.7 0 1.4 0 2 0.9 0 4 2 4', '3': '0 0 2 0 1 1.7 2 2.6 1.6 3.8 0.7 4 0 3.4', '4': '1.5 4 1.5 0 0 2.8 2 2.8', '5': '2 0 0.2 0 0 1.8 1.3 1.6 2 2.7 1.3 4 0 3.7',
  '6': '1.6 0 0.4 1.6 0 2.9 0.7 4 1.4 4 2 3 1.4 2 0.4 2.1', '7': '0 0 2 0 0.8 4', '8': '1 1.9 0.2 1 1 0 1.8 1 1 1.9 0 3 1 4 2 3 1 1.9', '9': '0.4 4 1.6 2.4 2 1.1 1.3 0 0.6 0 0 1 0.6 2 1.6 1.9',
};
const SMALL_WORDS = new Set(['of', 'the', 'and', 'for', 'in', 'at', 'a']);

/** "City Engineering College" → "CEC" (at most three letters; names in another script: "GO"). */
export function campusInitials(name: string): string {
  const plain = name.normalize('NFKD').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const words = plain.filter((w) => !SMALL_WORDS.has(w.toLowerCase()));
  if (!words.length) return 'GO';
  return (words.length === 1 ? words[0].slice(0, 2) : words.slice(0, 3).map((w) => w[0]).join('')).toUpperCase();
}

/** The initials as lines, centred in the unit square. */
export function logoLines(name: string): Line[] {
  const letters = [...campusInitials(name)];
  const width = letters.length * 2 + (letters.length - 1);
  const k = 0.7 / Math.max(width, 4);
  const out: Line[] = [];
  letters.forEach((letter, i) => {
    for (const stroke of STROKES[letter].split('|')) {
      const n = stroke.split(' ').map(Number);
      const at = (j: number): Point => ({ x: 0.5 + (n[j] + i * 3 - width / 2) * k, y: 0.5 + (n[j + 1] - 2) * k });
      for (let j = 0; j + 3 < n.length; j += 2) out.push([at(j), at(j + 2)]);
    }
  });
  return out;
}

/** The longest room and building edges of one floor, scaled into the unit square. */
export function mapLines(campus: Campus, floorId: string, count: number): Line[] {
  const rings = campus.floors.get(floorId)?.rooms.map((r) => r.polygon) ?? [];
  const lines: Line[] = rings.flatMap((ring) => ring.map((p, i): Line => [p, ring[(i + 1) % ring.length]]));
  if (!lines.length) return [];
  const pts = lines.flat();
  const [x0, x1, y0, y1] = [Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y))];
  const k = 0.9 / Math.max(x1 - x0, y1 - y0, 1e-6);
  const fit = (p: Point): Point => ({ x: 0.5 + (p.x - (x0 + x1) / 2) * k, y: 0.5 - (p.y - (y0 + y1) / 2) * k });
  const length = ([a, b]: Line) => Math.hypot(a.x - b.x, a.y - b.y);
  return lines.sort((a, b) => length(b) - length(a)).slice(0, count).map(([a, b]) => [fit(a), fit(b)]);
}

export interface SplashLine {
  from: Line | null; // on the map (null: grows out of the logo's own middle)
  to: Line | null; // in the logo (null: fades away)
}

/** Every logo stroke gets a map line to start from (left ones from left ones); map lines left over fade away. */
export function splashLines(map: Line[], logo: Line[]): SplashLine[] {
  const middle = ([a, b]: Line) => (a.x + b.x) / 2;
  const sortedLogo = [...logo].sort((a, b) => middle(a) - middle(b));
  const used = [...map.slice(0, logo.length)].sort((a, b) => middle(a) - middle(b));
  const out: SplashLine[] = sortedLogo.map((to, i) => {
    if (!used.length) return { from: null, to };
    let [a, b] = used[Math.floor((i * used.length) / sortedLogo.length)];
    if ((a.x - b.x) * (to[0].x - to[1].x) + (a.y - b.y) * (to[0].y - to[1].y) < 0) [a, b] = [b, a]; // no line turns over
    return { from: [a, b], to };
  });
  return [...out, ...map.slice(logo.length).map((from) => ({ from, to: null }))];
}
