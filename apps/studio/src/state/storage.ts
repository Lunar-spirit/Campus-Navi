// storage.ts — autosave. The project (JSON) goes to localStorage; the plan image (too big for that)
// goes to IndexedDB, one per floor. Everything is wrapped so a blocked or full storage never breaks the Studio.
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { StudioDocSchema, batches, publishedBaseUrl, publishedPath, type CampusManifest, type ExamSeat, type PublishFile, type StudioDoc, type Timetable } from '@campus-nav/core';

const DOC_KEY = 'campus-studio:doc';
const DB = 'campus-studio';
const STORE = 'files';

export function loadDoc(): StudioDoc | null {
  try {
    const raw = localStorage.getItem(DOC_KEY);
    if (!raw) return null;
    const parsed = StudioDocSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveDoc(doc: StudioDoc): boolean {
  try {
    localStorage.setItem(DOC_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Each floor has its own plan image (key "plan:<floorId>"). */
const planKey = (floorId: string) => `plan:${floorId}`;

export async function savePlan(floorId: string, blob: Blob | null): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      if (blob) tx.objectStore(STORE).put(blob, planKey(floorId));
      else tx.objectStore(STORE).delete(planKey(floorId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* not saved: the plan has to be uploaded again next time */
  }
}

function get(db: IDBDatabase, key: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => resolve(null);
  });
}

/**
 * The floor's plan image. A plan saved by the one-floor Studio (key "plan") belongs to the floor
 * that was open then: pass adoptOld for that floor and it is moved to the floor's own key.
 */
export async function loadPlan(floorId: string, adoptOld = false): Promise<Blob | null> {
  try {
    const db = await openDb();
    const own = await get(db, planKey(floorId));
    if (own || !adoptOld) return own;
    const old = await get(db, 'plan');
    if (old) {
      await savePlan(floorId, old);
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete('plan');
    }
    return old;
  } catch {
    return null;
  }
}

/** Saves a file to the user's downloads. */
export function download(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ─────────────────────────────────────────────────────────────
// Supabase: sign-in, campuses and team, drafts, plan images, publishing, imports, reports.
// ALL database code of the Studio is below (CLAUDE.md: one storage file per app). The keys in
// .env.local are public by design; the database's Row Level Security decides what each person may do
// (supabase/migrations). supabase-js is loaded only when the Online tab is used.
// ─────────────────────────────────────────────────────────────

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
export const cloudConfigured = (): boolean => !!SUPABASE_URL && !!SUPABASE_KEY;
export const supabaseUrl = SUPABASE_URL;

let clientPromise: Promise<SupabaseClient> | null = null;
function client(): Promise<SupabaseClient> {
  if (!cloudConfigured()) return Promise.reject(new Error('Supabase isn’t set up: add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to apps/studio/.env.local'));
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, storageKey: 'campus-studio:auth' } }));
  return clientPromise;
}

/** Supabase errors as plain Errors with a readable message. */
function fail(e: { message: string; details?: string | null; hint?: string | null } | null): never | void {
  if (!e) return;
  const err = new Error(e.hint && !/^[a-z_]+$/.test(e.hint) ? `${e.message}${e.message.endsWith('.') ? '' : '.'} ${e.hint}` : e.message) as Error & { code?: string; details?: string | null };
  err.code = e.message;
  err.details = e.details;
  throw err;
}

// --- Sign-in ---
export type CloudUser = Pick<User, 'id' | 'email'>;
export async function currentUser(): Promise<CloudUser | null> {
  const { data } = await (await client()).auth.getSession();
  return data.session?.user ?? null;
}
export async function onAuthChange(cb: (u: CloudUser | null) => void): Promise<() => void> {
  const { data } = (await client()).auth.onAuthStateChange((_e, s) => cb(s?.user ?? null));
  return () => data.subscription.unsubscribe();
}
export async function signIn(email: string, password: string): Promise<void> {
  fail((await (await client()).auth.signInWithPassword({ email, password })).error);
}
/** Emails a one-time sign-in link (only to people already invited: no new accounts). */
export async function sendSignInLink(email: string): Promise<void> {
  fail((await (await client()).auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } })).error);
}
export async function setPassword(password: string): Promise<void> {
  fail((await (await client()).auth.updateUser({ password })).error);
}
export async function signOut(): Promise<void> {
  fail((await (await client()).auth.signOut()).error);
}

// --- Campuses and team ---
export type Role = 'owner' | 'publisher' | 'editor' | 'viewer';
export interface CloudCampus {
  id: string;
  name: string;
  role: Role;
  liveVersion: number | null;
  examLookup: boolean;
  reports: boolean;
}
export async function myCampuses(): Promise<CloudCampus[]> {
  const sb = await client();
  const user = await currentUser();
  if (!user) return [];
  const { data, error } = await sb
    .from('campus_members')
    .select('role, campuses(id, name, live_version, exam_lookup_enabled, reports_enabled)')
    .eq('user_id', user.id);
  fail(error);
  type Row = { role: Role; campuses: { id: string; name: string; live_version: number | null; exam_lookup_enabled: boolean; reports_enabled: boolean } | null };
  return ((data ?? []) as unknown as Row[])
    .filter((r) => r.campuses)
    .map((r) => ({ id: r.campuses!.id, name: r.campuses!.name, role: r.role, liveVersion: r.campuses!.live_version, examLookup: r.campuses!.exam_lookup_enabled, reports: r.campuses!.reports_enabled }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function createCampus(id: string, name: string): Promise<void> {
  fail((await (await client()).rpc('create_campus', { p_id: id, p_name: name })).error);
}
/** Owners only (the database refuses everyone else). */
export async function setCampusFlags(id: string, flags: { examLookup?: boolean; reports?: boolean }): Promise<void> {
  const patch: Record<string, boolean> = {};
  if (flags.examLookup !== undefined) patch.exam_lookup_enabled = flags.examLookup;
  if (flags.reports !== undefined) patch.reports_enabled = flags.reports;
  const { data, error } = await (await client()).from('campuses').update(patch).eq('id', id).select('id');
  fail(error);
  if (!data?.length) throw new Error('Only the campus owner can change this.');
}
export interface Member {
  userId: string;
  email: string;
  role: Role;
}
export async function listMembers(campus: string): Promise<Member[]> {
  const { data, error } = await (await client()).rpc('list_members', { p_campus: campus });
  fail(error);
  return ((data ?? []) as Array<{ user_id: string; email: string; role: Role }>).map((m) => ({ userId: m.user_id, email: m.email, role: m.role }));
}
export async function setMember(campus: string, email: string, role: Role): Promise<void> {
  fail((await (await client()).rpc('set_member', { p_campus: campus, p_email: email, p_role: role })).error);
}
export async function removeMember(campus: string, userId: string): Promise<void> {
  fail((await (await client()).rpc('remove_member', { p_campus: campus, p_user: userId })).error);
}

// --- Drafts (with a version check: a save based on an old version is refused) ---
export interface CloudDraft {
  doc: StudioDoc;
  version: number;
  updatedAt: string;
}
export async function loadDraft(campus: string): Promise<CloudDraft | null> {
  const { data, error } = await (await client()).from('drafts').select('doc, version, updated_at').eq('campus_id', campus).maybeSingle();
  fail(error);
  if (!data) return null;
  const parsed = StudioDocSchema.safeParse(data.doc);
  if (!parsed.success) throw new Error('The saved draft is not a valid Studio project.');
  return { doc: parsed.data, version: data.version as number, updatedAt: data.updated_at as string };
}
export type SaveResult = { ok: true; version: number } | { ok: false; conflict: true; theirVersion: number };
/** expected = the version this copy was based on (0 = the campus has no draft yet). */
export async function saveDraft(campus: string, doc: StudioDoc, expected: number): Promise<SaveResult> {
  const { data, error } = await (await client()).rpc('save_draft', { p_campus: campus, p_doc: doc, p_expected: expected });
  if (error?.message === 'draft_conflict') return { ok: false, conflict: true, theirVersion: Number(error.details) || 0 };
  fail(error);
  return { ok: true, version: data as number };
}

// --- Floor plan images (private bucket, members only) ---
const planPath = (campus: string, floorId: string) => `${campus}/${floorId}`;
export async function uploadPlan(campus: string, floorId: string, blob: Blob): Promise<void> {
  const { error } = await (await client()).storage.from('blueprints').upload(planPath(campus, floorId), blob, { upsert: true, contentType: blob.type || 'image/png' });
  fail(error);
}
export async function downloadPlan(campus: string, floorId: string): Promise<Blob | null> {
  const { data, error } = await (await client()).storage.from('blueprints').download(planPath(campus, floorId));
  return error ? null : data;
}

// --- Publishing (public bucket "published": <campus>/<file>) ---
export interface MapVersion {
  version: number;
  note: string;
  publishedAt: string;
  manifest: CampusManifest;
}
export async function listVersions(campus: string): Promise<MapVersion[]> {
  const { data, error } = await (await client()).from('map_versions').select('version, note, published_at, manifest').eq('campus_id', campus).order('version', { ascending: false });
  fail(error);
  return ((data ?? []) as Array<{ version: number; note: string; published_at: string; manifest: CampusManifest }>).map((v) => ({ version: v.version, note: v.note, publishedAt: v.published_at, manifest: v.manifest }));
}
export async function nextVersion(campus: string): Promise<number> {
  const { data, error } = await (await client()).from('map_versions').select('version').eq('campus_id', campus).order('version', { ascending: false }).limit(1);
  fail(error);
  return ((data?.[0]?.version as number | undefined) ?? 0) + 1;
}
async function upload(campus: string, f: PublishFile): Promise<void> {
  const body = new Blob([JSON.stringify(f.json)], { type: 'application/json' });
  const { error } = await (await client()).storage.from('published').upload(publishedPath(campus, f.name), body, {
    upsert: !f.immutable, // versioned files are written once; campus.json is replaced
    contentType: 'application/json',
    cacheControl: f.immutable ? '31536000' : '0',
  });
  fail(error);
}
/**
 * Uploads a publication: the versioned files, then the record (the version number is checked there),
 * then campus.json, which is what phones look at — so they never see a half-uploaded map.
 */
export async function publish(campus: string, version: number, manifest: CampusManifest, files: PublishFile[], note: string, progress: (msg: string) => void): Promise<void> {
  const versioned = files.filter((f) => f.immutable);
  let n = 0;
  for (const f of versioned) {
    progress(`Uploading ${++n} of ${versioned.length}: ${f.name}`);
    await upload(campus, f).catch((e: Error) => {
      if (!/exists|Duplicate/i.test(e.message)) throw e; // left over from an interrupted try of the same version
    });
  }
  progress('Recording the version…');
  fail((await (await client()).rpc('record_publish', { p_campus: campus, p_version: version, p_manifest: manifest, p_note: note })).error);
  progress('Switching phones to it…');
  await upload(campus, { name: 'campus.json', json: manifest, immutable: false });
  progress('Checking what phones read…');
  await checkLive(campus, version);
}

/** The public campus.json phones read (exactly the viewer's URL for VITE_CAMPUS_ID = this campus). */
export const liveManifestUrl = (campus: string) => `${publishedBaseUrl(SUPABASE_URL, campus)}campus.json`;

/** Reads campus.json the way a phone does (public URL, no cache) and fails unless it is `version`. */
export async function checkLive(campus: string, version: number): Promise<void> {
  const url = liveManifestUrl(campus);
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  const live = res.ok ? ((await res.json()) as { mapVersion?: number }).mapVersion : undefined;
  if (live !== version) throw new Error(`Uploaded, but phones read ${res.ok ? `version ${live}` : `HTTP ${res.status}`} at ${url} (expected version ${version}). Is the “published” bucket public?`);
}
/** Makes an older version live again: its files are still there, so only campus.json changes. */
export async function rollback(campus: string, version: number): Promise<void> {
  const { data, error } = await (await client()).rpc('set_live_version', { p_campus: campus, p_version: version });
  fail(error);
  await upload(campus, { name: 'campus.json', json: data, immutable: false });
  await checkLive(campus, version);
}

// --- Timetable (draft for members; phones get the published copy) ---
export async function loadTimetable(campus: string): Promise<Timetable | null> {
  const { data, error } = await (await client()).from('timetables').select('data').eq('campus_id', campus).maybeSingle();
  fail(error);
  return (data?.data as Timetable | undefined) ?? null;
}
export async function saveTimetable(campus: string, tt: Timetable): Promise<void> {
  fail((await (await client()).from('timetables').upsert({ campus_id: campus, data: tt, updated_at: new Date().toISOString() })).error);
}

// --- Exam seating (write-only from here: nobody can read the table back) ---
export async function uploadExamSeats(campus: string, rows: ExamSeat[], replace: boolean, progress: (done: number) => void): Promise<number> {
  const sb = await client();
  let done = 0;
  for (const [i, part] of batches(rows).entries()) {
    const { data, error } = await sb.rpc('import_exam_seats', { p_campus: campus, p_rows: part, p_replace: replace && i === 0 });
    fail(error);
    done += data as number;
    progress(done);
  }
  return done;
}
export async function examSeatCount(campus: string): Promise<number> {
  const { data, error } = await (await client()).rpc('exam_seat_count', { p_campus: campus });
  fail(error);
  return data as number;
}
export async function clearExamSeats(campus: string): Promise<void> {
  fail((await (await client()).rpc('clear_exam_seats', { p_campus: campus })).error);
}

// --- "Report wrong info" inbox ---
export interface Report {
  id: number;
  floorId: string | null;
  roomId: string | null;
  message: string;
  status: 'new' | 'done' | 'ignored';
  createdAt: string;
}
export async function listReports(campus: string): Promise<Report[]> {
  const { data, error } = await (await client()).from('reports').select('id, floor_id, room_id, message, status, created_at').eq('campus_id', campus).order('created_at', { ascending: false }).limit(200);
  fail(error);
  return ((data ?? []) as Array<{ id: number; floor_id: string | null; room_id: string | null; message: string; status: Report['status']; created_at: string }>).map((r) => ({ id: r.id, floorId: r.floor_id, roomId: r.room_id, message: r.message, status: r.status, createdAt: r.created_at }));
}
export async function setReportStatus(id: number, status: Report['status']): Promise<void> {
  const { data, error } = await (await client()).from('reports').update({ status }).eq('id', id).select('id');
  fail(error);
  if (!data?.length) throw new Error('Only editors can change reports.');
}
