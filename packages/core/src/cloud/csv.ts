// csv.ts — reads a CSV file (as Excel / Google Sheets save it) into rows with their line numbers,
// so every import can say "line 14: …" for a bad row.

export interface RowError {
  line: number; // line in the file (the header is line 1)
  message: string;
}

/** The result of an import: good rows, rows with errors (left out), and warnings (kept). */
export interface CsvImport<T> {
  rows: T[];
  errors: RowError[];
  warnings: RowError[];
  /** The whole file can't be used (empty, missing columns). */
  fatal?: string;
}

/** Splits CSV text into cells. Quotes ("a, b"), doubled quotes, CRLF and a BOM are handled. */
export function parseCsv(text: string): Array<{ line: number; cells: string[] }> {
  const src = text.replace(/^﻿/, '');
  const out: Array<{ line: number; cells: string[] }> = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) out.push({ line: rowLine, cells: row.map((c) => c.trim()) });
    row = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"') quoted = true;
    else if (ch === ',') (row.push(cell), (cell = ''));
    else if (ch === '\r') continue;
    else if (ch === '\n') {
      endRow();
      line++;
      rowLine = line;
    } else cell += ch;
  }
  if (cell !== '' || row.length) endRow();
  return out;
}

/** "Room No." / "room_no" / "ROOM NO" → "room_no". */
export const columnKey = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/**
 * Rows as objects keyed by column. `columns` maps our name to the header names accepted for it;
 * missing required columns make the file unusable.
 */
export function csvRecords<K extends string>(
  text: string,
  columns: Record<K, { names: string[]; required?: boolean }>,
): { records: Array<{ line: number; get: (k: K) => string }>; fatal?: string } {
  const rows = parseCsv(text);
  if (!rows.length) return { records: [], fatal: 'The file is empty.' };
  const header = rows[0].cells.map(columnKey);
  const index = {} as Record<K, number>;
  const missing: string[] = [];
  for (const k of Object.keys(columns) as K[]) {
    const i = header.findIndex((h) => columns[k].names.map(columnKey).includes(h));
    index[k] = i;
    if (i < 0 && columns[k].required) missing.push(columns[k].names[0]);
  }
  if (missing.length) return { records: [], fatal: `The first line must name the columns. Missing: ${missing.join(', ')}. Found: ${rows[0].cells.join(', ') || 'nothing'}.` };
  return {
    records: rows.slice(1).map((r) => ({ line: r.line, get: (k: K) => (index[k] >= 0 ? (r.cells[index[k]] ?? '') : '') })),
  };
}
