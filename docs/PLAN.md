# Short prompts

Goal-based prompts: each says what to build and when it's done; Claude Code decides how. Run them in order, one fresh Claude Code session each. After each, do the one-line phone check, then push.

## 0. Working rules (run once)

First export the Master Plan tab again and save it over `docs/PLAN.md`.

```text
Update CLAUDE.md from docs/PLAN.md, and add a "How to work" section that applies to every future task:
- Work autonomously in parts. After each part: add or update tests, run npm test and npm run build, fix failures, commit with a clear message.
- Don't explain code. Don't ask me questions unless blocked; pick sensible defaults and list them at the end.
- Change packages/core/schema.ts or theme.ts only when needed, always together with the Zod schema, samples and tests.
- Coordinate conversion only in adapter files (Leaflet in the Studio, MapLibre in the viewer). All visual values come from the theme.
- Lazy-load heavy code (map engine, three.js, AR); keep the viewer's first load small.
- For any UI you change, take Playwright phone-size screenshots, look at them, and fix what looks wrong.
- Finish every task with: what you built, defaults chosen, what I must do by hand, and a short phone test checklist.
```

## 1. Map upgrade: rotation, 3D, themes, mode switch

```text
Follow CLAUDE.md.

Goal: replace Leaflet with MapLibre in the viewer (the Studio stays on Leaflet) without losing any current navigation behaviour, and make the map feel like a game map that can be restyled without code.

Must have:
- A theme in packages/core/theme.ts covering every visual value (map, rooms per type, labels, walls, route, marker, fading, 3D heights, camera, UI), with a polished default; optional theme in campus.json.
- Camera modes: North-up, Heading-up (rotates to the route direction, no compass, tilted), Free (rotate and tilt gestures, reset-to-north button). 2D/3D toggle with extruded rooms and walls.
- Labels always upright and decluttered; works offline.
- Navigation mode switch Steps / Walk / Auto / AR, built so each mode only drives "distance along the route". Auto shows "coming soon". AR is visible only where immersive-ar is supported, also "coming soon".
- Smooth on a mid-range Android phone; map engine lazy-loaded.

Done when: everything that worked before still works, heading-up turns smoothly at corners, changing the default theme changes the look with no other code edits, and screenshots in North-up, Heading-up and 3D look polished.
```

**Check:** walk a route in Heading-up, rotate in Free mode, toggle 3D.

## 2. QR start, scanner, search

```text
Follow CLAUDE.md.

Goal: a visitor scans a QR sticker (normal camera or in-app), sees where they are, searches or picks a destination, and navigates.

Must have:
- Links /q/:shortId and /to/:roomId that work on refresh; a friendly screen for unknown stickers.
- First instruction relative to the sticker's facing direction.
- In-app scanner that fully releases the camera after scanning; "I'm lost" rescan mid-route keeps the destination.
- Typo-tolerant search over labels, names and aliases; hidden rooms never shown.
- Visitor presets (Admissions, Principal, Restrooms, Canteen; nearest one when there are several), share links, recents and favourites, arrival screen.
- A dev page that shows the sample stickers as printable QR codes.

Done when: printed test stickers open the right start on my phone, the first instruction points the right way, and search finds rooms by alias and with a typo.
```

**Check:** stick 3 printed codes on a wall, scan each, try "I'm lost" mid-route.

## 3. Studio: draw real floors

Have ready: a floor plan image and one wall you've measured.

```text
Follow CLAUDE.md.

Goal: in apps/studio, a non-coder traces a real floor from a floor plan image and exports JSON the viewer routes on, with no typed coordinates.

Must have:
- Plan image background with opacity; scale calibration by drawing over a wall of known length.
- Draw and edit rooms with a details form (label, name, type, aliases, hidden) and stable IDs.
- Corridor paths with snapping; auto-suggested doors I can accept or move; walls generated with door openings; landmarks.
- Undo/redo and autosave.
- Linter with plain-English issues and "show me"; route tester using the same core routing as the viewer.
- Export and import validated by the schema, blocked while there are errors; the viewer can load exported maps.

Done when: I map my real floor in under an hour, walk a route from it on my phone, and deliberately broken data (missing door, floating node, duplicate label) is caught.
```

**Check:** calibrate, then measure a different known wall (within about 3%); export and walk one route.

## 4. Design Studio

```text
Follow CLAUDE.md.

Goal: a Design tab in the Studio where anyone restyles the viewer through the theme, with a live phone preview, saved per campus.

Must have:
- Live preview of the real viewer in a phone frame, playing a demo route.
- Presets: Clean, Dark, High contrast, Pastel, Game, Minimal.
- Controls for every theme field, grouped sensibly, including custom room types with icons.
- Readability warnings (contrast, tiny labels, route colour too close to rooms) with a "Fix for me" button.
- Import/export theme, undo/redo, autosave.

Done when: every control changes the preview instantly, all presets look polished in screenshots, and the chosen theme shows on my phone after export.
```

**Check:** pick the Game preset and walk a route on your phone.

## 5. Floors, campus, stickers, offline

Have ready: a second floor's plan and a campus site plan (or an OpenStreetMap export).

```text
Follow CLAUDE.md.

Goal: routes across floors, buildings and outdoor paths; precise sticker placement; full offline use.

Must have:
- Buildings and floors with elevations; onion-skin view; linked stairs and elevators with time costs; step-free routing.
- Outdoor layer from a site plan with placed and rotated buildings, outdoor paths and entrances; optional GPS link from 3 control points, with a GPS dot shown only outdoors.
- Sticker tool: place on a wall, bearing set automatically, height and printed size, suggested spots at junctions, stairs, entrances and every 15-20 m.
- Floor- and building-change steps, "Tap when you reach Floor 2".
- Works offline after one visit: versioned map files, an "Offline-ready" badge, a "New map available" banner; QR links stay fast in iPhone Safari.

Done when: a route from building A floor 1 to building B floor 2 works on my phone in airplane mode after one visit.
```

**Check:** that route in airplane mode; a sticker's first instruction points away from its wall.

## 6. Deploy

Have ready: a free Cloudflare account connected to GitHub.

```text
Follow CLAUDE.md.

Goal: viewer and Studio live on HTTPS (Cloudflare Pages), deployed automatically from GitHub.

Must have:
- Deep links work on refresh; correct caching for app, manifest and map files.
- CI that runs tests and build on every push.
- Map location set by an environment variable.
- Studio protected with Cloudflare Access (no in-app password).
- Test QR page for the live domain.
- docs/DEPLOY.md with the exact dashboard clicks I need, custom subdomain setup and rollback.

Done when: pushing to main updates both sites and the viewer works on mobile data.
```

**Check:** scan a live QR on mobile data; open the Studio in a private window and get the email-code screen.

## 7. Auto mode (motion sensors)

```text
Follow CLAUDE.md.

Goal: fill the Auto mode slot. The position moves along the route by itself using the phone's motion sensors (no camera, no GPS).

Must have:
- A /dev/record page to record real walks with ground-truth taps (turns, stickers), and replay tests that run on committed recordings.
- Step counting; gyroscope turn detection that snaps to the route's corners; reset at every QR scan; step length learned between scans; an uncertainty halo around the marker.
- Floors still confirmed by tap; possible off-route warning suggesting a scan.
- iPhone motion permission from a tap, falling back to Steps if denied; manual correction by drag or Next/Back.
- Sensors run only while Auto is active; if AR is running, use AR tracking instead.

Done when: committed walks replay within 5% step error with every turn detected, and on a real 50 m route with 2 turns the card advances at the right corners and ends within about 3 m of the door.
```

**Check:** record 3 walks first; then walk a route in Auto, stand still for 20 s, and scan a sticker mid-route.

## 8. AR view

Have ready: an Android phone with ARCore support. It won't appear on iPhone.

```text
Follow CLAUDE.md.

Goal: fill the AR slot. Route arrows on the real floor through the camera, anchored at QR stickers.

Must have:
- Only on phones that support immersive-ar; three.js and AR code lazy-loaded and not saved for offline.
- Anchoring: scan the sticker, tap the floor right below it, then face it; transform math in packages/core with tests. Refine using the QR's printed size only if raw camera access is available.
- Theme-styled floor arrows for the next 15-20 m, turn markers and destination pin; walls as invisible occluders so arrows hide behind them.
- Progress taken from the AR position; pause and rescan at stairs; hide arrows when tracking is poor.
- Re-align at stickers with drift logged; exiting returns to the same step in 2D.
- Optional /survey tool to record real positions for the Studio.
- Test on desktop with the Immersive Web Emulator extension.

Done when: on a supported Android phone the arrows run down the right corridor, sit on the floor, hide behind walls and progress as I walk, and unsupported phones never show the button.
```

**Check:** anchor, walk 10, 25 and 50 m noting drift, walk past a wall corner, re-align at the next sticker.

## 9. Supabase, publishing, student features

Have ready: a free Supabase project; keys in `.env.local` (never committed). Exam seating only with written college approval.

```text
Follow CLAUDE.md.

Goal: the Studio saves to Supabase and publishes maps that phones pick up; students see their section timetable; exam seat lookup is safe.

Must have:
- All database code in one storage file per app; Row Level Security on every table, default deny; SQL as migration files.
- Studio login; campuses and members; drafts with a version conflict check; private blueprint images.
- Publish versioned map, theme and timetable files plus a manifest; versions list and rollback; the viewer loads the published manifest.
- CSV import with preview and row errors for rooms/aliases, timetables and exam seating.
- Section picker with today's timetable, next class highlighted and Navigate, no login.
- Exam lookup through a server-side function with rate limiting that returns only that student's hall and seat, behind a feature flag.
- Anonymous "report wrong info" with a Studio inbox.
- Tell me every Supabase dashboard step I must do by hand.

Done when: publish and rollback reach my phone, the public key can't read any private table, and exam lookup locks after 5 wrong tries.
```

**Check:** publish a change, roll it back, pick a section, try exam lookup with wrong details 6 times.

## 10. Multi-user Studio and other colleges

```text
Follow CLAUDE.md.

Goal: several people map safely together, and other colleges can sign up.

Must have:
- Roles owner, publisher, editor, viewer enforced by the database (not just hidden buttons); invites by email.
- Per-floor locks with live status and expiry; change history.
- Submit, review and approve with a visual diff on the map.
- Guided checklist, tooltips and a practice floor for non-coders.
- Multi-campus sign-up with fully separate data, campus slugs in viewer links, sticker IDs unique across campuses; student-data features off for a campus unless I enable them.

Done when: 4 test accounts can each do exactly their role's actions (the database refuses the rest), two people on one floor get a lock message, and two campuses can't see each other's data.
```

**Check:** 4 browser profiles, one per role; try publishing from each.

**Built:** `supabase/migrations/20261213000000_multi_user.sql` (run it once, then make yourself platform owner: `docs/SUPABASE.md`, step 2). Checks: `npm test`, `npm run check:team`. Decided: one draft per campus with per-floor locks (end 3 minutes after the last sign of life); different floors merge by themselves, the same floor is a question; a campus's address in links is its permanent id (`/c/<id>/`), links without it mean the viewer's own campus; student data is off for every campus, also the first, until the platform owner allows it; publishing only approved reviews is a choice of the campus owner.

## 11. Stickers and analytics

```text
Follow CLAUDE.md.

Goal: print every sticker in one click and see what's working.

Must have:
- A4 sticker PDF at each sticker's exact printed size, with a readable location label, short ID, a "stick facing this way" arrow, mounting height and crop marks; option to print only new or changed ones.
- Anonymous events (scans, searches, failed searches, route starts and arrivals, "I'm lost", AR drift), batched and queued offline, with no personal data.
- Studio dashboard: sticker health, failed searches with one-click "add as alias", route completion; reports inbox with statuses.

Done when: a printed sticker measures right with a ruler and scans from 1 m, and scans and failed searches appear on the dashboard.
```

**Check:** print at 100% scale, measure a sticker, scan it, search for nonsense and add it as an alias.

**Built:** `supabase/migrations/20261219000000_stickers_analytics.sql` (run it once: `docs/SUPABASE.md`, step 2). Checks: `npm test`, `npm run check:stickers`. Decided: the PDF is drawn by the app itself (vector codes, standard Helvetica, nothing embedded) at exact millimetres on A4 with a 100 mm line to check the printer's scale; a sticker's `sizeMm` is the code itself (AR uses it), plus a white border of 10% (at least 5 mm) and the place's name; crop marks 2 mm outside the corners; the person sticking it up gets a strip (cut off) with the facing arrow (map top up), the height of the code's centre, floor and code; codes hold `<viewer>/c/<campus>/q/<id>` with medium error correction; the Studio remembers what each sticker's sheet showed (link, label, size, height, facing) so "only new or changed" ignores a nudge along the wall. Events carry the day only (no time, user, device or session); a failed search keeps its cleaned words (no emails, 5+ digits, student numbers), a found one only the room; a repeat of the same scan, route or arrival within 10 minutes counts once; the phone keeps up to 500 for 30 days and sends 50 at a time (20 waiting, 30 s, page hidden or back online); Do Not Track / Global Privacy Control send nothing. The dashboard reads daily counts only; "gone quiet" = no scan for 14 days while others are scanned, "AR off" = average drift over 1.5 m. Reports: new → looking into it → fixed / not a problem, with a team note.

## 12. Accessibility and extras

```text
Follow CLAUDE.md.

Goal: make the viewer accessible and add the remaining extras.

Must have:
- High contrast, large text, reduced motion, a screen-reader step list, WCAG AA contrast, automated accessibility tests.
- Corridor closures with end dates; event layers and tour presets; exam mode on exam days.
- Landmarks in instructions ("turn left after the water cooler").
- Optional voice guidance (English, plus the local language when the phone has that voice).
- Exits view with a clear disclaimer and no emergency routing.

Done when: accessibility tests find no serious issues, TalkBack or VoiceOver reads a route sensibly, closures cause detours and expire on time, and a tour runs from start to end.
```

**Check:** navigate with TalkBack or VoiceOver on; close a corridor, publish, and check the detour.

**Built:** no SQL this time (closures, events, tours, exam days and the voice language travel in `campus.json`; exits in the floor files). Checks: `npm test`, `npm run check:a11y` (axe on every viewer screen in the default, high-contrast and large-text looks, plus the route screen's accessibility tree, saved as `screenshots/a11y-route-read-aloud.txt`), `npm run check:extras` (fake clock: closure detour and on-time expiry, exam and event days, a full tour, voice, exits, display settings), `npm run check:visitors` (Studio Visitors tab and Closure / Exit tools, sent to the phone). Decided: closures end at a set moment in the phone's own clock and need no new publish to expire; a closure is path lines, an area (every line crossing it) and/or stairs and lifts; event and exam days follow the phone's date; tours an event offers show only during it; exits are shown, never routed to, always under the disclaimer, and only after a named safety officer signs them off; a landmark up to 15 m before a turn joins it ("then turn left after the water cooler"); voice is off until switched on, speaks the step when it changes, in English or the campus language (Hindi and Kannada sentences written for now; they need a native speaker's check) when the phone has that voice; display choices (high contrast = the theme's high-contrast preset over the campus look, text ×1.25 / ×1.5 from the theme, reduce motion) stay on the phone; the default theme's muted text and success colours were darkened to pass AA.

## 13. Camera guide, better AR, guidance settings

```text
Follow CLAUDE.md.

Goal: camera-based guidance on every phone, more accurate AR where it's supported, and Studio switches for both.

Must have:
- Camera guide (no WebXR, iPhones too): rear camera full screen, the route in perspective on the floor with arrows,
  turned by the gyro, moved by Auto mode; instruction card and a small map; stickers in the picture correct the
  position and heading with no Scan tap.
- AR: stickers the camera reads re-anchor it silently; lost tracking falls back to the Camera guide and back,
  on the same step.
- Shared: corridor snapping and heading correction while walking straight; GPS + compass outdoors; raise the phone
  for the camera, lower it for the map; camera only while shown, no frames leave the phone; "Look up" and
  "Stairs ahead" reminders.
- Studio: Guidance modes per campus, building and floor (Inherit / On / Off), readiness check with "Show me",
  only owners and publishers may change them, in the history, published with the map; the viewer offers a mode
  only where it is on and switches to the map on a floor where it is off.

Done when: on for one floor and off for another, published, the phone shows the button only there; arrows stay
down the corridor while turning; a sticker in view corrects the position; lowering shows the map; AR re-anchors
at a sticker and falls back to the Camera guide when tracking is lost.
```

**Check:** turn the Camera guide on for one floor in the Studio, publish, walk it holding the phone up; point it at a sticker; lower it.

**Built:** `supabase/migrations/20261220000000_guidance_modes.sql` (run it once: `docs/SUPABASE.md`, step 2). Checks: `npm test`, `npm run check:camera` (pretend camera showing a sticker's code and pretend sensors on the phone; pretend WebXR phone for AR; then the Studio switches sent to the phone; screenshots `camera-*.png`). Decided: guidance is part of `campus.json` (`guidance`: campus switches plus building and floor overrides, the floor wins, then the building, then the campus); a map without it has both off, and new campuses start with both off; the mode buttons are called **Camera** (Camera guide) and **AR**; readiness only warns (sticker not on a wall within 0.25 m, facing more than 15° off the wall, height outside 0.5–2.5 m, size outside 40–400 mm, a floor without walls or without stickers); the database refuses changes to guidance from editors (`guidance_locked`) and writes each change to the history; the camera is assumed 1.35 m above the floor with a 64° field of view on the picture's long side (no camera calibration); a sticker counts when its code is at least 20 px wide, within 6 m and seen less than 65° from the side, and moves you onto the nearest point of the route 10 m back to 25 m ahead (4 m sideways at most), otherwise it re-plans from that sticker (at most every 10 s); one correction per sticker per 2.5 s; raised = camera looking less than 40° down, lowered = more than 58° down, held 0.45 s ("Raise for camera" in display settings, on by default; off = a Show camera button); the heading is pulled to the corridor only while the phone holds within 12° for 2 s (the 2D Facing map keeps its old behaviour); turns while standing still (no step for 3 s) never warn about a wrong turn; outdoors a GPS fix better than 20 m moves you along the route; AR tracking lost for 2 s hands over to the Camera guide; jsQR runs in a worker on a ≤ 640 px copy of the frame when the phone has no `BarcodeDetector`; the Camera guide and jsQR are built into `assets/camera/` and not kept for offline use.

## 14. Themes for viewers

```text
Follow CLAUDE.md.

Goal: visitors choose a look in Display & accessibility, from a list the map editor controls in the Studio's
Design tab. A large set of polished built-in themes; the campus's own look stays the default.

Must have:
- Built-in themes (core): the campus look as "Campus default" plus at least 14 complete looks, each setting every
  theme field, with a name, a short description, a generated thumbnail and a light/dark flag; every one passes the
  readability checks (text AA, route visible against rooms), the high-contrast ones AAA; a colour-blind safe look.
- Studio, Design tab → Themes for viewers: every look with thumbnails, tick the ones visitors may pick, the default,
  optional "Follow phone's light/dark setting" with a light and a dark look, "Keep campus brand"; High contrast
  (light / dark) and Dark always offered (accessibility); duplicate any look into a custom one and edit it with the
  usual controls. Published with the map; only owners and publishers change what visitors may pick.
- Phone, Display & accessibility: a grid of the offered looks (+ "Automatic" with the pair); picking applies at
  once with a smooth transition and is kept on the phone; a look the new map no longer offers falls back to the
  default with a note once; prefers-contrast and prefers-color-scheme respected until the visitor picks.

Done when: 5 looks allowed and a default set in the Studio, published; the phone shows exactly those 5 plus the
always-available accessibility looks; picking one changes the map and app at once and stays after reopening; all
theme screenshots look polished.
```

**Check:** in the Studio allow 5 looks, set the default, publish; on the phone open Display & accessibility, pick one, close and reopen the app.

**Built:** `supabase/migrations/20261221000000_viewer_themes.sql` (run it once: `docs/SUPABASE.md`, step 1). Checks: `npm test`, `npm run check:themes` (own Studio 5198 / viewer 5199: older map offers only the campus look, 5 allowed + default, a duplicated and edited custom look, sent to the phone; exactly those plus the accessibility looks, picking restyles map and app at once, stays after reload, fallback note once, phone dark / light / more contrast; screenshots `themes-*.png`), `npm run screenshots:themes` (every look at start, middle and 3D in `docs/screenshots/themes/` with a README contact sheet). Decided: 15 built-in looks (Light, Dark, High contrast (light), High contrast (dark), Pastel, Game, Minimal, Blueprint, Night (OLED black), Sepia paper, Ocean, Forest, Sunset, Monochrome, Colour-blind safe) built from palettes in `design/presets.ts`, replacing the six Design presets (Clean became Light, High contrast became High contrast (light)); campus.json `viewerThemes` (`allowed`, `default`, `followPhone`, `keepBrand`, `custom`), missing = only the campus look and no picker, as before; the always-offered looks are High contrast (light), High contrast (dark) and Dark; nothing picked: a phone asking for more contrast gets the matching high-contrast look, with the pair the phone's light/dark setting decides, otherwise the default (without the pair a dark phone still gets the campus default); the "High contrast" switch now uses the high-contrast look matching the chosen look's brightness; built-in and custom looks keep the campus's own room kinds and decoration presets, coloured like that look's nearest built-in kind; "Keep campus brand" carries the campus accent colour (nudged to stay readable) and typeface to every look except the high-contrast ones (the app has no logo); custom looks are stored as changes over the built-in default look, editors may make and edit them, only those phones may pick are published; a deleted custom look is dropped from the settings when exported; the choice is kept per campus in `campus-nav:display`; colour-blind safety tested by simulating protanopia, deuteranopia and tritanopia (Machado 2009); the database refuses changes from editors (`viewer_themes_locked`) and writes each change to the history (`viewer_themes`).

### 14b. Viewer display options (revision)

```text
Follow CLAUDE.md.

Goal: a large set of polished built-in themes; viewers pick a theme and display options in the app; map editors decide in
the Studio's Design tab which themes and options viewers get, or hide the choices completely. No theme is required.

Must have:
- Studio, Design tab → Viewer display options: "Show Display & accessibility settings to viewers" (default on), "Let viewers
  choose a theme" (default on, only while the section shows), every look with a tick box (none locked; a gentle note "Some
  users with low vision rely on these." when no high-contrast look is ticked), the default (one of the ticked looks), the
  light/dark pair (both ticked), switches for text size, reduce motion and the high contrast switch, "Keep campus brand".
- Phone: the section only when shown; the theme grid only with theme choice on and two or more looks; only the allowed
  options. Hidden section: the default look (or the pair) and the phone's own settings (dark mode, text size, contrast,
  reduced motion). A saved look or option no longer allowed falls back quietly with a note once. /dev/info shows the
  display settings in effect.

Done when: 5 themes allowed with High contrast unticked (a note, not a block), default set, published: the phone shows
exactly those 5; theme choice off shows only the other allowed options; the section hidden shows no Display &
accessibility yet still follows the phone's dark mode and text size; all theme screenshots look polished.
```

**Check:** `npm run check:themes` (all of the above, Studio 5198 / viewer 5199, screenshots `themes-*.png`, including
`themes-phone-no-choice.png`, `themes-phone-hidden-nav.png`, `themes-dev-info.png`).

**Built / decided:** campus.json `viewerThemes` gained `showSettings`, `themeChoice` and `options` (`largeText`,
`reduceMotion`, `highContrast`), all on by default, so older settings and older maps behave as before. The always-offered
looks are gone: phones offer exactly the ticked looks (the default and the pair are always among them; the last ticked
look can't be unticked; unticking the default makes the campus look, or else the first ticked look, the default). The
theme picker also hides when there is only one look. With theme choice off or the section hidden the default shows, or
the pair by the phone's light/dark setting when it is set. A phone asking for more contrast still gets the matching
high-contrast look until the visitor picks one, whatever is ticked (a phone setting, like dark mode). A saved display
choice whose option is hidden is not applied but stays on the phone (other campuses, a later map); the note is said once
per campus (`campus-nav:display` `noted`); nothing is forgotten or noted before the map to show has loaded. Voice
guidance (also on the route screen) and "Raise for camera" (since step 15 "Tilt-down mini map") are not campus options: they stay in the section and keep
their saved values when it is hidden. The phone's own text size works because the root font size is a percentage of
the browser's. "Keep campus brand" carries the accent colour and typeface: the app has no logo. No new migration: the
step 14 trigger guards the whole `project.viewerThemes` object, so the new switches are owner / publisher only and in
the change history too.

## 15. Tilt-down mini map (AR and Camera guide)

**Goal:** the corner mini map goes; pointing the phone at the floor brings up a large round map that unfolds from the floor,
raising the phone brings the path back. A "next turn" pill and an edge arrow stay on the camera picture.

**Check:** `npm run check:tiltmap` (own viewer 5184: pill, 300 ms wait, 400 ms unfold and its reverse, no flicker, turning and
walking under the map, vibration, reduced motion, switched off, Map button; the same on a pretend AR phone, also when
tracking is lost; `tiltmap-check-*.png`) and `npm run screenshots:tiltmap [look… | all]` (`tiltmap-<look>.png`, frames of the
unfold `tiltmap-unfold-*.png`). `GPU=1` runs both on the computer's graphics card (much faster).

**Built / decided:** all values are the theme's `tiltMap` section (Design Studio → *Tilt-down mini map*): size (78% of the
width), colours, glow, blur, times, and the thresholds (more than 60° below the horizon for 300 ms shows it, above 45° hides
it after 80 ms). Its colours are links into the look by default (`theme:ui.primary`…), so every built-in, campus and custom
look styles it without extra work. You sit at 62% of the card's height with 18 m to its top edge. The destination, or the
stairs / entrance the route leaves the floor by, shows as a pin or as a mark at the rim with its distance. The edge arrow
points to the path when it is out of view (over 32°), else, fainter and with a pin, to the destination when it is over 60° to
the side or behind. AR takes tilt and facing from the camera pose and draws on the session's frames; the map never shows
while lining up at a sticker (that also points at the floor); if tracking is lost with the map up, the Camera guide takes
over with the map still up. In AR the browser can't blur the camera picture (the phone draws it), so it is only dimmed. The
AR "Map" button leaves AR for the full map on the same step (a full 2D map can't run inside an AR session). "Raise for
camera" is replaced by "Tilt-down mini map" (and "Vibrate with the mini map") in Display & accessibility; iPhones don't
vibrate from web pages. The map redraws only when something changed.

## 16. A much better Studio editor

**Goal:** powerful selection, copy and paste across floors and buildings, easy floor management, and quality-of-life tools.
Existing maps load unchanged.

**Check:** `npm run check:editor` (own Studio 5200; `editor-*.png`): box-select a wing, paste it on a new floor at the same
position with +100, route there by the same staircase, drag floors into another order, Check finds the broken stair link,
Fix, undo everything; then every other tool, and dragging 500+ things.

**Built / decided:** with the Select tool, dragging empty space selects (box, or lasso with O); Space or the middle button moves
the map. Ctrl+V pastes at the mouse, beside the original when the mouse is still on it; Ctrl+Shift+V at the same position.
Pasting on another floor asks about room numbers (+100 per floor up is suggested) and "Link as same staircase"; without
the link a stair or lift gets its own name, so it is never joined by accident. A label that is taken gets " copy". Path ends
that land on existing points are joined. Path lines and doors to things outside the selection are left out, with a note.
Scaling always asks first. Groups, locks, hidden things and layers are kept in the project per floor and never published;
team merges carry them. Floors keep their IDs (and stickers) when reordered or moved to another building; reordering keeps
the set of heights. Links that skip a floor are warnings with a Fix ("Link floor by floor"). Quick nudges are one undo step.
Measurements are not saved. The clipboard is shared by all Studio tabs of one browser, not between computers.

## 17. Calmer viewer, layouts and the Interface settings

**Goal:** the same layout with less on screen, a second layout, and editors deciding exactly what viewers see.

**Check:** `npm run check:interface` (own Studio 5207 / viewer 5208; `interface-*.png`): Classic and Minimal allowed, Compact, no quick
chips or scale bar, icons only, published; the phone shows exactly that and switches layout. `npm run screenshots:ui` for the pictures.

**Built / decided:** every change and its reason is in `docs/ui-audit.md`. Today's layout is Classic, the default. Older maps get
Classic, Comfortable, labels, a medium sheet, everything shown except the scale bar (new), and controls fading after 4 s. Layout, density
and text size choices show only while Display & accessibility shows; a choice no longer offered is quietly not used and comes back if
offered again. A hidden element is gone from More too. Mode switch hidden: everyone uses Walk. Controls never fade in high contrast.
"Bottom sheet starts small" shows the handle, search or instruction only. Migration `20261225000000_viewer_interface.sql`: only owners and publishers.

## 18. More layouts and effects

**Goal:** Dashboard, Immersive and Kiosk layouts, and effects editors switch on or off one by one; reduced motion always wins.

**Check:** `npm run check:effects` (own Studio 5210 / viewer 5211; `effects-*.png`): Classic, Dashboard and Immersive allowed, floor stack, morph and
arrival on, splash and sounds off, sent; the phone shows exactly those; "Minimal effects" turns them off in one click; everything with reduced
motion; the Kiosk's code, "Still there?", starting over; 44 px and axe in four looks. `npm run check:speed` (built viewer, graphics card, CPU
slowed 4 times): frames a second with and without effects. `npm run screenshots:layouts` → `docs/screenshots/layouts/`.

**Built / decided:** phones start with the minimal effects (skeleton only) until an editor turns others on; "Full effects" is everything but
sounds. The Kiosk opens only from its link (`/kiosk/?from=qr:<sticker>`, after `/c/<campus>`; Studio → Design → Interface, once Kiosk is ticked), is
never in the visitor's layout picker and can't be the default. Left alone for 60 s (20 s to 10 min) it asks "Still there?" for the last 10 s, starts
over, then shows the campus turning, floor after floor. It keeps nothing of a visitor, and reloads itself about hourly between visitors for new maps.
Its QR code opens the same route on the phone's normal layout. The floor stack shows between floors joined by stairs or a lift, not at
building entrances, nor in Camera guide or AR. X-ray is in More for routes over two or more floors. Explore without tours of its own makes one past the main places;
achievements stay on the phone and can be cleared. Sounds are made on the spot (no files) and visitors can turn them off. No new migration: the
step 17 guard covers the whole `viewerInterface`.
