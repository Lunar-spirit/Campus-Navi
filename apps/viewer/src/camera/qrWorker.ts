// qrWorker.ts — reads QR codes from camera frames off the main thread (phones without BarcodeDetector,
// like iPhones). Frames arrive as pixels, are read here and dropped; nothing is stored or sent anywhere.
import jsQR from 'jsqr';

self.onmessage = (e: MessageEvent<{ id: number; width: number; height: number; data: ArrayBuffer }>) => {
  const { id, width, height, data } = e.data;
  const code = jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: 'dontInvert' });
  const hits = code
    ? [{ text: code.data, corners: [code.location.topLeftCorner, code.location.topRightCorner, code.location.bottomRightCorner, code.location.bottomLeftCorner] }]
    : [];
  (self as unknown as Worker).postMessage({ id, hits });
};
