// sheet.ts — sticker sheets laid out in millimetres on A4: each sticker at its exact printed size (the
// QR code itself is `sizeMm` wide, which AR also relies on), with a white quiet zone, the place's name and
// the short code, crop marks just outside its corners, and beyond the marks (below, or beside when that
// fits more on a page) a strip for the person sticking it up (cut off and thrown away): which way it faces, how high its centre goes, and where it belongs.
// Everything is drawn as simple shapes, top-left origin, y down; pdf.ts turns them into a PDF.

import type { QrRecord } from '../schema';
import { textWidth, wrapText } from './helvetica';

export const A4_MM = { width: 210, height: 297 } as const;
/** Page edges kept clear (most printers can't print the last 4–5 mm); the top holds the scale check. */
export const SHEET_MARGIN_MM = { top: 20, side: 10, bottom: 10 } as const;
export const CROP_MARK = { gapMm: 2, lengthMm: 5, widthMm: 0.25 } as const;
export const SCALE_CHECK_MM = 100; // a line this long at the top of every page
const MARK_ZONE = CROP_MARK.gapMm + CROP_MARK.lengthMm; // room for the marks around a sticker
const STRIP_H = 22; // the installer strip under a sticker
const STRIP_MIN_W = 74;

/** One sticker to print. `link` is what the QR code holds; `matrix` its dark modules (row by row). */
export interface SheetSticker {
  sticker: QrRecord;
  link: string;
  matrix: { size: number; dark: (row: number, col: number) => boolean };
  place: string; // "Main Block, Floor 1"
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Shape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill: 'black' | 'white' | 'grey' }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; dash?: number; grey?: boolean }
  | { kind: 'polygon'; points: Array<[number, number]>; fill: 'black' | 'grey' }
  | { kind: 'circle'; cx: number; cy: number; r: number; width: number }
  | { kind: 'text'; x: number; y: number; size: number; text: string; bold?: boolean; align?: 'left' | 'center'; grey?: boolean };

/** Where one sticker ended up (for checks: everything in mm from the page's top-left corner). */
export interface PlacedSticker {
  shortId: string;
  page: number;
  sticker: Box; // the cut line
  qr: Box; // the code itself (sizeMm × sizeMm)
  quietMm: number;
  cropMarks: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  strip: Box; // installer strip (outside the sticker)
  labelLines: string[];
  labelSizeMm: number;
}

export interface SheetLayout {
  pageMm: { width: number; height: number };
  pages: Shape[][];
  placed: PlacedSticker[];
  tooBig: string[]; // shortIds that don't fit on a page at their size
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The sticker's own size (the cut line) for a printed code size. */
export function stickerSize(sizeMm: number, label: string): { w: number; h: number; quiet: number; font: number; lines: string[]; idFont: number } {
  const quiet = r2(Math.max(5, sizeMm * 0.1));
  const w = sizeMm + 2 * quiet;
  const font = r2(Math.min(7, Math.max(3.2, sizeMm * 0.07))); // 80 mm → 5.6 mm letters, readable from 2 m
  const lines = wrapText(label, font, w - quiet, 2, true);
  const idFont = r2(Math.max(2.6, font * 0.6));
  const h = quiet + sizeMm + quiet * 0.5 + lines.length * font * 1.2 + idFont * 1.5 + quiet * 0.6;
  return { w: r2(w), h: r2(h), quiet, font, lines, idFont };
}

/** An arrow pointing along a bearing (degrees clockwise from the top), centred on (cx, cy). */
function arrow(cx: number, cy: number, len: number, bearing: number): Shape[] {
  const a = (bearing * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const px = -dy;
  const py = dx;
  const tip: [number, number] = [cx + (dx * len) / 2, cy + (dy * len) / 2];
  const tail: [number, number] = [cx - (dx * len) / 2, cy - (dy * len) / 2];
  const head = len * 0.38;
  const base: [number, number] = [tip[0] - dx * head, tip[1] - dy * head];
  return [
    { kind: 'line', x1: tail[0], y1: tail[1], x2: base[0], y2: base[1], width: len * 0.12 },
    { kind: 'polygon', fill: 'black', points: [tip, [base[0] + px * head * 0.55, base[1] + py * head * 0.55], [base[0] - px * head * 0.55, base[1] - py * head * 0.55]] },
  ];
}

/** Marks at the four corners, a little outside the cut line, pointing along its edges. */
export function cropMarksFor(b: Box): PlacedSticker['cropMarks'] {
  const { gapMm: g, lengthMm: l } = CROP_MARK;
  const out: PlacedSticker['cropMarks'] = [];
  for (const [x, sx] of [[b.x, -1], [b.x + b.w, 1]] as const)
    for (const [y, sy] of [[b.y, -1], [b.y + b.h, 1]] as const) {
      out.push({ x1: x + sx * g, y1: y, x2: x + sx * (g + l), y2: y }); // along the top/bottom edge, outward
      out.push({ x1: x, y1: y + sy * g, x2: x, y2: y + sy * (g + l) }); // along the side edge, outward
    }
  return out.map((m) => ({ x1: r2(m.x1), y1: r2(m.y1), x2: r2(m.x2), y2: r2(m.y2) }));
}

function drawSticker(s: SheetSticker, at: { x: number; y: number }, page: number, beside: boolean): { shapes: Shape[]; placed: PlacedSticker } {
  const q = s.sticker;
  const size = stickerSize(q.sizeMm, q.label);
  const box: Box = { x: r2(at.x), y: r2(at.y), w: size.w, h: size.h };
  const qr: Box = { x: r2(box.x + size.quiet), y: r2(box.y + size.quiet), w: q.sizeMm, h: q.sizeMm };
  const shapes: Shape[] = [];
  // The code: one rectangle per run of dark modules in a row.
  const n = s.matrix.size;
  const m = q.sizeMm / n;
  for (let row = 0; row < n; row++) {
    let col = 0;
    while (col < n) {
      if (!s.matrix.dark(row, col)) {
        col++;
        continue;
      }
      const start = col;
      while (col < n && s.matrix.dark(row, col)) col++;
      shapes.push({ kind: 'rect', x: qr.x + start * m, y: qr.y + row * m, w: (col - start) * m, h: m, fill: 'black' });
    }
  }
  // Name of the place (bold, up to two lines) and the short code.
  let y = qr.y + q.sizeMm + size.quiet * 0.5;
  for (const line of size.lines) {
    y += size.font * 1.2;
    shapes.push({ kind: 'text', x: box.x + box.w / 2, y: y - size.font * 0.25, size: size.font, text: line, bold: true, align: 'center' });
  }
  y += size.idFont * 1.5;
  shapes.push({ kind: 'text', x: box.x + box.w / 2, y: y - size.idFont * 0.3, size: size.idFont, text: `Scan for directions · ${q.shortId}`, align: 'center', grey: true });
  // Cut line (very light, in case the crop marks are missed) and crop marks.
  shapes.push(
    { kind: 'line', x1: box.x, y1: box.y, x2: box.x + box.w, y2: box.y, width: 0.1, dash: 1, grey: true },
    { kind: 'line', x1: box.x + box.w, y1: box.y, x2: box.x + box.w, y2: box.y + box.h, width: 0.1, dash: 1, grey: true },
    { kind: 'line', x1: box.x + box.w, y1: box.y + box.h, x2: box.x, y2: box.y + box.h, width: 0.1, dash: 1, grey: true },
    { kind: 'line', x1: box.x, y1: box.y + box.h, x2: box.x, y2: box.y, width: 0.1, dash: 1, grey: true },
  );
  const marks = cropMarksFor(box);
  for (const mk of marks) shapes.push({ kind: 'line', ...mk, width: CROP_MARK.widthMm });

  // Installer strip, past the crop marks: facing arrow (map top = up), height, place.
  const strip: Box = beside
    ? { x: r2(box.x + box.w + MARK_ZONE + 2), y: box.y, w: STRIP_MIN_W, h: STRIP_H }
    : { x: box.x, y: r2(box.y + box.h + MARK_ZONE + 1), w: Math.max(box.w, STRIP_MIN_W), h: STRIP_H };
  const cx = strip.x + 9;
  const cy = strip.y + 10;
  shapes.push({ kind: 'circle', cx, cy, r: 7.5, width: 0.3 });
  shapes.push({ kind: 'text', x: cx, y: cy - 7.5 - 0.8, size: 2.2, text: 'map top', align: 'center', grey: true });
  shapes.push(...arrow(cx, cy, 11, q.bearing));
  const tx = strip.x + 19.5;
  const lines: Array<[string, boolean]> = [
    ['Stick facing the arrow (into the corridor)', true],
    [`Centre of the code ${q.heightM.toFixed(2)} m above the floor`, false],
    [`${s.place} · faces ${Math.round(q.bearing)}° · ${q.sizeMm} mm`, false],
    [`Code ${q.shortId} · cut off this part`, false],
  ];
  lines.forEach(([t, bold], i) => {
    const fs = 2.5;
    let text = t;
    while (text.length > 4 && textWidth(text, fs, bold) > strip.x + strip.w - tx) text = `${text.slice(0, -4)}...`;
    shapes.push({ kind: 'text', x: tx, y: strip.y + 4.5 + i * 4.2, size: fs, text, bold, grey: !bold });
  });
  return {
    shapes,
    placed: { shortId: q.shortId, page, sticker: box, qr, quietMm: size.quiet, cropMarks: marks, strip, labelLines: size.lines, labelSizeMm: size.font },
  };
}

/** Header of every page: title, page number, printing advice and a 100 mm line to check the scale. */
function header(title: string, page: number, pages: number): Shape[] {
  const x = SHEET_MARGIN_MM.side;
  const y = 7;
  const out: Shape[] = [
    { kind: 'text', x, y, size: 3, text: `${title} · page ${page + 1} of ${pages}`, bold: true },
    { kind: 'text', x, y: y + 4, size: 2.4, text: 'Print at 100% ("Actual size"), not "Fit to page". The line below must measure exactly 100 mm.', grey: true },
    { kind: 'line', x1: x, y1: y + 8, x2: x + SCALE_CHECK_MM, y2: y + 8, width: 0.3 },
  ];
  for (let i = 0; i <= SCALE_CHECK_MM; i += 10) out.push({ kind: 'line', x1: x + i, y1: y + 8, x2: x + i, y2: y + (i % 50 === 0 ? 10.5 : 9.5), width: 0.2 });
  out.push({ kind: 'text', x: x + SCALE_CHECK_MM + 2, y: y + 9, size: 2.4, text: '100 mm', grey: true });
  return out;
}

/** Lays stickers out on A4 pages, row by row, in the order given. */
export function layoutStickerSheet(stickers: SheetSticker[], title = 'QR stickers'): SheetLayout {
  const { width: PW, height: PH } = A4_MM;
  const left = SHEET_MARGIN_MM.side;
  const right = PW - SHEET_MARGIN_MM.side;
  const top = SHEET_MARGIN_MM.top;
  const bottom = PH - SHEET_MARGIN_MM.bottom;
  const pages: Shape[][] = [];
  const placed: PlacedSticker[] = [];
  const tooBig: string[] = [];
  let x = left;
  let y = top;
  let rowH = 0;
  const newPage = () => {
    pages.push([]);
    x = left;
    y = top;
    rowH = 0;
  };
  for (const s of stickers) {
    const size = stickerSize(s.sticker.sizeMm, s.sticker.label);
    // The strip below or beside: whichever fits more of these stickers on a page.
    const below = { w: Math.max(size.w, STRIP_MIN_W) + 2 * MARK_ZONE, h: MARK_ZONE + size.h + MARK_ZONE + 1 + STRIP_H + 2 };
    const side = { w: size.w + 2 * MARK_ZONE + 2 + STRIP_MIN_W + 2, h: Math.max(size.h + 2 * MARK_ZONE, STRIP_H) + 2 };
    const perPage = (c: { w: number; h: number }) => Math.floor((right - left) / c.w) * Math.floor((bottom - top) / c.h);
    const beside = perPage(side) > perPage(below);
    const { w: cellW, h: cellH } = beside ? side : below;
    if (cellW > right - left || cellH > bottom - top) {
      tooBig.push(s.sticker.shortId);
      continue;
    }
    if (!pages.length) newPage();
    if (x + cellW > right) {
      x = left;
      y += rowH;
      rowH = 0;
    }
    if (y + cellH > bottom) newPage();
    const d = drawSticker(s, { x: x + MARK_ZONE, y: y + MARK_ZONE }, pages.length - 1, beside);
    pages[pages.length - 1].push(...d.shapes);
    placed.push(d.placed);
    x += cellW;
    rowH = Math.max(rowH, cellH);
  }
  pages.forEach((p, i) => p.unshift(...header(title, i, pages.length)));
  return { pageMm: { width: PW, height: PH }, pages, placed, tooBig };
}
