// pdf.ts — a tiny PDF writer for sheet.ts shapes: vector rectangles, lines and text in the standard
// Helvetica fonts (nothing embedded), page size in exact millimetres, and "print at actual size" asked of
// the PDF viewer. Content streams stay uncompressed so the result can be measured in tests.

import { textWidth, toWinAnsi } from './helvetica';
import type { Shape, SheetLayout } from './sheet';

export const PT_PER_MM = 72 / 25.4;
const n = (v: number) => {
  const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};
const esc = (s: string) => toWinAnsi(s).replace(/[\\()]/g, (c) => `\\${c}`);

/** The drawing commands of one page (mm, top-left origin → PDF points, bottom-left origin). */
export function pageContent(shapes: Shape[], pageHeightMm: number): string {
  const X = (mm: number) => n(mm * PT_PER_MM);
  const Y = (mm: number) => n((pageHeightMm - mm) * PT_PER_MM);
  const out: string[] = [];
  const fill = (c: 'black' | 'white' | 'grey') => (c === 'black' ? '0 g' : c === 'white' ? '1 g' : '0.45 g');
  // Dark modules first, all in one path: fast to print and to read back.
  const modules = shapes.filter((s) => s.kind === 'rect' && s.fill === 'black') as Array<Extract<Shape, { kind: 'rect' }>>;
  if (modules.length) {
    out.push('0 g');
    for (const r of modules) out.push(`${X(r.x)} ${Y(r.y + r.h)} ${n(r.w * PT_PER_MM)} ${n(r.h * PT_PER_MM)} re`);
    out.push('f');
  }
  for (const s of shapes) {
    if (s.kind === 'rect' && s.fill !== 'black') out.push(`${fill(s.fill)} ${X(s.x)} ${Y(s.y + s.h)} ${n(s.w * PT_PER_MM)} ${n(s.h * PT_PER_MM)} re f`);
    else if (s.kind === 'line')
      out.push(`${s.grey ? '0.6' : '0'} G ${n(s.width * PT_PER_MM)} w ${s.dash ? `[${n(s.dash * PT_PER_MM)}] 0 d` : '[] 0 d'} ${X(s.x1)} ${Y(s.y1)} m ${X(s.x2)} ${Y(s.y2)} l S`);
    else if (s.kind === 'polygon') out.push(`${fill(s.fill)} ${s.points.map(([x, y], i) => `${X(x)} ${Y(y)} ${i ? 'l' : 'm'}`).join(' ')} h f`);
    else if (s.kind === 'circle') {
      // four Bézier quarters
      const k = 0.5523 * s.r;
      const { cx, cy, r } = s;
      out.push(
        `0 G [] 0 d ${n(s.width * PT_PER_MM)} w ${X(cx + r)} ${Y(cy)} m ` +
          `${X(cx + r)} ${Y(cy - k)} ${X(cx + k)} ${Y(cy - r)} ${X(cx)} ${Y(cy - r)} c ` +
          `${X(cx - k)} ${Y(cy - r)} ${X(cx - r)} ${Y(cy - k)} ${X(cx - r)} ${Y(cy)} c ` +
          `${X(cx - r)} ${Y(cy + k)} ${X(cx - k)} ${Y(cy + r)} ${X(cx)} ${Y(cy + r)} c ` +
          `${X(cx + k)} ${Y(cy + r)} ${X(cx + r)} ${Y(cy + k)} ${X(cx + r)} ${Y(cy)} c S`,
      );
    } else if (s.kind === 'text') {
      const size = s.size * PT_PER_MM;
      const font = s.bold ? '/F2' : '/F1';
      // centred text: the viewer measures nothing, so the width comes from the font tables
      const x = s.align === 'center' ? s.x - widthOf(s) / 2 : s.x;
      out.push(`BT ${s.grey ? '0.3' : '0'} g ${font} ${n(size)} Tf ${X(x)} ${Y(s.y)} Td (${esc(s.text)}) Tj ET`);
    }
  }
  return out.join('\n');
}

const widthOf = (s: Extract<Shape, { kind: 'text' }>) => textWidth(s.text, s.size, s.bold);

/** The whole PDF file. */
export function sheetPdf(layout: SheetLayout, title = 'QR stickers'): Uint8Array {
  const W = n(layout.pageMm.width * PT_PER_MM);
  const H = n(layout.pageMm.height * PT_PER_MM);
  const objects: string[] = []; // index i = object number i + 1
  const add = (body: string) => objects.push(body);
  add('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>');
  add(''); // pages, filled in below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  add(`<< /Title (${esc(title)}) /Creator (Campus Studio) /Producer (Campus Studio) >>`);
  const kids: number[] = [];
  for (const shapes of layout.pages) {
    const content = pageContent(shapes, layout.pageMm.height);
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const contentId = objects.length;
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`);
    kids.push(objects.length);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let file = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(file.length);
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(file.length);
  for (let i = 0; i < file.length; i++) bytes[i] = file.charCodeAt(i) & 0xff;
  return bytes;
}
