# CLAUDE.md — Campus Indoor Navigation

Read at the start of every session. Build order: `docs/PLAN.md` (numbered goal prompts 0–12).
Background, data model and security details: `docs/MASTER-PLAN.md`. Where they differ, this file
and `docs/PLAN.md` win.

## Project

A mobile-first web app (PWA, no app store) that guides students and visitors through a
multi-building, multi-floor college campus, plus a desktop **Studio** where non-coders draw the
maps and restyle the viewer. Everything is data-driven: a new campus is new JSON (and an optional
theme), not new code.

- A visitor scans a QR sticker → the app knows where they are and which way they face.
- They pick or search a room → a route they follow in one of four navigation modes.
- Works offline after one visit; no login for maps.

## How to work (applies to every task)

- **Work autonomously in parts.** After each part: add or update tests, run `npm test` and
  `npm run build` (or `build:viewer` / `build:studio`; CI in `.github/workflows/ci.yml`), fix every failure, then `git commit` with a clear message.
- **Don't explain code. Don't ask questions unless truly blocked**; pick sensible defaults and
  list them at the end.
- **`packages/core/src/schema.ts` and `packages/core/src/theme.ts` change only when needed**, and
  always together with the Zod schema, the samples in `packages/core/samples/` and their tests.
- **Coordinate conversion only in adapter files**: Leaflet in the Studio
  (`apps/studio/src/map/adapter.ts`), MapLibre in the viewer (`apps/viewer/src/map/adapter.ts`).
  `repo-rules.test.ts` enforces this.
- **All visual values come from the theme** (colours, sizes, opacities, heights, camera, timings).
  No hard-coded styling values in map or UI code.
- **Lazy-load heavy code** (map engine, three.js, AR) with dynamic `import()`; keep the viewer's
  first load small (QR scans open it in a plain mobile browser tab, often on weak signal).
- **For any UI you change, take Playwright phone-size screenshots** (e.g. 375×812), look at them,
  and fix what looks wrong before committing. Use `npm run dev:http -w @campus-nav/viewer`
  (plain HTTP on port 5180) for screenshots; the HTTPS server is for real phones.
- **Finish every task with:** what you built, defaults chosen, what I must do by hand, and a
  short phone test checklist.

## Repo layout (npm workspaces)

```
packages/core/   shared logic + tests (Vitest): schema.ts, theme.ts, graph/route (A*), steps,
                 track (position along a route), navigation (mode-independent movement), samples/
apps/viewer/     visitor PWA (Vite + React + TS + Tailwind)        → npm run dev:viewer (HTTPS, --host)
apps/studio/     map-making + Design Studio desktop app (same stack) → npm run dev:studio
docs/PLAN.md     build order (goal prompts)       docs/MASTER-PLAN.md  background reference
```

Root scripts: `npm run dev:viewer`, `npm run dev:studio`, `npm test` (all workspaces), `npm run build`,
`npm run screenshots [filter]` (Playwright phone PNGs → `screenshots/`), `npm run check:nav` (walks the
route in a real browser: marker on the line, no camera jumps), `npm run check:facing` (Facing mode with
simulated phone sensors, permission and fallbacks), `npm run check:visitor` (links, fake-camera QR scan +
camera release, I'm lost, search, presets, favourites, share), `npm run check:studio` (trace a floor from a
plan image with clicks, check, route test, publish and route on it in the viewer, broken data caught; then add
Floor 2 with onion skin, auto-linked stairs and a sticker, and route up to it on the phone; also needs the Studio on 5174), `npm run check:design` (every Design control reaches the live preview, presets
photographed at phone size as `screenshots/design-preset-*.png`, warnings + "Fix for me", room kinds,
undo, autosave, theme files, look on the phone after sending; also needs the Studio). All need the viewer
on port 5180. `npm run check:decor` (Studio on 5174; starts its own viewer on 5186 reading `/maps/`: grid, snapping,
lawn and pillars, copy / paste, undo, solid-pillar warning, Design presets, then the same route with and without decoration, 2D / 3D and
search on the phone; screenshots `decor-*.png`). With a campus in `apps/viewer/.env.local` the 5180 viewer ignores `/maps/`, so
`check:studio` / `check:design` need `VIEWER_URL` pointing at a viewer started with `VITE_CAMPUS_ID` empty and `VITE_MAPS_URL=/maps/`. `npm run check:auto` (simulated motion sensors walk a 2-corner route: snaps at corners, arrives, halo,
wrong-turn warning + scan, Next correction, floor tap, iPhone refusal / no sensors → Steps). `npm run check:ar` (pretend
WebXR phone, `scripts/xr-mock.js`: no AR button without immersive-ar, line up at a sticker, arrows on the route and on the
floor, walls as boxes, walking moves the route, poor tracking hides arrows, drift logged, exit → same step in 2D, stairs
pause + line up upstairs, /survey file, AR files not precached; screenshots `screenshots/ar-*.png`). `npm run check:offline` builds the viewer, serves it on 5181 with the sample campus published as versioned
files, visits once, then in airplane mode routes Main Block Floor 1 → Science Block Floor 2 (also: Offline-ready
badge, sticker links fast on a slow connection, "New map available" and old files removed). `npm run check:student` and
`npm run check:cloud` start their own viewer (5182) / Studio (5183) against a stand-in Supabase: timetable, exam lookup
lockout, report, rollback on the phone; Studio sign-in, draft conflict, CSV imports, publish order, rollback, inbox
(screenshots `student-*.png`, `cloud-*.png`). `npm run check:team` (own Studio 5187 / viewer 5188; `scripts/stand-in.mjs` runs the real
migrations in PGlite behind a pretend Supabase, also used by check:cloud): roles, invites, floor lock message, merge and conflict, review with
the changes on the map, direct calls per role, second college, `/c/<campus>` links, guide and practice floor (screenshots `team-*.png`).
`npm run check:stickers` (own Studio 5189 / viewer 5190 against the stand-in): sticker PDF in one click, "only new or changed", the
PDF drawn by pdf.js and every code read back by jsQR at 8 px/mm (size ±0.3 mm) and at a phone camera's view from 1 m; scan and failed search
queued offline then sent, route, arrival, I'm lost, no personal fields; dashboard, one-click alias, publish, found on the phone; report statuses
(screenshots `stickers-*.png`, PDF `screenshots/stickers.pdf`).
`npm run check:a11y` (own viewer 5191: axe on every screen in the default, high-contrast and large-text looks, fails on serious / critical;
the route screen's accessibility tree in `screenshots/a11y-route-read-aloud.txt`; screenshots `a11y-*.png`). `npm run check:extras` (own viewer 5192, map files
served by the check, fake clock: closure detour and expiry, exam / event days, a tour first → last stop, voice with a stand-in speech engine, exits,
display settings; `extras-*.png`). `npm run check:visitors` (own Studio 5193 / viewer 5194: Closure and Exit tools, Visitors tab, sent to the phone,
detour there; `visitors-*.png`).
`npm run check:camera` (own viewer 5195: pretend rear camera showing sticker a3f9's code + pretend sensors: arrows stay down the corridor while
turning, a sticker in view corrects the position, the Map button shows the map and stops the camera, a floor with the Camera guide off switches to the map;
pretend WebXR phone: a sticker read re-anchors AR, lost tracking → Camera guide and back; then its own Studio 5196 / viewer 5197: switches per floor,
sent, the button only there; `camera-*.png`).
`npm run check:editor` (own Studio 5200: box / lasso / Shift selection, find, a wing copied to a new floor with +100 and stairs linked, routed there, floors
dragged into another order, broken link + Fix, undo of each step, turn / flip / nudge, bulk edit, groups, lock, layers, menu, palette, measure, clipboard in a second
tab, dragging 500+ things; `editor-*.png`).
`npm run check:keyboard` (own viewer 5202: a simulated phone keyboard, page shorter or only covered, on home, search, sticker, navigation: map view unchanged, results
above it, normal sheet back; floor fit in 2D / 3D, furthest zoom out, turning the phone; `keyboard-*.png`).
`npm run check:interface` (own Studio 5207 / viewer 5208: Interface settings from the Studio to the phone, live preview, both layouts in every mode, 44 px targets, fading,
choices kept and falling back; `interface-*.png`). `npm run screenshots:ui [folder name]` (every viewer screen → `docs/screenshots/<folder>/`; `LAYOUT=minimal`). Checks find moved controls
with `scripts/phone-ui.mjs`.
`npm run check:effects` (own Studio 5210 / viewer 5211: layouts and effects from the Studio to the phone, minimal effects, reduced motion, Kiosk, Explore, 44 px + axe per layout; `effects-*.png`).
`npm run check:speed` (builds, own viewer 5212, needs a graphics card, run it alone: frames a second with and without effects). `npm run screenshots:layouts [filter]` (5185 → `docs/screenshots/layouts/` + README).
`npm run check:tiltmap` (own viewer 5184: tilt-down mini map in Camera guide and pretend AR; `GPU=1` = graphics card; `tiltmap-check-*.png`), `npm run
screenshots:tiltmap [look… | all]` (5185, `tiltmap-*.png`).
`npm run check:themes` (own Studio 5198 / viewer 5199: 5 looks allowed with no high contrast (note, not a block) + default + a custom look in the Studio, sent;
on the phone exactly those, picking restyles at once and stays, fallback notes once, phone dark / light / more contrast; theme choice off → only the other
options; section hidden → no entry, phone dark mode and text size still apply; /dev/info; `themes-*.png`). `npm run screenshots:themes`
(every look at start, middle, 3D → `docs/screenshots/themes/` + README). `npm run check:supabase` checks the real project with the public key
(private tables refused, exam lookup locks after 5 wrong tries); setup steps in `docs/SUPABASE.md`.
Apps import shared code from `@campus-nav/core`; samples via `@campus-nav/core/samples/*`.

## Stack

- Node.js 24 LTS, npm workspaces, TypeScript (strict), Vite, React, Tailwind CSS v4
- **Always install with npm 10.9.2** (what Cloudflare Workers Builds uses; `packageManager` and `engines` in the root package.json):
  `npx -y npm@10.9.2 install <pkg> -w <workspace>`, never the local npm 11, which drops optional entries such as
  `@emnapi/runtime` from package-lock.json and makes Cloudflare's `npm ci` fail ("Missing … from lock file"). After any
  install, check `npx -y npm@10.9.2 ci` from scratch.
- Vitest + Zod in core; Playwright for UI screenshots
- Viewer map: **MapLibre GL 6** (rotation, tilt, 3D extrusions), lazy-loaded; style built from the
  theme in `apps/viewer/src/map/style.ts`; its worker is served as a plain file (see
  `apps/viewer/vite.config.ts`). Room labels are HTML (no font downloads). Studio map:
  **Leaflet 1.9** with `L.CRS.Simple` + leaflet-geoman.
- `@vitejs/plugin-basic-ssl` for HTTPS on local Wi-Fi (phone camera needs HTTPS)
- html5-qrcode (QR), vite-plugin-pwa (offline app, Workbox). Planned: three.js + WebXR (AR), Supabase
  (step 9), qrcode (also the sticker PDF in the Studio), Cloudflare Workers static assets + Cloudflare Access (hosting, Studio login)
- No custom backend. Until Supabase, published maps are static JSON + manifest.

## Data rules (never break these)

- Coordinates are **meters as `{ x, y }`** (x right, y up). Never pixels, never arrays.
  Map-library coordinate orders exist only inside the adapter files.
- **Stable IDs, never array indexes** (rooms like `B1-F2-R014`, separate from the label "214").
- **Every record carries `campusId`** (or belongs to a parent that does).
- Bearing = degrees clockwise from the top of the drawing.
- Edge lengths are computed from coordinates; edges work both ways unless `oneWay`.
- Turn rules: under 30° straight, 30°–150° left/right, over 150° U-turn.
- QR `shortId`s are random, permanent and unique across campuses; redrawing a map never
  requires reprinting stickers.

## Architecture rules

- **Navigation modes (Steps / Walk / Auto / Camera / AR) only drive one number: distance along the
  route** (`RouteTrack` in core). Marker, camera, instruction card and fading all derive from it.
  The marker is always on the route line.
- Routing, instructions, track, navigation and AR transform math are pure functions in core,
  with tests.
- Map layers are created once per floor/route; per-frame work only moves the marker/camera.
  Cancel animation frames on unmount. Target: steady 60 fps on a mid-range Android phone.
- Viewer URLs, each also behind `/c/<campusId>/` (that college's map; without it `VITE_CAMPUS_ID`; `router.ts` keeps the prefix, `data/campusLink.ts`): `/` (pick destination, `?from=`), `/q/:shortId` (scanned sticker), `/to/:roomId` (shared link),
  `/timetable`, `/exam`, `/report?room=` (student features, shown only when published / turned on),
  `/nav?from=…&to=…` (navigating; from = `qr:<shortId>` or a room id), `/dev/qr` (printable stickers), `/dev/info` (build settings, manifest URL, map version + source, app build, guidance modes per floor, clear cache), `/dev/record` (record a real walk for Auto mode),
  `/survey` (AR phones: mark real positions for the Studio).
  `/test-qr` (= `/dev/qr`): test QR codes for the live site. Hosting: two Cloudflare Workers with static assets, built from GitHub
  (`apps/*/wrangler.jsonc`, `npm run deploy:viewer|studio`, `docs/DEPLOY.md`); `not_found_handling: single-page-application`
  serves index.html for deep links; caching in `public/_headers` (hashed assets and versioned maps
  immutable, campus.json/sw.js/manifest always re-checked). Build-time env: `VITE_MAPS_URL` (map files folder, default
  `/maps/`), `VITE_PUBLIC_URL` (viewer), `VITE_VIEWER_URL` (Studio preview). Studio protected by Cloudflare Access only.
- Studio editing logic is pure and tested in `packages/core/src/editor/` (document, ops, lint, history,
  export/import, project); the Studio UI only turns clicks into meters (adapter) and calls it. Autosave: project
  in localStorage, plan images in IndexedDB (one per floor). "Send to the phone app" (dev only) writes the export
  into `apps/viewer/public/maps/` as a new map version (`B1-F2.v3.json`…, campus.json written last, old files
  removed); the viewer loads `/maps/campus.json` at startup and falls back to the sample (tests set
  `campus-nav:use-sample`).
- Campus: buildings are drawn in their own meters and placed on the site (offset + clockwise turn, `placePoint`
  in `campus.ts`); the outdoor layer (floor/building id `outdoor`) is in campus meters. Floors are joined by
  `connections` (stairs / elevator / entrance, with time costs). `planJourney` (`journey.ts`) routes across
  floors (keys `floorId|nodeId`) with floor-change steps; the track pauses at each change ("Tap when you reach
  Floor 2"). GPS (`gps.ts`) is an optional link from 3 control points; the dot shows only outdoors.
- Studio project (`editor/project.ts`): the floor being edited stays in the document's top-level fields; other
  floors are parked in `doc.project.floors` and `switchFloor` swaps them, so every editing op works unchanged.
  Buildings, placement, links, GPS points and the map version live in `doc.project`. Stickers are placed on a
  wall with `addStickerAt` (facing the corridor, leading to the path spot in front of them; ids unique campus-wide).
- Offline: a Workbox service worker keeps the app; the viewer keeps map files itself in Cache Storage
  `campus-nav-maps`: campus.json network first (no-store; the saved copy only when offline or no answer in 1.5 s, a late
  newer map offered as "New map available"), versioned files from the cache. The service worker never caches maps.
- Design tab (Studio): theme logic is pure and tested in `packages/core/src/design/` (presets, readability
  checks with fixes, one control per theme value, theme files, demo route). The theme lives in the Studio
  document (undo/autosave with the map) and is exported into campus.json as an override of the default.
  The phone preview is the real viewer in an iframe (`?preview=1`, served from 127.0.0.1:5180 so it runs in
  its own browser process); the Studio sends map + theme with postMessage and the viewer restyles in place
  (`restyle()` in style.ts, no map reload). The Studio dev server starts the viewer on 5180 if it isn't
  running. With no finished floor, "Send to the phone app" writes `maps/theme.json` (sample floor in that look).
- Rooms may use a campus's own kind (`type` = any lowercase id defined in the theme's `rooms.types`, with an
  icon); unknown kinds look like "other" and the linter warns.
- Decoration: `floor.decor` is its own array (polygon / rect / circle / line), never in the graph and never needing doors. Unset fields follow
  the block's preset in `theme.decor.presets`; colours are CSS or a link to the theme (`theme:<path>`). Pure code in `decor.ts` and
  `editor/decorOps.ts`. "Show in search" makes a block a destination at its nearest path point; "Solid" gives a linter warning where a path
  crosses it and an AR occluder (when it has a height).
- Studio grid (`editor/grid.ts`): per floor, only after calibration, saved in the Studio project and never published. Snap order: existing
  corners and walls, then the grid; Alt ignores both. Studio drafts may hold rooms without a door yet (`DraftFloorSchema`); export stays strict.
- Auto mode: step counting, gyro turn detection and the `AutoTracker` (snaps to route corners, never passes an
  un-turned corner or an unconfirmed floor change, learns step length between corners/scans, halo = uncertainty, missed /
  unexpected turn warnings) are pure in `packages/core/src/motion.ts`; the viewer hook `nav/useAutoTracking.ts` only feeds
  sensor events in and eases the distance. Walk recordings in `packages/core/samples/walks/` are replayed by the tests
  (steps within 5%, every marked turn found); record real ones with `/dev/record`.
- AR mode: alignment (tap the floor below a sticker, face it), route following, tracking trust, floor arrows / turn
  markers / pin, wall boxes, drift and QR-size refinement are pure in `packages/core/src/ar.ts` (AR space seen from above
  = (x, −z) as a drawing). The viewer starts the WebXR session from the tap (`nav/ar.ts`: hit-test + DOM overlay, optional
  camera-access); three.js and the AR view live in `src/ar/` (lazy, built into `assets/ar/`, left out of the precache).
  `ArExperience` sets the nav engine distance from the AR position; at stairs it pauses, then lines up at a sticker
  upstairs; drift goes to localStorage `campus-nav:ar-drift`. Desktop testing: Immersive Web Emulator (`docs/AR.md`).
- Guidance modes (step 13): `campus.json` `guidance` (AR / Camera guide per campus, building, floor; missing = off), pure in
  `packages/core/src/guidance/` (settings + readiness, camera projection `cameraGuideFrame`, sticker pose from its corners and AR re-anchoring,
  corridor snapping, straight-walk, look-up, stairs ahead, tilt-down mini map `tiltMap.ts`). Studio: Campus tab → Guidance modes (`GuidancePanel.tsx`,
  `editor/guidanceOps.ts`); only owners / publishers (trigger `guard_guidance`, logged as `guidance` in the history). Viewer: nav mode `camera`
  (`src/camera/`, lazy, `assets/camera/`, not precached: rear camera only while shown and visible, QR by `BarcodeDetector` or jsQR in a worker,
  frames never leave the phone), moved by the Auto tracker and turned by the Facing heading; a floor with the mode off
  → Auto + note. AR (`ArExperience`): a read sticker re-anchors it (`reanchorFromSticker`), lost tracking 2 s → Camera guide overlay, back on the same step.
- Tilt-down mini map (step 15; AR and Camera guide, no corner map): `TiltMapDetector` (hysteresis), `unfoldFrame` (animation as numbers), view and marks,
  `nextTurnPill`, `edgePointer` are pure in `guidance/tiltMap.ts`; `src/camera/TiltMap.tsx` runs one 0 → 1 number and reports it so the path sinks in step
  (`--path` / `--sink`, AR `ArRunner.setPath`), `tiltMapPaint.ts` draws on a 2D canvas. Values and thresholds: theme `tiltMap` (colours may be `theme:` links,
  read with `tiltMapLook`). Position and sensors never stop under it. Visitor switches `tiltMap`, `tiltVibrate` in `campus-nav:display`.
- Screen size and keyboard: the app is `.app-screen` (100dvh, or `--app-height` while a keyboard covers the page; `data/keyboard.ts`, pure part `keyboardState.ts`,
  tested; viewport meta `interactive-widget=resizes-content`). Never use 100vh or size things from the keyboard-open height. Sheets with a search bar are
  collapsed or expanded (`useSearchSheet`: focus / typing expands; keyboard closed, Escape or a tap on the map collapses); the map's covered area is always
  the collapsed sheet. The camera is fitted only on first load, floor change, new destination / route and Overview, never on a resize (a view placed while the keyboard was
  up is placed again once it closes). Fit maths (free boxes beside / below the buttons, pitch, furthest zoom out = `camera.minFitShare`) in core `fit.ts`.
- Respect `prefers-reduced-motion`.
- Camera modes: Facing (default; map turns with the phone: sticker anchor + gyro + corridor
  alignment, compass only a hint; falls back to Route-up), North-up, Route-up, Free. Sensors run
  only while Facing is chosen; heading fusion lives in `packages/core/src/heading.ts`.
- Security (from Supabase on): browser checks are never protection; only Row Level Security,
  default deny on every table. All database code in one `storage.ts` per app (`apps/studio/src/state/storage.ts`,
  `apps/viewer/src/data/storage.ts`; `repo-rules.test.ts` enforces it). Secrets only in `.env.local` (never committed).
- Supabase: SQL in `supabase/migrations/` (run in the SQL editor, in order), tested in a real Postgres (PGlite) by
  `packages/core/src/db/rls.test.ts` with no automatic table grants: every table needs an explicit GRANT matching its
  policies (`20261208000000_table_grants.sql`), as on new Supabase projects. Roles viewer < editor < publisher < owner in `campus_members` (`has_role()` in every
  policy). Visitors (anon) have no table rights, only the functions `exam_lookup` (5 wrong tries lock a USN for 15 min, 60 an
  address for 1 h; PINs bcrypt-hashed; `exam_seats` has no policies), `submit_report`, `log_events` and `sticker_campus`. `save_draft(campus, doc, expected)`
  refuses a stale version (`draft_conflict`). Publish = versioned files in the public bucket `published/<campusId>/`, then
  `record_publish`, then campus.json (manifest with `themeFile`, `timetableFile`, `features`); rollback = `set_live_version`
  + re-upload that campus.json. Plan images: private bucket `blueprints/<campusId>/<floorId>`. Pure parts in
  `packages/core/src/cloud/` (CSV + imports with row errors, timetable + highlighted class, `buildPublication`). The viewer
  reads maps from `VITE_MAPS_URL`, else Supabase `published/<VITE_CAMPUS_ID>/`, else `/maps/`; the bundled sample only when
  no campus is configured (a configured campus that can't load says so; production). Studio publish/rollback re-read the
  public campus.json to confirm phones see the new version.
- Store only data a feature needs. Student data (timetables are public; exam seating is private)
  only with written college approval, server-side and rate-limited.

- Several people (step 10): one draft per campus; pure parts in `packages/core/src/team/` (3-way merge per floor, visual diff, history in words,
  guide, practice floor, campus links), Studio sync in `cloud/sync.ts` + `useTeam.ts`, review in `src/review/` (lazy). The first edit of a floor takes
  its lock (`lock_floor`, 3 min, renewed every 30 s, given back after 10 min idle); `save_draft` refuses a floor someone else holds. Merge base in
  IndexedDB, else `draft_snapshots` (last 40). Reviews copy the saved draft on the server; `require_review` makes `record_publish` accept only approved ones.
  New tables have no write grants: everything goes through functions that check `has_role()`.
- Other colleges: sign-up → `create_campus`; no policy crosses campuses. Sticker ids are unique over all of them (`stickers`, saved copies get new
  codes); an unknown sticker asks `sticker_campus` and opens that college's link with a full page load. Saved maps, recents, favourites are per campus.
  Student data needs `student_data_allowed`, set only by the platform owner (`platform_admins`, added by hand in SQL), checked in the database.
- Stickers and analytics (step 11): sticker sheets in mm and a small PDF writer in `packages/core/src/print/` (`@campus-nav/core/print`,
  loaded only when printing, with `qrcode`; `print/select.ts` decides new / changed from `project.printedStickers`). Anonymous events, the
  offline queue rules, dashboard counts and failed search → alias are pure in `packages/core/src/stats/`. Viewer: `data/events.ts` (tiny,
  `logEvent`) lazy-loads `data/eventQueue.ts` (IndexedDB `campus-nav-events`, batches through `log_events` in storage.ts); no events from the
  preview, the bundled sample, without Supabase, or with Do Not Track / GPC. Events hold the day only. Database: `events` has no policies and
  no grants; `log_events` (anon, checked, rate limited) writes, `event_summary` (members) reads daily counts. Studio: Campus tab → Print
  stickers; Online → Dashboard (full view over the map); Online → Reports with statuses new / seen / done / ignored and a note.
- Accessibility and extras (step 12): closures (path lines, an area, stairs / lifts; `until` and optional `from`), events (days, places, tours),
  tours, exam days, campus `language` and `exitsSignOff` live in campus.json; exits (`floor.exits`) in the floor files. Pure and tested in
  `packages/core/src/extras.ts` (active closures by a time passed in, never `Date.now()` inside; `planJourney(..., { now })` routes round them and
  lists `detours`), `voice.ts` (sentences in en / hi / kn from `Step.parts`, voice choice) and `editor/extrasOps.ts` (Studio edits, kept in
  `doc.project.extras`, merged per item by `team/parts.ts`). Viewer: closures drawn as map layers, exits / event places / tour stops as HTML pins;
  the app re-plans when a closure starts or ends (timer to the next change). Exits are shown only after sign-off, always under `EXITS_DISCLAIMER`,
  never routed to. Display choices (`data/display.ts`, localStorage `campus-nav:display`): high contrast = the theme's high-contrast preset over
  the campus look, text scale from `theme.access` (root font size; map buttons keep their size via `.map-chrome`), reduce motion, voice. Speech
  (`nav/speech.ts`) is lazy. Screen readers: the visible instruction is hidden from them and a polite live region says "Step n of m: …"; the step
  list is an `<ol>` with `aria-current="step"`; map labels are `aria-hidden` (lists on each screen say the same).
- Viewer display options (step 14): 15 built-in looks in `packages/core/src/design/presets.ts` (`fromPalette` writes every theme field; they are
  also the Design tab's "Start from a look"), SVG thumbnails from theme data (`design/thumbnail.ts`, no map engine), and the choice rules in
  `design/viewerThemes.ts` (`displayRules`: section shown (`showSettings`), theme picker (`themeChoice` and 2+ looks), options (`options`: text size,
  reduce motion, high contrast switch); offered = allowed ∪ default ∪ light/dark pair, none compulsory; saved choice (only with the picker), else
  prefers-contrast → high contrast, else the pair by prefers-color-scheme, else the default; a saved look or option no longer allowed → default + note
  once (`allowedDisplayChoices`, `displayDroppedNote`);
  campus room kinds carried into every look; "Keep campus brand" = campus accent + typeface, never on high contrast). campus.json `viewerThemes`
  (missing = only the campus look, no picker, every option shown). Studio: `doc.project.viewerThemes` (owners / publishers only, trigger `guard_viewer_themes`,
  history kind `viewer_themes`) and `doc.project.customThemes` (any editor; changes over the built-in default), ops in
  `editor/viewerThemeOps.ts`, UI `design/ViewerThemesPanel.tsx` + `EditingLookBar.tsx` (the Design controls edit the campus look or a custom one).
  Viewer: `data/viewerTheme.ts` (choice per campus in `campus-nav:display` `themes`, notes said in `noted`, media queries; `getShownDisplay()` =
  the choices as they apply, used by the look, `main.tsx` and reduced motion; nothing dropped before the map loads), /dev/info "Display settings in effect", `useTheme.ts` (`viewerLook` then display
  choices), the grid in `DisplaySettings.tsx`; `main.tsx` adds `theme-switching` for a 0.35 s colour transition (not with reduced motion).
- Studio editor (step 16): pure parts in `packages/core/src/editor/`: `selection.ts` (an `Item` = kind + id; regions, by kind, find, groups, lock / hide, layers),
  `transform.ts` (move / rotate / flip / scale with sticker bearings, snapping, align), `clipboard.ts` (copy, paste with new IDs and sticker codes, +100, same
  staircase; pastes on the open floor), `bulk.ts`, `floors.ts` (order, heights, duplicate, move, delete), `links.ts` (`lintLinks`, `fixIssue`). `doc.arrange` (per
  floor) and `doc.layers` are never published. Studio: `src/editing/` (`useEditing.ts` = selection + clipboard; `appCommands.ts` = the ONE list of actions read by
  the keyboard, right-click menu, palette and shortcuts sheet: add new actions there), `panels/FloorsPanel.tsx`, `map/Overview.tsx`. `StudioMap` redraws the
  content only on edits; selecting restyles what changed, and a drag moves one light outline and edits once on release. Clipboard: localStorage `campus-studio:clipboard`.
- Viewer layouts and Interface settings (step 17, reasons in `docs/ui-audit.md`): campus.json `viewerInterface` (missing = `DEFAULT_VIEWER_INTERFACE`, Classic). Rules pure in
  `packages/core/src/design/viewerInterface.ts` (`pickInterface`), Studio ops in `editor/viewerInterfaceOps.ts`, UI `design/InterfacePanel.tsx` (owners / publishers only, trigger
  `guard_viewer_interface`, history kind `viewer_interface`). Viewer: `src/layouts/` (lazy; `classic.tsx`, `minimal.tsx` only arrange the shared parts in `components/navParts.tsx`,
  `MapButtons.tsx`, `DestinationSearch.tsx`, `MoreSheet.tsx`; a new layout = a new file + an entry in `LAYOUT_IDS`), `data/viewerInterface.ts` (`useInterface`). Every optional element must hide from
  the screen and from More. Rarely used controls go in More, never on the map. Sizes, spacing and densities: theme `layout`; icons only from `screens/icons.tsx`.
- Layouts and effects (step 18): `LAYOUT_IDS` also has dashboard, immersive, kiosk; `viewerInterface.effects` (`EFFECT_IDS`; default only skeleton) and `kioskResetS`. Pure in core: `design/effects.ts`
  (labels, `MINIMAL_EFFECTS`, `FULL_EFFECTS`, `greeting`, `kioskIdle`), `stack.ts` (floor stack and X-ray geometry), `design/logo.ts` (splash lines), `explore.ts` (own tour, achievements); sizes and timings: theme `effects`. Viewer:
  `src/effects/` (lazy), `<html data-fx data-layout>` set in `main.tsx` (styles in `index.css` hang on them), `effects/morph.ts` (View Transitions, plain change without them), `MapView` props `orbit`, `focusRoomId`, `fly`, `arrivalFx`,
  `still` (kiosk: whole floor / route instead of following), `covered`. Every effect checks `usePrefersReducedMotion`. Kiosk link `/kiosk/…` (after `/c/<campus>`; `campusLink.ts` `KIOSK_LINK`, `KIOSK_FROM`; the router keeps it), never offered to
  visitors; it saves nothing. Studio: `design/InterfacePanel.tsx`, `KioskLink.tsx`; a layout is previewed with `setPreviewLayout` (`previewChannel.ts`). Never read sizes of the page in per-frame code (`LabelLayer`, `MapView` keep them from `resize`).
- Practice floor: a separate Studio document (`campus-studio:practice`), never online, never mixed with the real project.

## Decisions (change only on purpose, and update docs/PLAN.md)

QR stickers for indoor position (no indoor GPS) · GPS dot outdoors only · rooms as shapes, paths as
a hand-placed node/edge graph · MapLibre in the viewer, Leaflet in the Studio · theme-driven look, visitors pick from the looks and display options the campus offers (none compulsory; the campus may hide them) ·
Steps / Walk / Auto (motion sensors) / Camera guide / AR navigation modes, AR only where `immersive-ar` is
supported, Camera guide and AR only where the campus turns them on · static versioned map files + manifest, offline after one visit · Cloudflare Workers (static assets)
hosting · Supabase for accounts, drafts and publishing.
