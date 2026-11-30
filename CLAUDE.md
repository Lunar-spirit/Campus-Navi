# CLAUDE.md — Campus Indoor Navigation

Claude Code reads this file at the start of every session. Full plan: `docs/PLAN.md`.

## Project summary

A mobile-first web app (PWA, no app store) that guides students and visitors through a
multi-building, multi-floor college campus, plus a desktop **Studio** where staff (not just
coders) draw those maps. Everything is data-driven: a new campus is new JSON, not new code.

- Students scan a QR sticker on a wall → the app knows where they are and which way they face.
- They pick a room → the app shows a step-by-step route (Next / Back), across floors and buildings.
- It works offline and needs no login for maps.

## Repo layout (npm workspaces)

```
packages/core/   shared logic: src/schema.ts (map data format), A* routing, turn instructions, tests (Vitest)
apps/viewer/     student & visitor PWA (Vite + React + TS + Tailwind)  → npm run dev:viewer
apps/studio/     map-making desktop app (same stack)                    → npm run dev:studio
docs/PLAN.md     the Master Plan (source of truth for decisions)
```

Root scripts: `npm run dev:viewer`, `npm run dev:studio`, `npm test`, `npm run build`.
Apps import shared code with `import { ... } from '@campus-nav/core'`.

## Stack

- Node.js LTS, npm workspaces, TypeScript (strict)
- Vite + React + Tailwind CSS (v4, via `@tailwindcss/vite`) for both apps
- Vitest for tests in `packages/core`; Zod for validating map JSON (phase 1)
- Leaflet 1.9.x with `L.CRS.Simple` for maps (phase 2); leaflet-geoman in the Studio (phase 4)
- `@vitejs/plugin-basic-ssl` so the viewer dev server runs on HTTPS on local Wi-Fi (phone camera needs HTTPS)
- Later: html5-qrcode (phase 3), vite-plugin-pwa (phase 5), Supabase (phase 6), qrcode (phase 7)
- No custom backend. Until phase 6, published maps are static JSON files in `apps/viewer/public/maps/`.

## About me — how to explain things

- **I'm a beginner and I'm learning.** Explain every change in simple words, no jargon without a short definition.
- After creating or changing files, say what each file does in one or two sentences.
- I write A* and the turn-instruction logic myself, with you as a tutor: explain and guide, comment code line by line when asked.
- If I can't explain a piece of code in one sentence, it shouldn't be committed yet — help me understand it.

## Data rules (never break these)

- **Coordinates are in meters, stored as `{ x, y }`.** Never pixels, never arrays.
- **Leaflet's `[y, x]` order exists ONLY in one adapter file** (`apps/viewer/src/map/adapter.ts`, and the Studio's equivalent). Nowhere else converts coordinates.
- **Stable IDs, never array indexes.** E.g. rooms `B1-F2-R014`, separate from the display label "214". Deleting something must never change another thing's ID.
- **Every record carries `campusId`** (or belongs to a parent that does), so multi-campus works later.
- Bearing = degrees clockwise from the top of the drawing.
- Edge lengths are computed from coordinates, never typed by hand. Edges work both ways unless `oneWay`.
- Turn rules: under 30° = straight, 30°–150° = turn, over 150° = U-turn.

## Hard rules for Claude

- **Never change `packages/core/src/schema.ts` without asking me first** and waiting for a yes.
- **One small step at a time.** Do only what the current step asks; don't add extra features. For anything bigger than a small fix, plan first and wait for "go".
- **Always add tests for core logic** (anything in `packages/core`). `npm test` and `npm run build` must pass before a step is done.
- Don't stack unfinished work: each step should end runnable so I can test it and `git commit`.
- Security (phase 6+): never trust checks in the browser; protection comes only from Supabase Row Level Security. All database code lives in one `storage.ts` per app.
- Don't store personal data the feature doesn't need.

## Locked decisions (summary — details in docs/PLAN.md)

QR stickers for indoor position (no indoor GPS) · GPS outdoors only · step-through navigation
(no live tracking) · Leaflet + CRS.Simple · rooms as shapes, paths as a hand-placed node/edge
graph · static JSON + manifest for published maps · Supabase from phase 6 · AR optional and last.
Change a locked decision only on purpose, and update `docs/PLAN.md` when we do.
