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
7. **Line up again** at any sticker on the way corrects drift. The app records how far off it was. On phones
   with raw camera access a sticker the camera sees corrects it by itself (position and facing), no tap.
8. Tracking lost for 2 s (dark corridor, plain walls): the **Camera guide** takes over on the same step (path
   drawn from the gyro and step counting) with a yellow note; when AR finds the floor again it takes back over.
9. Walking onto a floor where AR is turned off in the Studio ends AR: "AR isn’t available on this floor".
10. **Exit AR** goes back to the 2D map at the same step.

## Design

- Pure maths in `packages/core/src/ar.ts`, with tests in `ar.test.ts`. Seen from above, AR space is just
  another drawing with (x, −z) as its (x, y). Lining up is a turn plus a shift. The floor tap fixes the
  shift. Facing the sticker fixes the turn, because its bearing is known. That direction is averaged with
  the camera→tap direction when the two agree within 30°.
- The route position comes from the AR position projected onto the route line. It never jumps more than 6 m
  back or 12 m ahead, and it never goes past a floor change you haven't confirmed. Within 0.5 m of one counts as
  being there.
- Raw camera access (`camera-access`, Chrome Android) plus `BarcodeDetector`: about once a second the camera
  image is checked for sticker codes. The code's four corners and its printed size give the sticker's whole pose
  (`stickerPoseFromCorners`, `stickerInXr`, `reanchorFromSticker` in `packages/core/src/guidance/stickerPose.ts`):
  where it is and which way it faces in AR space. That moves the line-up 80% of the way there and turns it 60% (more
  than 5 m or 40° off = a misread, ignored). A reading seen too small, too far (6 m) or too much from the side (65°)
  falls back to the older distance-only fix. Each sticker reading is logged as drift (`source: "qr"`, with the turn).
- Tracking lost (`ArTrackingGate` not steady) for 2 s while navigating → `onTrackingLost(true, heading)`: the app
  anchors the compass to the last AR facing and draws the Camera guide over AR (Auto-mode steps move the route);
  when tracking is steady again the AR follower starts from that distance.
- AR is offered only where the guidance settings turn it on (`guidanceForFloor`, Studio → Campus → *Guidance modes*).
- The look comes from the theme's `ar` section (Design Studio → *AR arrows*).
- three.js and the AR view are in `apps/viewer/src/ar/` and are built into `assets/ar/`. The service worker
  leaves them out, so AR needs a connection.
- Drift log: localStorage `campus-nav:ar-drift` (last 100 entries) and the console. Anonymous analytics will
  send it once step 9 exists.

## Camera guide (every phone)

No WebXR needed (iPhones too): the rear camera full screen with the route drawn in perspective on the floor
(`cameraGuideFrame` in `packages/core/src/guidance/camera.ts`), turned by the Facing heading (gyro + sticker anchor),
moved by Auto mode's step counting. Point the phone at the floor for the mini map, raise it for the path (setting
*Tilt-down mini map*; the same in AR; look: the theme's `tiltMap` section; check: `npm run check:tiltmap`). Codes in the picture are read with `BarcodeDetector` or jsQR in a worker (`apps/viewer/src/camera/`,
built into `assets/camera/`, not precached) and correct the position and heading with no tap. The camera runs
only while the view is shown and the page is visible; frames never leave the phone. Look from the theme's
`cameraGuide` section (Design Studio → *Camera guide*). Check: `npm run check:camera`.

## Survey tool (`/survey`)

Pick the sticker you're at and start. Line up the same way, then walk and tap **Mark here** at corners,
doors and stickers. Labels are optional. The path you walk is traced about once per meter. **Finish**, then
**Download JSON**. Points are in the floor's own meters, as drawn in the Studio, so you can compare them with
the drawing. Importing the file into the Studio is not built yet.

## Testing

- **Automated:** `npm run check:ar`, with the viewer running on 5180 (`npm run dev:http -w @campus-nav/viewer`).
  It uses a pretend WebXR phone (`scripts/xr-mock.js`) and saves screenshots to `screenshots/ar-*.png`.
  `npm run check:camera` also drives the pretend phone: a sticker read during AR re-anchors it, and lost tracking
  hands over to the Camera guide and back on the same step.
- **Desktop, by hand:** install the *Immersive Web Emulator* extension (Meta) in Chrome. Open the viewer over
  `https://<laptop-ip>:5173` (`npm run dev:viewer`). In DevTools, open the *WebXR* tab and pick a phone or
  AR-capable device. Open a sticker link such as `/q/a3f9`, choose a destination, choose AR and tap Start AR. Use
  the emulator's room / plane view so hit tests find a floor, and move the device to walk.
- **On a phone:** an ARCore Android phone with Chrome, on the same Wi-Fi, at `https://<laptop-ip>:5173`. Accept
  the certificate warning, then allow the camera and AR when asked.
