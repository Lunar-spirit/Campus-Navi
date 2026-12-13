# Deploying: Cloudflare Workers (static assets) from GitHub

Two Cloudflare Workers build from the same GitHub repository. Each serves a built app as static
assets; there is no server code.

| Worker | What | Config | Build command | Deploy command | Who can open it |
|--------|------|--------|---------------|----------------|-----------------|
| **campus-navi** | the visitor app (QR stickers open it) | `apps/viewer/wrangler.jsonc` | `npm run build:viewer` | `npx wrangler deploy --config apps/viewer/wrangler.jsonc` | everyone |
| **campus-navi-studio** | map making + Design | `apps/studio/wrangler.jsonc` | `npm run build:studio` | `npx wrangler deploy --config apps/studio/wrangler.jsonc` | only people you allow (Cloudflare Access) |

Every push to `main` builds and deploys both Workers (HTTPS included). GitHub Actions
(`.github/workflows/ci.yml`) runs the tests and both builds on every push and pull request. A red ✗
next to a commit on GitHub means don't trust that deploy; roll back (see the end of this file).

What is already in the repository:
- `apps/viewer/wrangler.jsonc` and `apps/studio/wrangler.jsonc`: the Worker name, `assets.directory`
  `./dist` and `assets.not_found_handling` `single-page-application`. Deep links (`/q/…`, `/to/…`,
  `/nav?…`) get `index.html`, so they work on refresh.
- `apps/viewer/public/_headers` and `apps/studio/public/_headers` (Vite copies them into `dist/`) set
  caching. Built files (`/assets/…`) and versioned map files (`/maps/B1-F2.v7.json`) are kept for a
  year. `index.html`, every deep link, `sw.js`, the web manifest and `/maps/campus.json` are always
  re-checked, so a new app or a new map shows up straight away.
- Root scripts `npm run deploy:viewer` and `npm run deploy:studio` (build + deploy from your
  computer; they need `npx wrangler login` once).

Check a deploy without uploading anything (from the repository root, after a build):

```powershell
npx wrangler deploy --config apps/viewer/wrangler.jsonc --dry-run
```

---

## 1. One-time: put the code on GitHub

The repository is `https://github.com/Lunar-spirit/Campus-Navi`. The live branch is `main`. Send this
project's `master` branch there as `main`:

```powershell
git push -u origin master:main
```

On GitHub → the repository → **Settings → General → Default branch**, choose `main`.

## 2. One-time: create the viewer Worker

1. Go to <https://dash.cloudflare.com> and sign in (or create a free account).
2. In the left menu, open **Compute (Workers) → Workers & Pages**.
3. Click **Create** → **Workers** tab → **Import a repository**. Connect GitHub if asked, pick the
   `Campus-Navi` repository, then fill in:
   - **Project name:** `campus-navi`. It must match `name` in `apps/viewer/wrangler.jsonc`, or the
     build fails.
   - **Build command:** `npm run build:viewer`
   - **Deploy command:** `npx wrangler deploy --config apps/viewer/wrangler.jsonc`
   - **Non-production branch deploy command** (under Advanced, if shown):
     `npx wrangler versions upload --config apps/viewer/wrangler.jsonc`
   - **Path (root directory):** leave empty (the repository root)
   - **Build variables** (Advanced → Variables):
     - `NODE_VERSION` = `24`
     - `VITE_PUBLIC_URL` = the Worker's address, e.g. `https://campus-navi.<your-subdomain>.workers.dev`.
       Change it to your own address once you have one (step 5). The test QR page uses it.
     - `VITE_MAPS_URL`: optional (see step 4).
4. Click **Create and deploy**. Then open the project → **Settings → Build** and check that the
   **Branch** is `main`.
5. When it finishes, open the `…workers.dev` address shown on the project page on your phone.

## 3. One-time: create the Studio Worker (protected)

1. Back in **Workers & Pages**, click **Create → Workers → Import a repository** again and pick the
   same repository:
   - **Project name:** `campus-navi-studio` (matches `apps/studio/wrangler.jsonc`)
   - **Build command:** `npm run build:studio`
   - **Deploy command:** `npx wrangler deploy --config apps/studio/wrangler.jsonc`
   - **Non-production branch deploy command:** `npx wrangler versions upload --config apps/studio/wrangler.jsonc`
   - **Build variables:**
     - `NODE_VERSION` = `24`
     - `VITE_VIEWER_URL` = the viewer address (the Design tab's phone preview shows it)
2. Click **Create and deploy**.
3. **Lock the Studio with Cloudflare Access.** The Studio has no password of its own; Access asks for
   the login before the page loads.
   1. Open the **campus-navi-studio** Worker → **Settings → Domains & Routes**. Next to the
      `workers.dev` address, turn on **Cloudflare Access** (pick the free Zero Trust plan if asked).
      Turn **Preview URLs** off there too, so no unprotected copy exists.
   2. In the left menu, go to **Zero Trust → Access → Applications**. Open the application Cloudflare just
      made for the Studio (or **Add an application → Self-hosted** with the Studio's `workers.dev`
      hostname):
      - **Session duration:** 24 hours
      - **Policy:** name `Map editors`, action **Allow**, rule **Emails** → type each editor's email
        address (or **Emails ending in** → `@yourcollege.edu`). People from **other colleges** need to be in
        this list too before they can sign up in the Studio. Accounts and roles still decide what they can do.
      - **Login methods:** One-time PIN is fine (a code is emailed to them).
      - Add your custom Studio domain as another hostname if you make one in step 5. Then **Save**.
   3. Check it: open the Studio address in a private window. You should see the Cloudflare login page,
      not the Studio.

## 4. Map files: where the live viewer reads them

By default the viewer reads `/maps/campus.json` and the versioned floor files from its own site. To
publish a new map:

1. In the Studio on your computer (`npm run dev:studio`), click **Files → Send to the phone app**.
   It writes `apps/viewer/public/maps/campus.json` and files such as `B1-F1.v3.json`, and deletes
   the old versions.
2. Commit those files and push to `main`:
   ```powershell
   git add apps/viewer/public/maps
   ```
   ```powershell
   git commit -m "New map version"
   ```
   ```powershell
   git push origin master:main
   ```
3. Cloudflare rebuilds and deploys the viewer Worker. About a minute later, phones show **New map available**.

If there are no map files, the live viewer shows the built-in sample campus.

**Maps somewhere else (optional).** Set `VITE_MAPS_URL` in the viewer Worker (Settings → Build →
Variables and secrets) to a folder address such as `https://maps.yourcollege.edu/campus/`, then
push a commit to `main` (or Deployments → retry the latest build). That host must send
`Access-Control-Allow-Origin: *` and must serve `campus.json` with a short cache. The
versioned floor files can be cached forever.

## 5. Your own subdomain (e.g. `nav.yourcollege.edu`)

Workers custom domains need the domain's DNS on Cloudflare (the college's domain, or a domain you buy
and add to Cloudflare).

1. Open the **campus-navi** Worker → **Settings → Domains & Routes → Add → Custom domain**. Type
   `nav.yourcollege.edu` → **Add domain**. Cloudflare creates the DNS record and the HTTPS
   certificate (minutes).
2. If the college's DNS is not on Cloudflare, ask whoever runs it to delegate a subdomain (for example
   `nav.yourcollege.edu`) to Cloudflare, or keep using the `workers.dev` address.
3. Update `VITE_PUBLIC_URL` in the viewer Worker (Settings → Build → Variables and secrets) to
   `https://nav.yourcollege.edu`, then push a commit or retry the latest build (variables only take
   effect on a new build).
4. Studio: do the same with e.g. `studio-nav.yourcollege.edu` on **campus-navi-studio**. Add that
   hostname to the Access application (step 3.3.2) and set `VITE_VIEWER_URL` to the viewer's new
   address.

**Stickers:** print the stickers from the live site (`https://nav.yourcollege.edu/test-qr`), so the
codes hold the final address. If you change the address later, the old stickers must still work:
keep the old address added as a second custom domain.

## 6. Test the live site

1. Open `https://<your viewer address>/test-qr` on a computer.
2. Turn Wi-Fi **off** on your phone (mobile data only). Scan the big code at the top. The app should
   open over HTTPS.
3. Scan one of the sticker codes below it. You should see **You are here**. Pick a room and start
   navigating.
4. Tap a link to `/q/…`, then pull down to refresh. The same screen should come back (deep links).
5. Wait for the **Offline-ready** badge, turn on airplane mode, close and reopen the tab. The map and
   routes should still work.

## 7. Roll back a bad deploy

1. Open the Worker (**campus-navi** or **campus-navi-studio**) → **Deployments**.
2. Find the last good version.
3. Click **⋯** → **Rollback** → confirm. It is live within seconds. (From a computer:
   `npx wrangler rollback --config apps/viewer/wrangler.jsonc`.)

The next push to `main` deploys again, so fix the problem (or `git revert` the bad commit) before you
push. To pause automatic deploys: the Worker → **Settings → Build** → disconnect the repository (connect it again later).

## Environment variables (all set at build time)

| Variable | Worker | Meaning | Default |
|----------|---------|---------|---------|
| `NODE_VERSION` | both | Node.js used for the build | `24` recommended |
| `VITE_MAPS_URL` | viewer | Folder address of the published map files | `/maps/` on the viewer site |
| `VITE_PUBLIC_URL` | viewer | Live address the test QR page encodes | the address it is opened on |
| `VITE_VIEWER_URL` | studio | Viewer address for the Design tab's phone preview | `http://127.0.0.1:5180` (local) |
| `VITE_SUPABASE_URL` | both | Supabase project URL (docs/SUPABASE.md) | none: Online tab and student features off |
| `VITE_SUPABASE_ANON_KEY` | both | Supabase anon / publishable key (public by design) | none |
| `VITE_CAMPUS_ID` | viewer | Campus whose published map phones load from the Supabase `published` bucket | none: `/maps/` |

No secrets are needed: Cloudflare builds from GitHub itself, and the Studio login is handled by Access.
