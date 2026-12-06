# Deploying: Cloudflare Pages from GitHub

Two Cloudflare Pages projects build from the same GitHub repository:

| Site | What | Build command | Output folder | Who can open it |
|------|------|---------------|---------------|-----------------|
| **viewer** | the visitor app (QR stickers open it) | `npm run build:viewer` | `apps/viewer/dist` | everyone |
| **studio** | map making + Design | `npm run build:studio` | `apps/studio/dist` | only people you allow (Cloudflare Access) |

Every push to `main` builds and publishes both sites (HTTPS included). Every push to another branch
gets a preview address. GitHub Actions (`.github/workflows/ci.yml`) runs the tests and both builds on
every push and pull request. A red ✗ next to a commit on GitHub means don't trust that deploy;
roll back (see the end of this file).

What is already in the repository:
- `apps/viewer/public/_headers` and `apps/studio/public/_headers` set caching. Built files (`/assets/…`)
  and versioned map files (`/maps/B1-F2.v7.json`) are kept for a year. `index.html`, `sw.js`, the
  web manifest and `/maps/campus.json` are always re-checked, so a new app or a new map shows up
  straight away.
- Deep links (`/q/…`, `/to/…`, `/nav?…`) work on refresh. When there is no `404.html`, Pages serves
  `index.html` for every path that isn't a file. Never add a `404.html` (CI checks this).

---

## 1. One-time: put the code on GitHub

The repository is `https://github.com/Lunar-spirit/Campus-Navi`. The live branch is `main`. Send this
project's `master` branch there as `main`:

```powershell
git push -u origin master:main
```

On GitHub → the repository → **Settings → General → Default branch**, choose `main`.

## 2. One-time: create the viewer site

1. Go to <https://dash.cloudflare.com> and sign in (or create a free account).
2. In the left menu, open **Compute (Workers) → Workers & Pages**.
3. Click **Create** → choose the **Pages** tab → **Connect to Git** (Import an existing Git repository).
4. Click **Connect GitHub** and allow Cloudflare to see the `Campus-Navi` repository. Select it, then
   click **Begin setup**.
5. Fill in:
   - **Project name:** `campus-nav` (this sets the address, `campus-nav.pages.dev`)
   - **Production branch:** `main`
   - **Framework preset:** None
   - **Build command:** `npm run build:viewer`
   - **Build output directory:** `apps/viewer/dist`
   - **Root directory (advanced):** leave empty (the repository root)
   - **Environment variables (advanced)** → **Add variable**:
     - `NODE_VERSION` = `24`
     - `VITE_PUBLIC_URL` = `https://campus-nav.pages.dev`. Change it to your own address once you
       have one (step 5). The test QR page uses it.
     - `VITE_MAPS_URL`: optional (see step 4).
6. Click **Save and Deploy**. When it finishes, open `https://campus-nav.pages.dev` on your phone.

## 3. One-time: create the Studio site (protected)

1. Back in **Workers & Pages**, click **Create → Pages → Connect to Git** again and pick the same
   repository.
2. Fill in:
   - **Project name:** `campus-nav-studio`
   - **Production branch:** `main`
   - **Framework preset:** None
   - **Build command:** `npm run build:studio`
   - **Build output directory:** `apps/studio/dist`
   - **Environment variables:**
     - `NODE_VERSION` = `24`
     - `VITE_VIEWER_URL` = `https://campus-nav.pages.dev` (the viewer address; the Design tab's
       phone preview shows it)
3. Click **Save and Deploy**.
4. **Lock the Studio with Cloudflare Access.** The Studio has no password of its own; Access asks for
   the login before the page loads.
   1. Open the **campus-nav-studio** project → **Settings** → **General** → **Access policy** →
      **Enable access policy**. This protects the preview addresses (`*.campus-nav-studio.pages.dev`).
   2. Protect the main address too. In the left menu, go to **Zero Trust** (pick the free plan if it
      asks; it may ask for a team name such as `mycollege`). Then **Access → Applications → Add an
      application → Self-hosted**:
      - **Application name:** Campus Nav Studio
      - **Session duration:** 24 hours
      - **Public hostname:** subdomain empty, domain `campus-nav-studio.pages.dev`. Use **Add public
        hostname** to add your custom Studio domain too, if you make one in step 5.
      - **Next → Add a policy:** name `Map editors`, action **Allow**, rule **Emails** → type each
        editor's email address (or **Emails ending in** → `@yourcollege.edu`).
      - **Login methods:** One-time PIN is fine (a code is emailed to them).
      - Click **Next** to the end, then **Save**.
   3. Check it: open `https://campus-nav-studio.pages.dev` in a private window. You should see the
      Cloudflare login page, not the Studio.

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
3. About a minute later, phones show **New map available**.

If there are no map files, the live viewer shows the built-in sample campus.

**Maps somewhere else (optional).** Set `VITE_MAPS_URL` in the viewer project (Settings → Variables
and Secrets → Production) to a folder address such as `https://maps.yourcollege.edu/campus/`, then
redeploy (Deployments → ⋯ → Retry deployment). That host must send
`Access-Control-Allow-Origin: *` and must serve `campus.json` with a short cache. The
versioned floor files can be cached forever.

## 5. Your own subdomain (e.g. `nav.yourcollege.edu`)

1. Open the **campus-nav** project → **Custom domains** → **Set up a custom domain**. Type
   `nav.yourcollege.edu` → **Continue**.
2. Then one of these:
   - **The college's DNS is on Cloudflare:** click **Activate domain**. Done.
   - **DNS is somewhere else:** Cloudflare shows a record to add. Ask whoever runs the college DNS to
     add a **CNAME** record with name `nav`, pointing to `campus-nav.pages.dev`. It goes live (with
     HTTPS) within minutes to a few hours.
3. Update `VITE_PUBLIC_URL` in the viewer project to `https://nav.yourcollege.edu`, then
   **Deployments → ⋯ → Retry deployment** (variables only take effect on a new build).
4. Studio: do the same with e.g. `studio-nav.yourcollege.edu` on the **campus-nav-studio** project.
   Add that hostname to the Access application (step 3.4.2) and set `VITE_VIEWER_URL` to the
   viewer's new address. If the college DNS isn't on Cloudflare, Access can't protect a custom
   Studio domain: keep using `campus-nav-studio.pages.dev` for the Studio.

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

1. Open the project (**campus-nav** or **campus-nav-studio**) → **Deployments**.
2. Find the last good one (Production, with a green ✓).
3. Click **⋯** → **Rollback to this deployment** → confirm. It is live within seconds.

The next push to `main` deploys again, so fix the problem (or `git revert` the bad commit) before you
push. To pause automatic deploys: **Settings → Builds → Branch control** → turn off automatic
production deployments.

## Environment variables (all set at build time)

| Variable | Project | Meaning | Default |
|----------|---------|---------|---------|
| `NODE_VERSION` | both | Node.js used for the build | `24` recommended |
| `VITE_MAPS_URL` | viewer | Folder address of the published map files | `/maps/` on the viewer site |
| `VITE_PUBLIC_URL` | viewer | Live address the test QR page encodes | the address it is opened on |
| `VITE_VIEWER_URL` | studio | Viewer address for the Design tab's phone preview | `http://127.0.0.1:5180` (local) |

No secrets are needed: Cloudflare builds from GitHub itself, and the Studio login is handled by Access.
