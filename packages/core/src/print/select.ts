// select.ts — which stickers need printing: the Studio remembers, per sticker, what was on the sheet it
// last printed (link, label, size, height, facing). New stickers and ones whose printed look changed
// are "to print"; moving a sticker a few centimetres along the same wall is not a change.

import type { QrRecord } from '../schema';

/** What a printed sticker shows; a different value means the paper on the wall is out of date. */
export function stickerPrintKey(q: QrRecord, link: string): string {
  return [link, q.label.trim(), q.sizeMm, q.heightM.toFixed(2), Math.round(q.bearing)].join('|');
}

export type PrintState = 'new' | 'changed' | 'printed';

/** new: never printed; changed: printed, but its link, label, size, height or facing changed since. */
export function printState(q: QrRecord, link: string, printed: Record<string, string>): PrintState {
  const before = printed[q.shortId];
  if (before === undefined) return 'new';
  return before === stickerPrintKey(q, link) ? 'printed' : 'changed';
}

/** The stickers to print: all, or only new and changed ones. */
export function stickersToPrint<T extends QrRecord>(all: T[], linkOf: (q: T) => string, printed: Record<string, string>, onlyNewOrChanged: boolean): T[] {
  return onlyNewOrChanged ? all.filter((q) => printState(q, linkOf(q), printed) !== 'printed') : all;
}

/** The record after printing these stickers (stickers no longer on the map are forgotten). */
export function markPrinted<T extends QrRecord>(printed: Record<string, string>, done: T[], linkOf: (q: T) => string, onMap: Set<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, key] of Object.entries(printed)) if (onMap.has(id)) out[id] = key;
  for (const q of done) out[q.shortId] = stickerPrintKey(q, linkOf(q));
  return out;
}
