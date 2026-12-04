# Campus Indoor Navigation — Master Plan (reference)

> Background reference from the original Master Plan (Nov 28, 2026). The build order and
> anything newer live in `docs/PLAN.md`; where they differ, `docs/PLAN.md` and `CLAUDE.md` win
> (e.g. MapLibre in the viewer, Steps/Walk/Auto/AR modes, Cloudflare Pages hosting).


Converted from the "Campus Indoor Navigation — Master Plan" doc (Nov 28, 2026).
The step-by-step prompts and checklists live in the "Build guide" tab of that doc.

## Project overview

A mobile-first web app (PWA, no app store) that guides students and visitors through a
multi-building, multi-floor campus, plus a desktop **Studio** where anyone, not just coders,
can create those maps. Everything is data-driven: a new campus is new JSON, not new code.

What a student sees at the end: they scan a sticker outside the canteen and the app opens
with their next class highlighted. They tap Navigate, follow 5 to 6 steps across campus and
up the stairs with Next, and see "Room 214 is on your left." No login screen, no install,
and it still works in a basement with no signal.

| Part | Who uses it | What it does |
|---|---|---|
| Viewer (PWA) | Students, visitors | Scan a QR sticker, pick a room, follow the route step by step; timetable, exam hall, works offline |
| Studio (desktop web app) | You, college staff, later other colleges | Trace floor plans, draw rooms, paths, stairs and the outdoor campus; check, test, print QR stickers, publish |
| Database (Supabase, from phase 6) | Studio, exam lookup | Accounts and roles, drafts, published versions, exam seating |
| core (shared code) | Viewer and Studio | Data format, A* routing, turn instructions, written once |

## Locked decisions

Settled; change one only on purpose, and update this doc when you do.

| Topic | Decision | Why |
|---|---|---|
| Indoor position | QR stickers on walls, each a short permanent ID (`/q/a3f9`) looked up in the map data | Indoor GPS is off by 5–30 m and can't detect floors |
| GPS | Outdoors only, between buildings | Good to about 3–5 m outside |
| Navigation (v1) | Step-through route with Next/Back and swipe; each step ends at a turn, junction, stairs or landmark | Always accurate, no sensors needed |
| Map feel | Zoom to the current step, marker slides, far rooms fade, flowing route line, Overview button | Feels modern without needing tracking |
| Map library | Leaflet 1.9.x with `L.CRS.Simple`; MapLibre only if rotation or 3D is needed later | Made for flat, non-geographic maps; JSON stays library-independent |
| Map data | Rooms drawn as shapes; paths as a hand-placed node and edge graph | Auto-detecting corridors from images doesn't work reliably |
| Published maps | Static JSON files plus `manifest.json`, no database needed to view | Fast, free, cacheable offline |
| Database | Supabase (Postgres, Auth, Storage, functions) from phase 6; Firebase acceptable | No custom backend; FastAPI dropped |
| Timetable | Student picks their section; section timetables are static JSON | Not secret, so no login or personal data |
| Exam seating | Only private data; checked server-side, rate-limited, with college approval | Frontend checks can be bypassed |
| Studio users | Multi-user with roles (owner, publisher, editor, viewer), per-floor locks; multi-campus later | Others can map without stepping on each other |
| AR | Optional, last phase: WebXR on supported phones only, separate bundle, started after a QR scan | Browser support and tracking limits; QR stays its starting point |
| Coding approach | Claude Code in small, tested, committed steps; you write A* yourself | So you understand and can fix your own app |

## Architecture

Both apps share `core`, so the Studio's route tester behaves exactly like students' phones.
Until phase 6 there is no database: the Studio exports JSON and you copy it into the viewer.

```
campus-nav/
├─ CLAUDE.md          rules Claude Code follows
├─ packages/core/     schema.ts, routing, turn instructions, tests
├─ apps/viewer/       student and visitor PWA
│  └─ public/maps/    published JSON (until phase 6)
└─ apps/studio/       map-making app (storage.ts = all database code)
```

## Map data format rules

The schema lives in `packages/core/schema.ts` (TypeScript types plus Zod validation).
Claude Code must never change it without asking.

### Structure

- **campus.json (manifest):** `schemaVersion`, `mapVersion`, `campusId`, list of buildings and
  floors with file names and each floor's elevation in meters, building placement (offset and
  rotation on the campus), optional GPS link (3 control points), and cross-floor connections.
- One file per floor plus one outdoor layer, treated like a floor called `outdoor`.
- Building entrance nodes connect the outdoor layer to ground floors, exactly like stairs connect floors.

### Inside each floor

- **Shapes layer (display):** room polygons and icons.
- **Walls layer** (real geometry for AR and the linter, not used by A*): line segments with
  openings where doors are, generated from room edges in the Studio.
- **Graph layer (routing):** nodes (corridor, junction, door, stairs, elevator, entrance, QR) and edges.
- **Rooms:** `id` (stable, e.g. `B1-F2-R014`) separate from `label` ("214"), `type`,
  `doorNodes: []` (a room can have several doors), `aliases`, `hidden` flag for rooms that
  shouldn't appear in search.
- **Edges:** flags `stepFree`, `closed`, `oneWay`; length computed from coordinates at publish,
  never typed by hand.
- **Stairs and elevators:** cost in time (about 15 s per floor for stairs, plus a wait for
  elevators), not just length.
- **Landmarks** attached to nodes ("water cooler") for instructions.
- **QR records** (separate table): `shortId` (random, permanent, unique across all campuses) →
  `nodeId`, `bearing`, human-readable label, plus the sticker's exact position `{x, y}` on the
  wall, height above the floor, wall-facing bearing, floor id and printed size in mm.
  Redrawing the map never requires reprinting stickers.

### Conventions

- Coordinates in meters, stored as `{x, y}`. Leaflet's `[y, x]` order exists only in one adapter file.
- Bearing = degrees clockwise from the top of the drawing.
- IDs are never array positions.
- Every record carries `campusId`, so multi-campus works later without changes.
- Turn instructions: under 30° = straight, 30° to 150° = turn, over 150° = U-turn. Merge straight
  segments; end a step only at nodes with 3+ connections, real turns, floor changes or landmarks.

## Viewer features

| Feature | Phase | Notes |
|---|---|---|
| Room shapes drawn from JSON (soft colours per type, labels, icons) | 2 | One floor shown at a time |
| A* route drawn on the map | 2 | Uses core |
| Step-through Next/Back and swipe | 2 | Buttons at the bottom, thumb reach |
| Zoom to current step, sliding marker, fading far rooms, flowing route line | 2 | Animations under 1 s; respect "reduce motion" |
| Overview button | 2 | Whole route at once |
| Open from QR link, start facing the right way | 3 | First step uses the sticker's bearing |
| "I'm lost" button (rescan nearest QR) | 3 | |
| Room search with aliases | 3 | |
| Visitor presets (Admissions, Principal, Restrooms, Canteen) | 3 | No login |
| Share links (`?to=room-214`) | 3 | Cheap, useful |
| Favourites and recents | 3 | Stored on the phone |
| Multi-floor routing, "Tap when you reach Floor 2" | 5 | Manual floor confirmation |
| Outdoor routing between buildings, GPS dot outdoors only | 5 | Switches to steps at the entrance QR |
| Offline mode, "Offline-ready" badge | 5 | Service worker caches maps |
| Step-free routing | 5 | Filters edges by `stepFree` |
| Landmark-based instructions | 5 | From landmarks on nodes |
| Section timetable with Navigate buttons, next class highlighted | 6 | Section picked once, stored on the phone |
| Exam hall and seat lookup | 6 | Server-side check, college approval |
| "Report wrong info" pin | 6 | Goes to Studio inbox |
| Exam mode and fest event layer with tour presets | 8 | |
| Corridor closures | 8 | Uses closed edges |
| Accessibility: high contrast, large text, screen-reader step list | 8 | |
| Voice guidance (English first) | 8 | Local-language voices vary by phone |
| Emergency exits shown (not routed) | 8 | With disclaimer and safety officer sign-off |

**AR view (optional, last phase):** the button appears only when
`navigator.xr.isSessionSupported('immersive-ar')` resolves true. Flow: scan the QR first,
release the camera, then start the WebXR session standing at the sticker. Arrows are placed
from the sticker's exact position, height and facing, with floor elevations for stairs.
three.js and the AR code load as a separate chunk via dynamic `import()` only when tapped,
and aren't precached for offline.

## Studio features

Built on Leaflet plus leaflet-geoman (drawing, editing, snapping). Single-user until after the pilot.

| Feature | Phase | Notes |
|---|---|---|
| Upload floor plan as faint background | 4 | College plans or photos of evacuation plans |
| Scale calibration (draw a line, type its real length) | 4 | Everything after is in meters |
| Draw room shapes plus details form | 4 | Number, name, type, aliases |
| Draw corridor nodes and edges with snapping | 4 | Dot only where something changes |
| Auto-suggest door nodes | 4 | |
| Undo/redo and autosave | 4 | |
| Linter (rooms without doors, disconnected graph, unmatched stairs, duplicate numbers) | 4 | Plain-English messages with "show me" |
| Route tester (click A and B) | 4 | Same core routing as the viewer |
| Export JSON | 4 | Copy into viewer until phase 6 |
| Stairs and elevator linking with onion-skin view of floor below | 5 | |
| Outdoor layer, building placement, entrances | 5 | Trace over site plan or OpenStreetMap |
| QR point placement | 5 | Bearing from the wall, not the phone compass |
| Admin login, drafts saved to database | 6 | Supabase |
| Publish (upload JSON, update manifest, keep old versions) | 6 | Rollback = point manifest at old version |
| CSV import for rooms, aliases, timetables, exam seating | 6 | |
| Roles: owner, publisher, editor, viewer | After pilot | `campus_members` table, enforced by database rules |
| Per-floor locks, version check on save | After pilot | No real-time co-editing |
| Draft → review → publish, change history (who, what, when) | After pilot | |
| Guided flow with checklist (Upload → Calibrate → Rooms → Paths → Stairs → QR → Check → Publish), tooltips, practice floor | After pilot | For non-coders |
| QR sticker PDF (labels, facing arrow, suggested spots every 15–20 m, junctions, stairs) | 7 | `qrcode` package |
| QR health dashboard, anonymous search analytics, "report wrong info" inbox | 7 | |
| Multi-campus: sign up, create campus, invite team, private blueprints | Later | Only once other colleges ask |

**For AR (in the schema now, used later):** generate walls from room edges with openings at
doors; place QR stickers exactly on the wall line with mounting height and printed size; set
each floor's elevation. New linter rules: wall openings that don't line up with a door node,
door nodes with no wall opening, QR points missing height or size.

## Data, accounts and security

**The golden rule:** database keys sit in the frontend and are public by design, so protection
comes only from database rules (Supabase Row Level Security). Never trust a check that runs in
the browser.

**Exam seat lookup:** a server-side function receives USN plus a second factor, limits attempts,
and returns only that student's hall and seat. USN + DOB is weak (a year has only 365 dates),
so prefer a college-issued PIN or OTP to the college email. Hashing a DOB adds no real protection.

| Data | Where it lives | Who can read | Who can write |
|---|---|---|---|
| Published maps and manifest | Static files (`campuses/{campusId}/published/...`) | Everyone | Publishers, via Publish |
| Section timetables | Static JSON | Everyone | Publishers |
| Studio drafts | Database | Campus members | Editors and above |
| Blueprint images | Private storage | Campus members only | Editors and above |
| `campus_members` (user, campus, role) | Database | Owner | Owner |
| QR records | Database, copied into published map | Everyone (published copy) | Editors and above |
| Exam seating | Database, locked table | No one directly | Publishers via CSV |
| Search analytics | Database | Owner | Anonymous inserts only |

### Rules to follow

- Lock every table by default; open only what each role needs.
- Keep all database code in one file per app (`storage.ts`), so switching providers means rewriting one file.
- Store only what's needed: no names or DOBs if the feature works without them.
- Get written college approval before handling any student data (DPDP Act 2023).
- Other colleges get maps and the Studio; student-data features stay with your college until proper agreements exist.

## Tools and setup

Everything has a free option.

| Tool | What it's for | When |
|---|---|---|
| VS Code | Reading and editing code | Phase 0 |
| Node.js (LTS) | Runs Vite, React, tests | Phase 0 |
| Git + GitHub | Checkpoint after every working step; online backup | Phase 0 |
| Claude Code | AI pair programmer in your project folder | Phase 0 |
| Vite + React + TypeScript + Tailwind | Viewer and Studio apps | Phase 0 |
| npm workspaces | One repo, three folders sharing core | Phase 0 |
| Vitest | Tests for routing and turn instructions | Phase 1 |
| Zod | Validates map JSON (half your linter for free) | Phase 1 |
| Chrome DevTools (F12) | Errors, inspecting the map, phone-size preview | Phase 1 |
| Graph paper, tape measure | First hand-made floor | Phase 1 |
| Leaflet 1.9.x | The map | Phase 2 |
| @vitejs/plugin-basic-ssl | HTTPS on your Wi-Fi so the phone camera works | Phase 3 |
| html5-qrcode | In-app QR scanning | Phase 3 |
| leaflet-geoman | Drawing in the Studio | Phase 4 |
| vite-plugin-pwa | Offline caching, installable app | Phase 5 |
| Cloudflare Pages, Netlify or Vercel | Hosting with automatic HTTPS | Pilot |
| Supabase | Auth, database, storage, server-side functions | Phase 6 |
| qrcode npm package | Sticker QR codes and PDF | Phase 7 |

Later, for AR: three.js (3D arrows) and the WebXR Device API (built into supported browsers).

## Roadmap

Start with the brain and one hand-made floor, not the Studio or the database. Times assume
part-time learning and are guesses.

| Phase | Build | Done when | Rough time |
|---|---|---|---|
| 0. Setup | Tools, 3-folder workspace, GitHub | Empty viewer opens on laptop and phone | 1 weekend |
| 1. The brain | Schema + Zod, hand-made floor from graph paper, A* (you write it), turn instructions, tests | Test passes: "201 → 214 = straight, right, arrive" | 1–2 weeks |
| 2. Viewer map | Leaflet floor, route, Next/Back, zoom, slide, fade, Overview | Feels like the demo, on your phone, with your floor | 2 weeks |
| 3. QR start | `/q/:id` start with bearing, search, presets, share links, "I'm lost" | 3 paper QR codes on your real corridor work | 1 week |
| 4. Minimal Studio | Plan upload, calibrate, rooms + form, paths + snapping, linter, route tester, export | You remap your floor in under an hour and the viewer routes on it | 3–4 weeks |
| 5. Multi-floor, campus, offline | Stairs linking, outdoor layer, entrances, QR placement, PWA caching, step-free | Route between buildings and floors with Wi-Fi off | 3–4 weeks |
| Pilot | Host it; one building, about 15 stickers, 5–10 freshers | You've watched real users and fixed what confused them | 2 weeks |
| 6. Supabase + student features | Admin login, drafts, Publish + versions, CSV import, section timetables, exam lookup (with approval) | Staff publish an update and phones pick it up | 4+ weeks |
| Multi-user Studio | Roles, floor locks, review/publish, history, guided flow | A non-coder maps a floor without your help | 3–4 weeks |
| 7. Studio polish | QR sticker PDF, QR health, analytics, report inbox | Stickers for a whole building print from one click | 2–3 weeks |
| 8. Extras | Exam/fest modes, closures, accessibility, voice, landmarks, exits shown | Picked by what pilot users asked for | Ongoing |
| Later | Multi-campus, sensor auto-advance, rotating map (MapLibre), AR view (WebXR) | Only when there's real demand | — |

## Working with Claude Code

1. Keep a `CLAUDE.md` in the project root with the stack, the locked decisions, data conventions
   (meters, `{x, y}`), "never change core/schema.ts without asking," and "explain changes simply,
   I'm learning." It's read every session.
2. Plan first for anything bigger than a small fix: "Plan this, don't write code yet."
3. One small, testable step per prompt.
4. Run it, test it on your phone, then `git commit`. Never stack three unfinished things.
5. When something breaks, paste the exact error and what you expected.
6. Ask for line-by-line explanations of code you don't understand.
7. Write A* and the turn instructions yourself, with Claude Code as tutor.
8. Give it the schema file every time you touch map data.

### Common mistakes checklist

- Leaflet's `[y, x]` order leaking into the JSON, or the y-axis flipped (images count down, CRS.Simple counts up).
- Pixels stored instead of meters.
- IDs that are array positions, so they change when something is deleted.
- Edges saved in one direction only, so routes work one way but not back.
- Nodes that look connected but are a few centimetres apart; use snapping and the linter.
- Asking the AI for three features at once; no commit between steps.
- The AI quietly changing the schema in a new conversation.
- Service worker serving an old map forever; use versioned file names and `registerType: 'prompt'`.
- Testing only on a laptop; the phone camera needs HTTPS.
- On iPhone, a QR opens in Safari, not the installed app, and they don't share offline storage. The first load must be small and work in a plain browser tab.
- Weak signal in basements and stairwells exactly where people scan.
- Database tables left open, or a security check done in the frontend.
- Using the phone compass indoors for a QR's direction.
- Screenshotting Google satellite images for tracing; use the college site plan or OpenStreetMap.
- QR links on a domain you might lose; get a stable college subdomain.

## Deferred, cut and research-only

| Item | Status | Reason |
|---|---|---|
| Auto-reroute when off route | Deferred | Needs continuous tracking; v1 only knows position at QR scans |
| Motion-sensor tracking (auto Next) | Research | Step counting drifts; indoor compass unreliable. More stickers is the cheaper fix |
| Position uncertainty circle | Deferred | Only meaningful with sensor tracking |
| Auto-rotating map | Deferred | Leaflet rotation is fiddly; likely the trigger to move to MapLibre |
| Compass calibration | Deferred | Only needed with rotation or sensors |
| WebAR arrows | Optional, last | Real tracking works in Android Chrome; check iPhone Safari support before committing |
| Crowd-penalty edges | Cut | No source of crowd data |
| Emergency exit routing | Cut | Stale-map liability; exits shown only, with sign-off |
| Local-language voice | Deferred | Web Speech voices for Indian languages vary by phone; English first |
| Real-time co-editing in Studio | Cut | Very hard; per-floor locks instead |
| Custom FastAPI backend | Cut | Replaced by static files plus Supabase |
| Auto-detecting corridors from images | Cut | Unreliable; humans place nodes |

## Open questions and college arrangements

- Building floor plans from the civil or estate department (PDF or AutoCAD), or permission to photograph evacuation plans
- Permission to put QR stickers on walls, and who maintains them
- A stable subdomain for QR links (e.g. `nav.college.edu`)
- Who provides section timetables, in what format, and how often they change
- Written approval for exam seating data, and whether a college PIN or email OTP is possible
- A faculty contact or sponsor for the pilot
- Safety officer sign-off before showing emergency exits
- Which building and floors to pilot first
- Whether to open-source the Studio for other colleges
