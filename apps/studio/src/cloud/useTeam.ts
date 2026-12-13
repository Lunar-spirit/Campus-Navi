// useTeam.ts — several people on one campus, live: who is editing which floor (locks, kept while you
// draw and given back after a pause), other people's saved work brought in by itself, and saving.
// A floor is locked by the first change to it; if someone else turns out to have it, that change is
// taken back with a message. The database refuses the save anyway: this only saves people lost work.
import { useCallback, useEffect, useRef, useState } from 'react';
import { StudioDocSchema, campusChanged, changedFloors, mergeProjects, projectFloorName, projectFloors, sameProject, syncShafts, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { startAccount, useAccount } from './account';
import { getSession, setSession, useSession } from './session';
import { pullDraft, saveProject, type Choices, type DraftApi } from './sync';
import { can } from './ui';

const POLL_MS = 10_000;
const RENEW_MS = 30_000; // the database keeps a lock for 3 minutes
const IDLE_MS = 10 * 60_000; // no change to a floor for this long: it is saved and given back

export type Conflict = { kind: 'choose'; parts: Array<{ part: string; label: string }>; version: number; saving: boolean } | { kind: 'replace'; version: number };

export interface Team {
  campus: cloud.CloudCampus | undefined;
  active: boolean; // this project is the draft of a campus online
  locks: cloud.FloorLock[];
  lockedBy: cloud.FloorLock | null; // someone else is editing the open floor
  readOnly: boolean; // the open floor can't be changed right now
  dirty: boolean; // there are changes the others don't have yet
  busy: boolean;
  conflict: Conflict | null;
  notice: string | null;
  openReviews: number;
  say: (notice: string | null) => void;
  /** Call before every change: a reason why it isn't possible, or null. */
  guard: (before: StudioDoc, next: StudioDoc) => string | null;
  save: (o?: { choices?: Choices; keepMine?: boolean }) => Promise<string>;
  resolve: (choices: Choices) => Promise<string>;
  open: () => Promise<string>;
  finish: (floorId: string) => Promise<string>;
  free: (floorId: string) => Promise<string>;
  leave: () => Promise<void>; // gives every floor back (signing out)
}

interface Hooks {
  /** Other people's work arrived: show `doc`; undo must keep the floors in `ids` as they are now. */
  onMerged: (doc: StudioDoc, ids: string[], campusToo: boolean) => void;
  /** Take back the changes to a floor that turned out to be someone else's. */
  onDenied: (floorId: string, before: StudioDoc) => void;
  /** A whole other project was opened. */
  onOpened: (doc: StudioDoc) => void;
  /** New plan images arrived. */
  onPlans: () => void;
}

const bases = new Map<string, { version: number; doc: StudioDoc }>(); // the parsed base of each campus
async function loadVersion(campus: string, version: number): Promise<StudioDoc | null> {
  const known = bases.get(campus);
  if (known?.version === version) return known.doc;
  const kept = await cloud.loadBase(campus);
  const parsed = kept?.version === version ? StudioDocSchema.safeParse(kept.raw) : null;
  const doc = parsed?.success ? parsed.data : ((await cloud.loadSnapshot(campus, version))?.doc ?? null);
  if (doc) bases.set(campus, { version, doc });
  return doc;
}
const api: DraftApi = { loadDraft: cloud.loadDraft, saveDraft: cloud.saveDraft, loadVersion };

async function rebase(campus: string, base: cloud.DraftBase): Promise<void> {
  const parsed = StudioDocSchema.safeParse(base.raw);
  if (parsed.success) bases.set(campus, { version: base.version, doc: parsed.data });
  else bases.delete(campus);
  await cloud.saveBase(campus, base);
  setSession({ baseVersion: base.version, savedAt: new Date().toISOString() });
}

/** Plan images of the floors that changed go along with the save. */
async function uploadPlans(campus: string, doc: StudioDoc, floorIds: string[]): Promise<number> {
  let n = 0;
  for (const f of projectFloors(doc)) {
    const blob = floorIds.includes(f.floor.id) ? await cloud.loadPlan(f.floor.id) : null;
    if (blob) (await cloud.uploadPlan(campus, f.floor.id, blob), n++);
  }
  return n;
}

export function useTeam(doc: StudioDoc, enabled: boolean, hooks: Hooks): Team {
  const account = useAccount();
  const session = useSession();
  const campus = account.campuses.find((c) => c.id === session.campusId);
  const active = enabled && !!account.user && !!campus && session.baseVersion > 0;
  const [status, setStatus] = useState<cloud.TeamStatus | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const live = useRef({ doc, hooks, campus, active, status, conflict });
  live.current = { doc, hooks, campus, active, status, conflict };
  const working = useRef(false); // a save or a pull is running
  const queue = useRef<Promise<void>>(Promise.resolve());
  const edited = useRef(new Map<string, number>()); // my floors → time of my last change
  const renewed = useRef(new Map<string, number>());
  const asking = useRef(new Set<string>()); // floors whose lock is being asked for

  const campusId = campus?.id;
  useEffect(() => {
    if (enabled && session.campusId && session.baseVersion > 0) startAccount();
  }, [enabled, session.campusId, session.baseVersion]);
  useEffect(() => {
    edited.current.clear();
    renewed.current.clear();
    setStatus(null);
    setConflict(null);
  }, [campusId, active]);

  const note = (floorId: string, lock: cloud.FloorLock | null) =>
    setStatus((s) => (s ? { ...s, locks: [...s.locks.filter((l) => l.floorId !== floorId), ...(lock ? [lock] : [])] } : lock ? { draftVersion: getSession().baseVersion, savedBy: null, openReviews: 0, locks: [lock] } : s));

  /** Only one save or pull at a time; the next one waits its turn. */
  const exclusive = async <T,>(work: () => Promise<T>): Promise<T> => {
    const turn = queue.current;
    let finished = () => {};
    queue.current = new Promise((done) => (finished = done));
    await turn;
    working.current = true;
    setBusy(true);
    try {
      return await work();
    } finally {
      working.current = false;
      setBusy(false);
      finished();
    }
  };

  /** Shows the put-together project, keeping what was drawn while it was being saved. */
  const show = async (id: string, snapshot: StudioDoc, r: { doc: StudioDoc; fromThem: Array<{ id: string }> }) => {
    const now = live.current.doc;
    const next = now === snapshot ? r.doc : mergeProjects(snapshot, now, r.doc).doc;
    if (next !== now && !sameProject(next, now)) live.current.hooks.onMerged(next, r.fromThem.map((f) => f.id), campusChanged(next, now));
    if (!r.fromThem.length) return;
    let plans = 0;
    for (const f of r.fromThem) {
      const blob = await cloud.downloadPlan(id, f.id);
      if (blob) (await cloud.savePlan(f.id, blob), plans++);
    }
    if (plans) live.current.hooks.onPlans();
  };
  const ask = (r: { kind: 'choose'; parts: Array<{ part: string; label: string }>; version: number } | { kind: 'replace'; version: number }, saving: boolean): string => {
    setConflict(r.kind === 'choose' ? { ...r, saving } : r);
    return r.kind === 'choose'
      ? `You and someone else both changed ${r.parts.map((p) => p.label).join(', ')}. Choose which to keep. Nothing was overwritten.`
      : `Someone else saved this campus (version ${r.version}) and this computer’s copy isn’t based on it. Nothing was overwritten.`;
  };

  const save = (o: { choices?: Choices; keepMine?: boolean } = {}): Promise<string> =>
    exclusive(async () => {
      const id = live.current.campus!.id;
      const mine = live.current.doc;
      const { baseVersion } = getSession();
      const before = baseVersion > 0 ? await loadVersion(id, baseVersion) : null;
      const r = await saveProject(api, id, mine, baseVersion, o);
      if (r.kind !== 'saved') throw new Error(ask(r, true));
      setConflict(null);
      await rebase(id, r.base);
      await show(id, mine, r);
      const plans = r.changed ? await uploadPlans(id, mine, before && !o.keepMine ? changedFloors(before, mine) : projectFloors(mine).map((f) => f.floor.id)) : 0;
      return [
        r.changed ? `Saved as version ${r.version}${plans ? ` with ${plans} plan image${plans === 1 ? '' : 's'}` : ''}.` : `Nothing new to save (version ${r.version}).`,
        ...(r.fromThem.length ? [`Also has the others’ work on ${r.fromThem.map((f) => f.label).join(', ')}.`] : []),
        ...r.held.map((h) => `${h.label} was not saved: ${h.email} is editing it. Your changes to it are still on this computer.`),
        ...(r.renewed ? [`${r.renewed} sticker code${r.renewed === 1 ? '' : 's'} already belonged to another campus and got new ones: print those again.`] : []),
      ].join(' ');
    });

  const pull = (choices: Choices = {}): Promise<string | null> =>
    exclusive(async () => {
      const id = live.current.campus!.id;
      const mine = live.current.doc;
      const r = await pullDraft(api, id, mine, getSession().baseVersion, choices);
      if (r.kind === 'same') return null;
      if (r.kind !== 'pulled') throw new Error(ask(r, false));
      setConflict(null);
      await rebase(id, r.base);
      await show(id, mine, r);
      return r.fromThem.length ? `Brought in new work on ${r.fromThem.map((f) => f.label).join(', ')}${live.current.status?.savedBy ? ` by ${live.current.status.savedBy}` : ''}.` : null;
    });

  const resolve = async (choices: Choices) => {
    const c = live.current.conflict;
    if (c?.kind === 'choose' && c.saving) return save({ choices });
    return (await pull(choices)) ?? 'Done.';
  };

  const open = (): Promise<string> =>
    exclusive(async () => {
      const id = live.current.campus!.id;
      const d = await cloud.loadDraft(id);
      if (!d) return 'This campus has no saved draft yet. Save yours first.';
      await Promise.all(projectFloors(d.doc).map(async (f) => cloud.savePlan(f.floor.id, await cloud.downloadPlan(id, f.floor.id))));
      await rebase(id, { version: d.version, raw: d.raw });
      setSession({ savedAt: d.updatedAt });
      setConflict(null);
      live.current.hooks.onOpened(d.doc);
      return `Opened version ${d.version}.`;
    });

  const giveBack = async (floorId: string) => {
    edited.current.delete(floorId);
    renewed.current.delete(floorId);
    note(floorId, null);
    if (campusId) await cloud.unlockFloor(campusId, floorId);
  };
  const finish = async (floorId: string) => {
    const said = await save();
    await giveBack(floorId);
    return `${said} ${projectFloorName(live.current.doc, floorId)} is free for others now.`;
  };
  const free = async (floorId: string) => {
    await cloud.unlockFloor(campusId!, floorId, true);
    note(floorId, null);
    return `${projectFloorName(live.current.doc, floorId)} is free. What the other person hasn’t saved stays on their computer.`;
  };
  const leave = async () => {
    for (const id of [...edited.current.keys()]) await giveBack(id).catch(() => undefined);
  };

  // ── Every few seconds: who is editing, anything new, keep my floors or give them back ──
  const tick = useCallback(async () => {
    const { campus: c, active: on } = live.current;
    if (!c || !on || working.current) return;
    const asked = Date.now();
    const s = await cloud.teamStatus(c.id).catch(() => null); // offline: try again next time
    if (!s || live.current.campus?.id !== c.id) return;
    setStatus(s);
    const now = Date.now();
    for (const l of s.locks) {
      if (!l.mine) edited.current.delete(l.floorId);
      else if (!edited.current.has(l.floorId)) edited.current.set(l.floorId, now); // mine from before a reload
    }
    for (const [floorId, at] of edited.current) {
      if ((renewed.current.get(floorId) ?? asked) < asked && !s.locks.some((l) => l.floorId === floorId)) {
        // Freed by a publisher, or run out while this computer was asleep: not taken again by itself.
        edited.current.delete(floorId);
        renewed.current.delete(floorId);
        setNotice(`${projectFloorName(live.current.doc, floorId)} is open for others again. Your changes are still here: save them, or keep drawing to go on.`);
      } else if (now - at > IDLE_MS) await finish(floorId).then((t) => setNotice(`${t} (Nothing changed for ${IDLE_MS / 60_000} minutes.)`)).catch((e: Error) => setNotice(e.message));
      else if (now - (renewed.current.get(floorId) ?? 0) > RENEW_MS) {
        const l = await cloud.lockFloor(c.id, floorId).catch(() => null);
        if (!l) continue;
        renewed.current.set(floorId, now);
        if (!l.ok) {
          edited.current.delete(floorId);
          note(floorId, l);
          setNotice(`${projectFloorName(live.current.doc, floorId)} is now being edited by ${l.email}. Your unsaved changes to it stay on this computer.`);
        }
      }
    }
    if (s.draftVersion > getSession().baseVersion && live.current.conflict?.version !== s.draftVersion) await pull().then((t) => t && setNotice(t)).catch(() => undefined); // a question is shown as one; no connection: next time
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) return;
    void tick();
    const t = window.setInterval(() => void tick(), POLL_MS);
    const onFocus = () => void tick();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [active, campusId, tick]);

  // Are there changes the others don't have? (compared a moment after the last change)
  useEffect(() => {
    if (!campusId) return setDirty(false);
    let on = true;
    const t = window.setTimeout(async () => {
      const base = session.baseVersion > 0 ? await loadVersion(campusId, session.baseVersion).catch(() => null) : null;
      if (on) setDirty(!base || !sameProject(syncShafts(base), doc));
    }, 500);
    return () => {
      on = false;
      window.clearTimeout(t);
    };
  }, [doc, campusId, session.baseVersion]);

  const guard = (before: StudioDoc, next: StudioDoc): string | null => {
    if (!active || !campus) return null;
    const floors = changedFloors(before, next);
    if (!floors.length && !campusChanged(before, next)) return null;
    if (!can(campus, 'editor')) return `You can look at ${campus.name} but not change it. Ask its owner to make you an editor.`;
    const taken = status?.locks.find((l) => !l.mine && floors.includes(l.floorId));
    if (taken) return `${projectFloorName(before, taken.floorId)} is being edited by ${taken.email}. You can change it when they are done.`;
    for (const floorId of floors) {
      const mine = edited.current.has(floorId);
      edited.current.set(floorId, Date.now());
      if (mine || asking.current.has(floorId)) continue;
      asking.current.add(floorId);
      void cloud
        .lockFloor(campus.id, floorId)
        .then((l) => {
          note(floorId, l);
          if (l.ok) return void (renewed.current.set(floorId, Date.now()), tick());
          edited.current.delete(floorId);
          live.current.hooks.onDenied(floorId, before);
          setNotice(`${projectFloorName(before, floorId)} is being edited by ${l.email}. Your change was taken back; you can change it when they are done.`);
        })
        .catch(() => edited.current.delete(floorId)) // offline: asked again with the next change
        .finally(() => asking.current.delete(floorId));
    }
    return null;
  };

  const lock = status?.locks.find((l) => l.floorId === doc.floor.id && !l.mine);
  return {
    campus,
    active,
    locks: active ? (status?.locks ?? []) : [],
    lockedBy: (active && lock) || null,
    readOnly: active && (!can(campus, 'editor') || !!lock),
    dirty,
    busy,
    conflict,
    notice,
    openReviews: status?.openReviews ?? 0,
    say: setNotice,
    guard,
    save,
    resolve,
    open,
    finish,
    free,
    leave,
  };
}

