// The sticker PDF measured from the file itself: page size, code size, the cut line found from the crop
// marks, and the 100 mm scale line, all in millimetres. Plus which stickers need printing.
import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import type { QrRecord } from '../schema';
import { A4_MM, CROP_MARK, layoutStickerSheet, SCALE_CHECK_MM, type SheetSticker, sheetPdf, stickerSize, textWidth, wrapText, PT_PER_MM } from './index';
import { markPrinted, printState, stickerPrintKey, stickersToPrint } from './select';

const sticker = (shortId: string, sizeMm: number, label = 'Main Block, Floor 1 · By the stairs', bearing = 90): QrRecord => ({
  shortId,
  campusId: 'city-college',
  nodeId: 'n1',
  floorId: 'B1-F1',
  x: 1,
  y: 2,
  heightM: 1.4,
  bearing,
  sizeMm,
  label,
});
const link = (id: string) => `https://nav.example.edu/c/city-college/q/${id}`;
const item = (q: QrRecord): SheetSticker => {
  const m = QRCode.create(link(q.shortId), { errorCorrectionLevel: 'M' }).modules;
  return { sticker: q, link: link(q.shortId), place: 'Main Block, Floor 1', matrix: { size: m.size, dark: (r, c) => !!m.get(r, c) } };
};

/** Reads back what a page of the PDF draws, in mm from the top-left corner. */
function readPdf(bytes: Uint8Array) {
  const text = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)!;
  const H = Number(box[2]);
  const streams = [...text.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]);
  const mm = (pt: number) => pt / PT_PER_MM;
  const pages = streams.map((s) => {
    const rects = [...s.matchAll(/([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+) re/g)].map((m) => {
      const [x, y, w, h] = m.slice(1).map(Number);
      return { x: mm(x), y: mm(H - y - h), w: mm(w), h: mm(h) };
    });
    const lines = [...s.matchAll(/([\d.]+) w \[\] 0 d ([-\d.]+) ([-\d.]+) m ([-\d.]+) ([-\d.]+) l S/g)].map((m) => {
      const [w, x1, y1, x2, y2] = m.slice(1).map(Number);
      return { width: mm(w), x1: mm(x1), y1: mm(H - y1), x2: mm(x2), y2: mm(H - y2) };
    });
    const texts = [...s.matchAll(/\((.*?)\) Tj/g)].map((m) => m[1]);
    return { rects, lines, texts };
  });
  return { widthMm: mm(Number(box[1])), heightMm: mm(H), pages, text };
}

/** Groups touching dark modules into codes and returns each code's outline. */
function codes(rects: Array<{ x: number; y: number; w: number; h: number }>) {
  let groups = rects.map((r) => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }));
  const near = (a: (typeof groups)[0], b: (typeof groups)[0]) => a.x0 <= b.x1 + 3 && a.x1 >= b.x0 - 3 && a.y0 <= b.y1 + 3 && a.y1 >= b.y0 - 3;
  for (let merged = true; merged; ) {
    merged = false;
    const out: typeof groups = [];
    for (const g of groups) {
      const into = out.find((o) => near(o, g));
      if (into) (Object.assign(into, { x0: Math.min(into.x0, g.x0), y0: Math.min(into.y0, g.y0), x1: Math.max(into.x1, g.x1), y1: Math.max(into.y1, g.y1) }), (merged = true));
      else out.push({ ...g });
    }
    groups = out;
  }
  return groups;
}

describe('sticker sheet PDF', () => {
  const stickers = [sticker('a3f9k2', 80), sticker('b7m4p9', 50, 'Science Block, Floor 2 · At the junction near the chemistry labs and the staff room'), sticker('c2x8z5', 120, 'Library entrance', 225)];
  const layout = layoutStickerSheet(stickers.map(item), 'City College stickers');
  const pdf = readPdf(sheetPdf(layout, 'City College stickers'));

  it('is A4 and asks to print at actual size', () => {
    expect(pdf.widthMm).toBeCloseTo(A4_MM.width, 2);
    expect(pdf.heightMm).toBeCloseTo(A4_MM.height, 2);
    expect(pdf.text).toContain('/PrintScaling /None');
    expect(pdf.text.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.text).toMatch(/startxref\n\d+\n%%EOF\n$/);
  });

  it('prints every code at exactly its size in millimetres', () => {
    const found = pdf.pages.flatMap((p) => codes(p.rects)).map((g) => ({ w: g.x1 - g.x0, h: g.y1 - g.y0 }));
    expect(found).toHaveLength(3);
    const sizes = found.map((f) => Math.round(f.w * 100) / 100).sort((a, b) => a - b);
    expect(sizes).toEqual([50, 80, 120]);
    for (const f of found) expect(f.h).toBeCloseTo(f.w, 2);
  });

  it('puts crop marks just outside each sticker’s corners, the code centred inside', () => {
    for (const page of pdf.pages) {
      const marks = page.lines.filter((l) => Math.abs(l.width - CROP_MARK.widthMm) < 0.01);
      for (const g of codes(page.rects)) {
        const size = g.x1 - g.x0;
        const quiet = stickerSize(Math.round(size), '').quiet;
        // marks that start 2 mm beside the expected cut line (the code plus its white border)
        const [L, R, T] = [g.x0 - quiet, g.x1 + quiet, g.y0 - quiet];
        const near = (v: number, w: number) => Math.abs(v - w) < 0.01;
        const sideMark = (m: (typeof marks)[0]) => near(m.x1, L - CROP_MARK.gapMm) || near(m.x1, R + CROP_MARK.gapMm);
        const B = Math.min(...marks.filter((m) => m.y1 > g.y1 && Math.abs(m.y1 - m.y2) < 1e-6 && sideMark(m)).map((m) => m.y1));
        const horiz = marks.filter((m) => Math.abs(m.y1 - m.y2) < 1e-6 && (near(m.y1, T) || near(m.y1, B)) && sideMark(m));
        const vert = marks.filter((m) => Math.abs(m.x1 - m.x2) < 1e-6 && (near(m.x1, L) || near(m.x1, R)) && (near(m.y1, T - CROP_MARK.gapMm) || near(m.y1, B + CROP_MARK.gapMm)));
        expect(horiz).toHaveLength(4);
        expect(vert).toHaveLength(4);
        const left = Math.min(...vert.map((m) => m.x1));
        const right = Math.max(...vert.map((m) => m.x1));
        const top = Math.min(...horiz.map((m) => m.y1));
        const bottom = Math.max(...horiz.map((m) => m.y1));
        expect(right - left).toBeCloseTo(size + 2 * quiet, 2); // the sticker is the code plus its white border
        expect(g.x0 - left).toBeCloseTo(quiet, 2);
        expect(right - g.x1).toBeCloseTo(quiet, 2);
        expect(g.y0 - top).toBeCloseTo(quiet, 2);
        expect(bottom - g.y1).toBeGreaterThan(quiet); // the name sits under the code
        for (const m of horiz) {
          // each mark starts 2 mm beyond the corner and is 5 mm long, pointing away from the sticker
          const near = Math.min(Math.abs(m.x1 - left), Math.abs(m.x1 - right));
          expect(near).toBeCloseTo(CROP_MARK.gapMm, 2);
          expect(Math.abs(m.x2 - m.x1)).toBeCloseTo(CROP_MARK.lengthMm, 2);
          expect(m.x1 > left && m.x1 < right).toBe(false); // outside the sticker
        }
        for (const m of vert) {
          expect(Math.min(Math.abs(m.y1 - top), Math.abs(m.y1 - bottom))).toBeCloseTo(CROP_MARK.gapMm, 2);
          expect(m.y1 > top && m.y1 < bottom).toBe(false);
        }
      }
    }
  });

  it('has a 100 mm scale line and the label, short code, height and facing on the page', () => {
    const p = pdf.pages[0];
    const scale = p.lines.find((l) => Math.abs(l.y1 - l.y2) < 1e-6 && Math.abs(Math.abs(l.x2 - l.x1) - SCALE_CHECK_MM) < 1e-3);
    expect(scale).toBeTruthy();
    const all = pdf.pages.flatMap((x) => x.texts).join('\n');
    expect(all).toMatch(/Main Block, Floor 1 \xb7( By the)?/);
    expect(all).toContain('stairs');
    expect(all).toContain('a3f9k2');
    expect(all).toContain('Centre of the code 1.40 m above the floor');
    expect(all).toContain('Stick facing the arrow');
    expect(all).toContain('faces 225\xb0');
    expect(all).toContain('Print at 100%');
  });

  it('keeps the label readable: at least 3.2 mm letters, two lines at most, shortened with "..."', () => {
    for (const s of layout.placed) {
      expect(s.labelSizeMm).toBeGreaterThanOrEqual(3.2);
      expect(s.labelLines.length).toBeLessThanOrEqual(2);
      for (const l of s.labelLines) expect(textWidth(l, s.labelSizeMm, true)).toBeLessThanOrEqual(s.sticker.w);
    }
    const long = layout.placed.find((p) => p.shortId === 'b7m4p9')!;
    expect(long.labelLines.at(-1)!.endsWith('...')).toBe(true);
    expect(wrapText('Library', 5, 100, 2)).toEqual(['Library']);
  });

  it('keeps stickers on the page, apart from each other, and uses the paper well', () => {
    const many = layoutStickerSheet(Array.from({ length: 13 }, (_, i) => item(sticker(`d${String(i).padStart(3, '0')}xy`, 80))));
    expect(many.placed).toHaveLength(13);
    expect(many.pages.length).toBe(7); // two 80 mm stickers a page (the installer strip beside each)
    expect(layoutStickerSheet(Array.from({ length: 8 }, (_, i) => item(sticker(`e${String(i).padStart(3, '0')}xy`, 60)))).pages.length).toBe(2); // four 60 mm a page
    const outer = (a: (typeof many.placed)[0]) => ({
      x0: Math.min(a.sticker.x - 7, a.strip.x),
      y0: Math.min(a.sticker.y - 7, a.strip.y),
      x1: Math.max(a.sticker.x + a.sticker.w + 7, a.strip.x + a.strip.w),
      y1: Math.max(a.sticker.y + a.sticker.h + 7, a.strip.y + a.strip.h),
    });
    for (const a of many.placed) {
      const o = outer(a);
      expect(o.x0).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(o.x1).toBeLessThanOrEqual(200 + 1e-9);
      expect(o.y0).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(o.y1).toBeLessThanOrEqual(287 + 1e-9);
      // the strip is outside the cut line and the crop marks
      const s = a.sticker;
      expect(a.strip.x >= s.x + s.w + 7 || a.strip.y >= s.y + s.h + 7).toBe(true);
      for (const b of many.placed) {
        if (a === b || a.page !== b.page) continue;
        const p = outer(b);
        expect(o.x1 <= p.x0 + 1e-9 || p.x1 <= o.x0 + 1e-9 || o.y1 <= p.y0 + 1e-9 || p.y1 <= o.y0 + 1e-9).toBe(true);
      }
    }
    expect(layoutStickerSheet([item(sticker('huge01', 400))]).tooBig).toEqual(['huge01']);
  });
});

describe('which stickers to print', () => {
  const a = sticker('a3f9k2', 80);
  const b = sticker('b7m4p9', 80);
  const printed = markPrinted({}, [a], (q) => link(q.shortId), new Set(['a3f9k2', 'b7m4p9']));

  it('knows new, changed and already printed stickers', () => {
    expect(printState(a, link(a.shortId), printed)).toBe('printed');
    expect(printState(b, link(b.shortId), printed)).toBe('new');
    expect(printState({ ...a, label: 'Other place' }, link(a.shortId), printed)).toBe('changed');
    expect(printState({ ...a, sizeMm: 100 }, link(a.shortId), printed)).toBe('changed');
    expect(printState({ ...a, bearing: 180 }, link(a.shortId), printed)).toBe('changed');
    expect(printState(a, 'https://other.site/q/a3f9k2', printed)).toBe('changed');
    expect(printState({ ...a, x: a.x + 0.05, bearing: a.bearing + 0.2 }, link(a.shortId), printed)).toBe('printed'); // nudged along the wall
  });

  it('prints all, or only new and changed ones, and forgets deleted stickers', () => {
    const changedA = { ...a, heightM: 1.5 };
    expect(stickersToPrint([a, b], (q) => link(q.shortId), printed, false)).toHaveLength(2);
    expect(stickersToPrint([a, b], (q) => link(q.shortId), printed, true).map((q) => q.shortId)).toEqual(['b7m4p9']);
    expect(stickersToPrint([changedA, b], (q) => link(q.shortId), printed, true)).toHaveLength(2);
    const after = markPrinted(printed, [b], (q) => link(q.shortId), new Set(['b7m4p9']));
    expect(Object.keys(after)).toEqual(['b7m4p9']);
    expect(after.b7m4p9).toBe(stickerPrintKey(b, link('b7m4p9')));
  });
});
