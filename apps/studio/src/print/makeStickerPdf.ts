// makeStickerPdf.ts — loaded only when someone prints: the QR library and core's sheet + PDF code.
// Each code is the sticker's link with medium error correction (survives a scuff), printed at the
// sticker's exact size in millimetres.
import QRCode from 'qrcode';
import { layoutStickerSheet, sheetPdf, type SheetLayout } from '@campus-nav/core/print';
import { projectFloorName, type QrRecord, type StudioDoc } from '@campus-nav/core';
import { stickerLink } from './stickerLinks';

export function makeStickerPdf(doc: StudioDoc, stickers: QrRecord[], title: string): { pdf: Blob; layout: SheetLayout } {
  const items = stickers.map((q) => {
    const link = stickerLink(doc, q);
    const m = QRCode.create(link, { errorCorrectionLevel: 'M' }).modules;
    return { sticker: q, link, place: projectFloorName(doc, q.floorId), matrix: { size: m.size, dark: (r: number, c: number) => !!m.get(r, c) } };
  });
  const layout = layoutStickerSheet(items, title);
  const bytes = sheetPdf(layout, title);
  return { pdf: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }), layout };
}
