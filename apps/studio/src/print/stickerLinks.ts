// stickerLinks.ts — the address each printed sticker holds, and which stickers need printing. Small, so
// the Campus tab can count new / changed stickers without loading the PDF code.
import { campusPath, printState, projectFloors, projectOf, stickersToPrint, type PrintState, type QrRecord, type StudioDoc } from '@campus-nav/core';
import { VIEWER_URL } from '../design/PhonePreview';
import { getSession } from '../cloud/session';

/** The college's address in links: the campus chosen online, else the map's own campus id. */
export const stickerCampusId = (doc: StudioDoc): string => getSession().campusId ?? doc.floor.campusId;

/** What the code on a sticker opens: the viewer's address, the college, the sticker. */
export const stickerLink = (doc: StudioDoc, q: QrRecord): string => `${VIEWER_URL}${campusPath(stickerCampusId(doc))}/q/${q.shortId}`;

/** True when stickers would point at this computer (no public viewer address set for the Studio). */
export const linksAreLocal = (): boolean => /^https?:\/\/(localhost|127\.|\[::1\])/.test(VIEWER_URL);

/** Every sticker of the project, floor by floor in the order of the floors bar. */
export function allProjectStickers(doc: StudioDoc): QrRecord[] {
  return projectFloors(doc).flatMap((f) => [...f.floor.qrRecords].sort((a, b) => a.label.localeCompare(b.label) || a.shortId.localeCompare(b.shortId)));
}

export const printedOf = (doc: StudioDoc): Record<string, string> => projectOf(doc).printedStickers ?? {};

export function stickerPrintState(doc: StudioDoc, q: QrRecord): PrintState {
  return printState(q, stickerLink(doc, q), printedOf(doc));
}

export function stickersFor(doc: StudioDoc, onlyNewOrChanged: boolean): QrRecord[] {
  return stickersToPrint(allProjectStickers(doc), (q) => stickerLink(doc, q), printedOf(doc), onlyNewOrChanged);
}
