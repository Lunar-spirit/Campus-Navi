// practice.ts — the practice floor: a small made-up plan to trace, with one task at a time. It is its
// own project, kept apart from the real one, and is never saved online.
import type { Point } from '../schema';
import { distance } from '../graph';
import { pointInPolygon } from '../geometry';
import { defaultTheme } from '../theme';
import { createStudioDoc, type StudioDoc } from '../editor/doc';
import { setPlanImage } from '../editor/ops';
import { lintFloor } from '../editor/lint';

export const PRACTICE_CAMPUS_ID = 'practice';
export const PRACTICE_PLAN = { widthPx: 1200, heightPx: 800, metersPerPixel: 0.02 }; // a 24 × 16 m sheet
const SCALE_ERROR = 0.05; // calibrating within 5% counts
const CORRIDOR_DONE_M = 10; // half of the corridor is enough to pass both rooms

// The plan, in image pixels (y down): rooms above and below one corridor.
type Pixel = [number, number];
type Box = [left: number, top: number, right: number, bottom: number];
const ROOMS: Record<string, Box> = {
  '101': [100, 100, 400, 340],
  '102': [400, 100, 700, 340],
  '103': [700, 100, 1100, 340],
  '104': [100, 460, 600, 700],
  '105': [600, 460, 1100, 700],
};
const DOORS: Pixel[] = [[250, 340], [550, 340], [900, 340], [350, 460], [850, 460]];
const CORRIDOR: [Pixel, Pixel] = [[150, 400], [1050, 400]];
const SCALE_LINE: [Pixel, Pixel] = [[100, 740], [600, 740]];

/** The plan image, as an SVG picture. */
export function practicePlanSvg(): string {
  const ink = defaultTheme.labels.color;
  const paper = defaultTheme.labels.haloColor;
  const { widthPx: w, heightPx: h } = PRACTICE_PLAN;
  const text = (x: number, y: number, size: number, s: string) => `<text x="${x}" y="${y}" font-size="${size}" fill="${ink}">${s}</text>`;
  const line = (a: Pixel, b: Pixel, width: number, colour = ink) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${colour}" stroke-width="${width}"/>`;
  const [s1, s2] = SCALE_LINE;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif" text-anchor="middle">`,
    `<rect width="${w}" height="${h}" fill="${paper}"/>`,
    ...[...Object.values(ROOMS), [100, 100, 1100, 700] as Box].map(([l, t, r, b]) => `<rect x="${l}" y="${t}" width="${r - l}" height="${b - t}" fill="none" stroke="${ink}" stroke-width="6"/>`),
    ...DOORS.map(([x, y]) => line([x - 25, y], [x + 25, y], 10, paper)),
    ...Object.entries(ROOMS).map(([label, [l, t, r, b]]) => text((l + r) / 2, (t + b) / 2 + 12, 36, label)),
    line(s1, s2, 3),
    ...[s1, s2].map(([x, y]) => line([x, y - 15], [x, y + 15], 3)),
    text((s1[0] + s2[0]) / 2, 780, 30, '10 m'),
    text(600, 62, 30, 'Practice Block, ground floor'),
    text(600, 412, 26, 'corridor'),
    '</svg>',
  ].join('');
}

export function createPracticeDoc(): StudioDoc {
  const doc = createStudioDoc({ campusId: PRACTICE_CAMPUS_ID, campusName: 'Practice', buildingName: 'Practice Block', floorLabel: 'Ground floor' });
  return setPlanImage(doc, { widthPx: PRACTICE_PLAN.widthPx, heightPx: PRACTICE_PLAN.heightPx });
}

export const isPractice = (doc: StudioDoc): boolean => doc.floor.campusId === PRACTICE_CAMPUS_ID;

export interface PracticeTask {
  id: string;
  title: string;
  how: string;
  done: boolean;
  tool?: 'calibrate' | 'room' | 'path' | 'door' | 'sticker';
  tab?: 'check' | 'route';
  show?: Point[]; // where on the plan, in the drawing's current meters (a closed shape ends where it began)
}

/** Image pixels → meters at the plan's current scale (y up). */
function toDrawing(doc: StudioDoc, [x, y]: Pixel): Point {
  const s = doc.calibration?.metersPerPixel ?? PRACTICE_PLAN.metersPerPixel;
  return { x: x * s, y: (PRACTICE_PLAN.heightPx - y) * s };
}

/** The tasks in order. routeTested: a route was shown in Route test. */
export function practiceTasks(doc: StudioDoc, o: { routeTested?: boolean } = {}): PracticeTask[] {
  const { floor, calibration } = doc;
  const doors = new Set(floor.nodes.filter((n) => n.kind === 'door').map((n) => n.id));
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  const pathM = floor.edges.filter((e) => !doors.has(e.from) && !doors.has(e.to)).reduce((m, e) => m + distance(byId.get(e.from)!, byId.get(e.to)!), 0);
  const scaled = !!calibration?.calibrated && Math.abs(calibration.metersPerPixel / PRACTICE_PLAN.metersPerPixel - 1) <= SCALE_ERROR;
  const at = (pixels: Pixel[]) => pixels.map((p) => toDrawing(doc, p));
  const roomTask = (label: string): PracticeTask => {
    const [l, t, r, b] = ROOMS[label];
    const middle = toDrawing(doc, [(l + r) / 2, (t + b) / 2]);
    return {
      id: `room-${label}`,
      title: `Draw room ${label}`,
      how: `Click the four corners of room ${label}, then the first corner again. Type ${label} as its number.`,
      done: scaled && floor.rooms.some((x) => pointInPolygon(middle, x.polygon)), // any shape drawn over it
      tool: 'room',
      show: at([[l, t], [r, t], [r, b], [l, b], [l, t]]),
    };
  };
  return [
    {
      id: 'calibrate',
      title: 'Set the scale',
      how: calibration?.calibrated && !scaled ? 'Almost: the marked line is 10 m long. Click its two ends again and type 10.' : 'The line at the bottom is marked 10 m. Click one end, then the other, and type 10.',
      done: scaled,
      tool: 'calibrate',
      show: at(SCALE_LINE),
    },
    roomTask('101'),
    roomTask('102'),
    {
      id: 'path',
      title: 'Draw the corridor',
      how: 'Click at the left end of the corridor, then at the right end. Press Enter to finish.',
      done: pathM >= CORRIDOR_DONE_M,
      tool: 'path',
      show: at(CORRIDOR),
    },
    {
      id: 'doors',
      title: 'Add the doors',
      how: 'The Studio suggests a door for each room. Press “Accept all”.',
      done: floor.rooms.length > 0 && floor.rooms.every((r) => r.doorNodes.length > 0),
      tool: 'door',
    },
    {
      id: 'sticker',
      title: 'Place a QR sticker',
      how: 'Click on a room wall beside the corridor. The arrow shows which way the sticker faces.',
      done: floor.qrRecords.length > 0,
      tool: 'sticker',
    },
    {
      id: 'check',
      title: 'Check your floor',
      how: 'Open Check. Fix every red problem; yellow ones are advice.',
      done: floor.rooms.length > 1 && pathM > 0 && !lintFloor(floor, doc.theme).some((i) => i.severity === 'error'),
      tab: 'check',
    },
    {
      id: 'route',
      title: 'Try a route',
      how: 'Open Route test and pick two rooms. The line is what a visitor follows.',
      done: !!o.routeTested,
      tab: 'route',
    },
  ];
}
