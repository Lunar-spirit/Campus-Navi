// qrReader.ts — finds sticker codes in the camera picture, with their four corners (in video pixels:
// top-left, top-right, bottom-right, bottom-left), so the Camera guide can work out where the phone is.
// Uses the browser's BarcodeDetector where there is one (Android Chrome), else jsQR in a worker on a
// smaller copy of the frame. Frames never leave the phone. Loaded only with the Camera guide.
export interface QrHit {
  text: string;
  corners: Array<{ x: number; y: number }>;
}

export interface QrReader {
  read(video: HTMLVideoElement): Promise<QrHit[]>;
  close(): void;
}

type Detector = { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string; cornerPoints: Array<{ x: number; y: number }> }>> };
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

const WORKER_WIDTH = 640; // frames are shrunk to this width for jsQR (codes 2 m away still read)

export async function createQrReader(): Promise<QrReader> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (Native && (await Native.getSupportedFormats?.().catch((): string[] => []))?.includes('qr_code')) {
    const detector = new Native({ formats: ['qr_code'] });
    return {
      read: async (video) => (await detector.detect(video)).filter((c) => c.cornerPoints?.length === 4).map((c) => ({ text: c.rawValue, corners: c.cornerPoints })),
      close: () => {},
    };
  }
  const worker = new Worker(new URL('./qrWorker.ts', import.meta.url), { type: 'module' });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  let next = 1;
  const waiting = new Map<number, (hits: QrHit[]) => void>();
  worker.onmessage = (e: MessageEvent<{ id: number; hits: QrHit[] }>) => {
    waiting.get(e.data.id)?.(e.data.hits);
    waiting.delete(e.data.id);
  };
  return {
    read(video) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return Promise.resolve([]);
      const s = Math.min(1, WORKER_WIDTH / vw);
      canvas.width = Math.round(vw * s);
      canvas.height = Math.round(vh * s);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const id = next++;
      return new Promise<QrHit[]>((resolve) => {
        waiting.set(id, (hits) => resolve(hits.map((h) => ({ text: h.text, corners: h.corners.map((c) => ({ x: c.x / s, y: c.y / s })) }))));
        worker.postMessage({ id, width: img.width, height: img.height, data: img.data.buffer }, [img.data.buffer]);
      });
    },
    close: () => worker.terminate(),
  };
}
