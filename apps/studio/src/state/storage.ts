// storage.ts — autosave. The project (JSON) goes to localStorage; the plan image (too big for that)
// goes to IndexedDB, one per floor. Everything is wrapped so a blocked or full storage never breaks the Studio.
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { ClipSchema, CampusManifestSchema, FloorSchema, StudioDocSchema, batches, publishedBaseUrl, publishedPath, viewOfPublished, type ActivityEntry, type CampusManifest, type CampusView, type Clip, type ExamSeat, type PublishFile, type StudioDoc, type Timetable, type EventCount } from '@campus-nav/core';

const DOC_KEY = 'campus-studio:doc';
const PRACTICE_KEY = 'campus-studio:practice'; // the practice floor never touches the real project
const DB = 'campus-studio';
const STORE = 'files';

export function loadDoc(practice = false): StudioDoc | null {
  try {
    const raw = localStorage.getItem(practice ? PRACTICE_KEY : DOC_KEY);
    if (!raw) return null;
    const parsed = StudioDocSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveDoc(doc: StudioDoc, practice = false): boolean {
  try {
    localStorage.setItem(practice ? PRACTICE_KEY : DOC_KEY, JSON.stringify(doc));
    return true;
  } catch {
    return false;
  }
}

/** What was copied, for every Studio tab of this browser. */
const CLIP_KEY = 'campus-studio:clipboard';
export function saveClip(clip: Clip): boolean {
  try {
    localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
    return true;
  } catch {
    return false;
  }
}
export function loadClip(): Clip | null {
  try {
    const parsed = ClipSchema.safeParse(JSON.parse(localStorage.getItem(CLIP_KEY) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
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

function get<T = Blob>(db: IDBDatabase, key: string): Promise<T | null> {
  return new Promise((resolve) => {
    const req = db.transaction(STORE).objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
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

/** The draft as the server had it when this copy was made: compared with later ones to merge them. */
export interface DraftBase {
  version: number;
  raw: unknown; // exactly what the server stores
}
const baseKey = (campus: string) => `base:${campus}`;
export async function saveBase(campus: string, base: DraftBase): Promise<void> {
  try {
    const db = await openDb();
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(base, baseKey(campus));
  } catch {
    /* not kept: it is fetched from the history when needed */
  }
}
export async function loadBase(campus: string): Promise<DraftBase | null> {
  try {
    return await get<DraftBase>(await openDb(), baseKey(campus));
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

const NEW_SQL = 'The database needs an update first: run the newest file in supabase/migrations (see docs/SUPABASE.md).';
export type CloudError = Error & { code?: string; details?: string | null };

/** Supabase errors as plain Errors with a readable message. */
function fail(e: { message: string; code?: string; details?: string | null; hint?: string | null } | null): never | void {
  if (!e) return;
  // The app is newer than the database: a function, table or column it needs isn't there yet.
  if (['PGRST202', 'PGRST204', 'PGRST205', '42883', '42703', '42P01'].includes(e.code ?? '')) throw new Error(NEW_SQL);
  // Error names (like campus_taken) are for the code; people get the hint.
  const err = new Error(/^[a-z_]+$/.test(e.message) && e.hint ? e.hint : e.hint && !/^[a-z_]+$/.test(e.hint) ? `${e.message}${e.message.endsWith('.') ? '' : '.'} ${e.hint}` : e.message) as Error & { code?: string; details?: string | null };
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
/** A new account (for a new college, or someone invited). True when the address must be confirmed first. */
export async function signUp(email: string, password: string): Promise<boolean> {
  const { data, error } = await (await client()).auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  fail(error);
  return !data.session;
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
  studentData: boolean; // the platform owner allowed timetables and exam seating for this campus
  requireReview: boolean; // only approved reviews can be published
}
export async function myCampuses(): Promise<CloudCampus[]> {
  const sb = await client();
  const user = await currentUser();
  if (!user) return [];
  const { data, error } = await sb
    .from('campus_members')
    .select('role, campuses(id, name, live_version, exam_lookup_enabled, reports_enabled, student_data_allowed, require_review)')
    .eq('user_id', user.id);
  fail(error);
  type Row = { role: Role; campuses: { id: string; name: string; live_version: number | null; exam_lookup_enabled: boolean; reports_enabled: boolean; student_data_allowed: boolean; require_review: boolean } | null };
  return ((data ?? []) as unknown as Row[])
    .filter((r) => r.campuses)
    .map((r) => ({ id: r.campuses!.id, name: r.campuses!.name, role: r.role, liveVersion: r.campuses!.live_version, examLookup: r.campuses!.exam_lookup_enabled, reports: r.campuses!.reports_enabled, studentData: r.campuses!.student_data_allowed, requireReview: r.campuses!.require_review }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function createCampus(id: string, name: string): Promise<void> {
  fail((await (await client()).rpc('create_campus', { p_id: id, p_name: name })).error);
}
/** Owners only (the database refuses everyone else). */
export async function setCampusFlags(id: string, flags: { examLookup?: boolean; reports?: boolean; requireReview?: boolean; analytics?: boolean }): Promise<void> {
  const patch: Record<string, boolean> = {};
  if (flags.analytics !== undefined) patch.analytics_enabled = flags.analytics;
  if (flags.examLookup !== undefined) patch.exam_lookup_enabled = flags.examLookup;
  if (flags.reports !== undefined) patch.reports_enabled = flags.reports;
  if (flags.requireReview !== undefined) patch.require_review = flags.requireReview;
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

// --- Invites (the person accepts when signed in with that confirmed address) ---
export interface Invite {
  email: string;
  role: Role;
  expiresAt: string;
}
export async function listInvites(campus: string): Promise<Invite[]> {
  const { data, error } = await (await client()).rpc('list_invites', { p_campus: campus });
  fail(error);
  return ((data ?? []) as Array<{ email: string; role: Role; expires_at: string }>).map((i) => ({ email: i.email, role: i.role, expiresAt: i.expires_at }));
}
/** Records the invite and emails a sign-in link. mailed = false: the invite stands, but tell them yourself. */
export async function inviteMember(campus: string, email: string, role: Role): Promise<{ mailed: boolean }> {
  const sb = await client();
  fail((await sb.rpc('invite_member', { p_campus: campus, p_email: email, p_role: role })).error);
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
  return { mailed: !error };
}
export async function cancelInvite(campus: string, email: string): Promise<void> {
  fail((await (await client()).rpc('cancel_invite', { p_campus: campus, p_email: email })).error);
}
export interface MyInvite {
  campusId: string;
  campusName: string;
  role: Role;
  invitedBy: string | null;
}
export async function myInvites(): Promise<MyInvite[]> {
  const { data, error } = await (await client()).rpc('my_invites');
  fail(error);
  return ((data ?? []) as Array<{ campus_id: string; campus_name: string; role: Role; invited_by: string | null }>).map((i) => ({ campusId: i.campus_id, campusName: i.campus_name, role: i.role, invitedBy: i.invited_by }));
}
export async function answerInvite(campus: string, accept: boolean): Promise<void> {
  fail((await (await client()).rpc('answer_invite', { p_campus: campus, p_accept: accept })).error);
}

// --- Platform owner: which colleges may use student data (the database refuses everyone else) ---
export interface PlatformCampus {
  id: string;
  name: string;
  liveVersion: number | null;
  owners: string;
  members: number;
  studentData: boolean;
}
export async function isPlatformAdmin(): Promise<boolean> {
  const { data, error } = await (await client()).rpc('is_platform_admin');
  return !error && data === true;
}
export async function platformCampuses(): Promise<PlatformCampus[]> {
  const { data, error } = await (await client()).rpc('platform_campuses');
  fail(error);
  type Row = { id: string; name: string; live_version: number | null; owners: string | null; members: number; student_data_allowed: boolean };
  return ((data ?? []) as Row[]).map((c) => ({ id: c.id, name: c.name, liveVersion: c.live_version, owners: c.owners ?? '', members: c.members, studentData: c.student_data_allowed }));
}
export async function setStudentData(campus: string, allowed: boolean): Promise<void> {
  fail((await (await client()).rpc('set_student_data', { p_campus: campus, p_allowed: allowed })).error);
}

// --- Who is working on what: one lock per floor, kept for 3 minutes at a time ---
export interface FloorLock {
  floorId: string;
  email: string;
  mine: boolean;
  since: string;
}
export interface TeamStatus {
  draftVersion: number;
  savedBy: string | null;
  openReviews: number;
  locks: FloorLock[];
}
export async function teamStatus(campus: string): Promise<TeamStatus> {
  const { data, error } = await (await client()).rpc('team_status', { p_campus: campus });
  fail(error);
  return data as TeamStatus;
}
/** Takes (or keeps) the lock; ok = false when someone else has it. */
export async function lockFloor(campus: string, floorId: string): Promise<FloorLock & { ok: boolean }> {
  const { data, error } = await (await client()).rpc('lock_floor', { p_campus: campus, p_floor: floorId });
  fail(error);
  const l = data as { ok: boolean; floorId: string; email: string; since: string };
  return { ...l, mine: l.ok };
}
export async function unlockFloor(campus: string, floorId: string, force = false): Promise<void> {
  fail((await (await client()).rpc('unlock_floor', { p_campus: campus, p_floor: floorId, p_force: force })).error);
}

// --- Change history and reviews ---
export async function listActivity(campus: string, before?: number): Promise<ActivityEntry[]> {
  const { data, error } = await (await client()).rpc('list_activity', { p_campus: campus, p_before: before ?? null });
  fail(error);
  return (data ?? []) as ActivityEntry[];
}
/** A saved version of the draft (the last 40 are kept). */
export async function loadSnapshot(campus: string, version: number): Promise<CloudDraft | null> {
  const { data, error } = await (await client()).from('draft_snapshots').select('doc, version, saved_at').eq('campus_id', campus).eq('version', version).maybeSingle();
  fail(error);
  return data ? toDraft(data.doc, data.version as number, data.saved_at as string) : null;
}
export interface Review {
  id: number;
  version: number;
  note: string;
  status: 'open' | 'approved' | 'changes' | 'superseded' | 'withdrawn' | 'published';
  by: string | null;
  mine: boolean;
  at: string;
  reviewer: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  publishedVersion: number | null;
  hasDoc: boolean;
}
export async function listReviews(campus: string): Promise<Review[]> {
  const { data, error } = await (await client()).rpc('list_reviews', { p_campus: campus });
  fail(error);
  type Row = { id: number; draft_version: number; note: string; status: Review['status']; submitted_email: string | null; mine: boolean; submitted_at: string; reviewed_email: string | null; reviewed_at: string | null; review_note: string | null; published_version: number | null; has_doc: boolean };
  return ((data ?? []) as Row[]).map((r) => ({
    id: r.id,
    version: r.draft_version,
    note: r.note,
    status: r.status,
    by: r.submitted_email,
    mine: r.mine,
    at: r.submitted_at,
    reviewer: r.reviewed_email,
    reviewedAt: r.reviewed_at,
    reviewNote: r.review_note,
    publishedVersion: r.published_version,
    hasDoc: r.has_doc,
  }));
}
export async function loadReviewDoc(id: number): Promise<StudioDoc> {
  const { data, error } = await (await client()).from('reviews').select('doc').eq('id', id).maybeSingle();
  fail(error);
  if (!data?.doc) throw new Error('The drawing of this review is no longer kept.');
  return toDraft(data.doc, 0, '').doc;
}
export async function submitReview(campus: string, version: number, note: string): Promise<void> {
  fail((await (await client()).rpc('submit_review', { p_campus: campus, p_version: version, p_note: note })).error);
}
export async function decideReview(id: number, approve: boolean, note: string): Promise<void> {
  fail((await (await client()).rpc('decide_review', { p_review: id, p_approve: approve, p_note: note })).error);
}
export async function withdrawReview(id: number): Promise<void> {
  fail((await (await client()).rpc('withdraw_review', { p_review: id })).error);
}

// --- Drafts (with a version check: a save based on an old version is refused) ---
export interface CloudDraft {
  doc: StudioDoc;
  raw: unknown; // as stored
  version: number;
  updatedAt: string;
}
function toDraft(raw: unknown, version: number, updatedAt: string): CloudDraft {
  const parsed = StudioDocSchema.safeParse(raw);
  if (!parsed.success) throw new Error('The saved draft is not a valid Studio project.');
  return { doc: parsed.data, raw, version, updatedAt };
}
export async function loadDraft(campus: string): Promise<CloudDraft | null> {
  const { data, error } = await (await client()).from('drafts').select('doc, version, updated_at').eq('campus_id', campus).maybeSingle();
  fail(error);
  if (!data) return null;
  return toDraft(data.doc, data.version as number, data.updated_at as string);
}
export type SaveResult =
  | { ok: true; version: number }
  | { ok: false; why: 'conflict'; theirVersion: number } // someone saved since
  | { ok: false; why: 'locked'; floorId: string; email: string } // it changes a floor someone else is editing
  | { ok: false; why: 'stickers'; taken: string[] }; // these sticker codes belong to another campus
/** expected = the version this copy was based on (0 = the campus has no draft yet). */
export async function saveDraft(campus: string, doc: unknown, expected: number): Promise<SaveResult> {
  const { data, error } = await (await client()).rpc('save_draft', { p_campus: campus, p_doc: doc, p_expected: expected });
  if (error?.message === 'draft_conflict') return { ok: false, why: 'conflict', theirVersion: Number(error.details) || 0 };
  if (error?.message === 'floor_locked') return { ok: false, why: 'locked', ...(JSON.parse(error.details || '{}') as { floorId: string; email: string }) };
  if (error?.message === 'sticker_taken') return { ok: false, why: 'stickers', taken: JSON.parse(error.details || '[]') as string[] };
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
export async function publish(campus: string, version: number, manifest: CampusManifest, files: PublishFile[], note: string, progress: (msg: string) => void, reviewId?: number): Promise<void> {
  const versioned = files.filter((f) => f.immutable);
  let n = 0;
  for (const f of versioned) {
    progress(`Uploading ${++n} of ${versioned.length}: ${f.name}`);
    await upload(campus, f).catch((e: Error) => {
      if (!/exists|Duplicate/i.test(e.message)) throw e; // left over from an interrupted try of the same version
    });
  }
  progress('Recording the version…');
  fail((await (await client()).rpc('record_publish', { p_campus: campus, p_version: version, p_manifest: manifest, p_note: note, p_review: reviewId ?? null })).error);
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
/** The map phones have now, read from the public files like a phone does (null: nothing published). */
export async function loadLive(campus: string): Promise<CampusView | null> {
  const base = publishedBaseUrl(SUPABASE_URL, campus);
  const read = async (file: string) => {
    const res = await fetch(base + file, { cache: file === 'campus.json' ? 'no-store' : 'default' });
    if (!res.ok) throw new Error(`Could not read the published map (${file}: HTTP ${res.status}).`);
    return res.json() as Promise<unknown>;
  };
  const manifest = CampusManifestSchema.parse(await read('campus.json'));
  const files = [...manifest.buildings.flatMap((b) => b.floors.map((f) => f.file)), ...(manifest.outdoor ? [manifest.outdoor.file] : [])];
  const [floors, theme] = await Promise.all([Promise.all(files.map(async (f) => FloorSchema.parse(await read(f)))), manifest.themeFile ? read(manifest.themeFile) : undefined]);
  return viewOfPublished(manifest, floors, theme);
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

// --- "Report wrong info" inbox: new → seen (looking into it) → done / ignored, with a team note ---
export type ReportStatus = 'new' | 'seen' | 'done' | 'ignored';
export interface Report {
  id: number;
  floorId: string | null;
  roomId: string | null;
  message: string;
  status: ReportStatus;
  note: string | null;
  createdAt: string;
  updatedAt: string | null;
}
export async function listReports(campus: string): Promise<Report[]> {
  const { data, error } = await (await client()).from('reports').select('id, floor_id, room_id, message, status, note, created_at, updated_at').eq('campus_id', campus).order('created_at', { ascending: false }).limit(300);
  fail(error);
  type Row = { id: number; floor_id: string | null; room_id: string | null; message: string; status: ReportStatus; note: string | null; created_at: string; updated_at: string | null };
  return ((data ?? []) as Row[]).map((r) => ({ id: r.id, floorId: r.floor_id, roomId: r.room_id, message: r.message, status: r.status, note: r.note, createdAt: r.created_at, updatedAt: r.updated_at }));
}
/** Changes a report's status and/or note (who and when are filled in by the database). */
export async function updateReport(id: number, patch: { status?: ReportStatus; note?: string | null }): Promise<void> {
  const { data, error } = await (await client()).from('reports').update(patch).eq('id', id).select('id');
  fail(error);
  if (!data?.length) throw new Error('Only editors can change reports.');
}

/** Whether phones count anonymous usage for this campus; null when the database doesn't have it yet (SQL step 11 not run). */
export async function analyticsEnabled(campus: string): Promise<boolean | null> {
  const { data, error } = await (await client()).from('campuses').select('analytics_enabled').eq('id', campus);
  if (error) return null;
  return (data as Array<{ analytics_enabled: boolean }>)[0]?.analytics_enabled ?? null;
}

// --- Usage dashboard: daily counts of anonymous events (any member; event_summary checks the role) ---
export async function eventSummary(campus: string, from: string, to: string): Promise<EventCount[]> {
  const { data, error } = await (await client()).rpc('event_summary', { p_campus: campus, p_from: from, p_to: to });
  fail(error);
  type Row = { day: string; kind: EventCount['kind']; sticker: string | null; floor_id: string | null; room_id: string | null; term: string | null; n: number; value_sum: number | null };
  return ((data ?? []) as Row[]).map((r) => ({ day: String(r.day).slice(0, 10), kind: r.kind, sticker: r.sticker, floor: r.floor_id, room: r.room_id, term: r.term, n: Number(r.n), valueSum: r.value_sum }));
}
