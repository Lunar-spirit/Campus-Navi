# AR view — how it works and how to test it

## For visitors

1. Scan a sticker. On an ARCore Android phone in Chrome, the mode switch shows **AR**. iPhones and other
   phones never show it.
2. Choose AR, stand at the sticker and tap **Start AR**. If you have already walked on in 2D, the button reads
   **Scan sticker to start AR**: scan the sticker next to you first.
3. Point the phone at the floor right below the sticker until the ring appears, then tap **Set floor point**.
4. Stand in front of the sticker, face it, and tap **Done**.
5. Walk. Arrows cover the next ~18 m of the route, with turn markers at corners and a pin at the destination.
   Walls hide arrows behind them. When tracking is poor the arrows pause and a yellow note asks you to move the
   phone slowly.
6. At stairs, a lift or an entrance the arrows stop. Tap **I'm on Floor 2** and line up at the sticker
   suggested there. If there isn't one near the route, tap **Scan**.
7. **Line up again** at any sticker on the way corrects drift. The app records how far off it was.
8. **Exit AR** goes back to the 2D map at the same step.

## Design

- Pure maths in `packages/core/src/ar.ts`, with tests in `ar.test.ts`. Seen from above, AR space is just
  another drawing with (x, −z) as its (x, y). Lining up is a turn plus a shift. The floor tap fixes the
  shift. Facing the sticker fixes the turn, because its bearing is known. That direction is averaged with
  the camera→tap direction when the two agree within 30°.
- The route position comes from the AR position projected onto the route line. It never jumps more than 6 m
  back or 12 m ahead, and it never goes past a floor change you haven't confirmed. Within 0.5 m of one counts as
  being there.
- Raw camera access (`camera-access`, Chrome Android) plus `BarcodeDetector`: about once a second the camera
  image is checked for sticker codes. The code's vertical edges and its printed size give its distance, and that
  moves the line-up halfway towards the measured spot. Each sticker reading is logged as drift (`source: "qr"`).
- The look comes from the theme's `ar` section (Design Studio → *AR arrows*).
- three.js and the AR view are in `apps/viewer/src/ar/` and are built into `assets/ar/`. The service worker
  leaves them out, so AR needs a connection.
- Drift log: localStorage `campus-nav:ar-drift` (last 100 entries) and the console. Anonymous analytics will
  send it once step 9 exists.

## Survey tool (`/survey`)

Pick the sticker you're at and start. Line up the same way, then walk and tap **Mark here** at corners,
doors and stickers. Labels are optional. The path you walk is traced about once per meter. **Finish**, then
**Download JSON**. Points are in the floor's own meters, as drawn in the Studio, so you can compare them with
the drawing. Importing the file into the Studio is not built yet.

## Testing

- **Automated:** `npm run check:ar`, with the viewer running on 5180 (`npm run dev:http -w @campus-nav/viewer`).
  It uses a pretend WebXR phone (`scripts/xr-mock.js`) and saves screenshots to `screenshots/ar-*.png`.
- **Desktop, by hand:** install the *Immersive Web Emulator* extension (Meta) in Chrome. Open the viewer over
  `https://<laptop-ip>:5173` (`npm run dev:viewer`). In DevTools, open the *WebXR* tab and pick a phone or
  AR-capable device. Open a sticker link such as `/q/a3f9`, choose a destination, choose AR and tap Start AR. Use
  the emulator's room / plane view so hit tests find a floor, and move the device to walk.
- **On a phone:** an ARCore Android phone with Chrome, on the same Wi-Fi, at `https://<laptop-ip>:5173`. Accept
  the certificate warning, then allow the camera and AR when asked.
