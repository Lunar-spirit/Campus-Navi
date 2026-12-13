// sync.ts — saving the draft when several people work on the same campus. Each save is put together
// from three versions: the one this copy started from, this copy, and the newest saved one. Floors only
// one person changed are simply combined; only a floor both changed is a question. The database checks
// everything again (version, floor locks, sticker codes).
import { mergeProjects, projectFloorName, renewStickers, restoreFloor, sameProject, syncShafts, withSavedFloors, type MergeConflict, type MergeResult, type StudioDoc } from '@campus-nav/core';
import type { CloudDraft, DraftBase, SaveResult } from '../state/storage';

export interface DraftApi {
  loadDraft(campus: string): Promise<CloudDraft | null>;
  saveDraft(campus: string, doc: unknown, expected: number): Promise<SaveResult>;
  /** The version this copy started from (null: no longer known). */
  loadVersion(campus: string, version: number): Promise<StudioDoc | null>;
}
export type Choices = Record<string, 'mine' | 'theirs'>;
type Ask =
  | { kind: 'choose'; parts: MergeConflict[]; version: number } // both changed these
  | { kind: 'replace'; version: number }; // nothing to compare with: one whole project or the other
export type SaveOutcome =
  | Ask
  | {
      kind: 'saved';
      version: number;
      doc: StudioDoc; // what this computer should show now
      base: DraftBase;
      changed: boolean; // false: there was nothing to save
      fromThem: MergeResult['fromThem'];
      held: Array<{ id: string; label: string; email: string }>; // not saved: someone else is editing these floors
      renewed: number; // stickers that got a new code
    };
export type PullOutcome = Ask | { kind: 'same' } | { kind: 'pulled'; version: number; doc: StudioDoc; base: DraftBase; fromThem: MergeResult['fromThem'] };

async function merge(api: DraftApi, campus: string, mine: StudioDoc, baseVersion: number, latest: CloudDraft, choices: Choices): Promise<Ask | MergeResult> {
  const base = baseVersion > 0 ? await api.loadVersion(campus, baseVersion) : null;
  if (!base) return { kind: 'replace', version: latest.version };
  const r = mergeProjects(syncShafts(base), mine, syncShafts(latest.doc), choices);
  return r.conflicts.length ? { kind: 'choose', parts: r.conflicts, version: latest.version } : r;
}

/** Brings in what others saved since. */
export async function pullDraft(api: DraftApi, campus: string, mine: StudioDoc, baseVersion: number, choices: Choices = {}): Promise<PullOutcome> {
  const latest = await api.loadDraft(campus);
  if (!latest || latest.version === baseVersion) return { kind: 'same' };
  const r = await merge(api, campus, mine, baseVersion, latest, choices);
  if ('kind' in r) return r;
  return { kind: 'pulled', version: latest.version, doc: r.doc, base: { version: latest.version, raw: latest.raw }, fromThem: r.fromThem };
}

const TRIES = 4;
/** keepMine: replace the saved draft with this copy without comparing (after asking). */
export async function saveProject(api: DraftApi, campus: string, mine: StudioDoc, baseVersion: number, o: { choices?: Choices; keepMine?: boolean } = {}): Promise<SaveOutcome> {
  for (let i = 0; i < TRIES; i++) {
    const latest = await api.loadDraft(campus);
    const version = latest?.version ?? 0;
    let doc = mine;
    let fromThem: MergeResult['fromThem'] = [];
    if (latest && version !== baseVersion && !o.keepMine) {
      const r = await merge(api, campus, mine, baseVersion, latest, o.choices ?? {});
      if ('kind' in r) return r;
      ({ doc, fromThem } = r);
    }
    const saved = latest && syncShafts(latest.doc);
    const held: Extract<SaveOutcome, { kind: 'saved' }>['held'] = [];
    let send = doc; // doc without the floors someone else is editing
    let renewed = 0;
    for (;;) {
      if (latest && saved && sameProject(send, saved)) return { kind: 'saved', version, doc, base: { version, raw: latest.raw }, changed: false, fromThem, held, renewed };
      const raw = latest && saved ? withSavedFloors(send, saved, latest.raw) : send;
      const r = await api.saveDraft(campus, raw, version);
      if (r.ok) return { kind: 'saved', version: r.version, doc, base: { version: r.version, raw }, changed: true, fromThem, held, renewed };
      if (r.why === 'conflict') break; // someone saved this very second: start over
      if (r.why === 'locked') {
        const label = projectFloorName(doc, r.floorId);
        if (!saved || held.some((h) => h.id === r.floorId)) throw new Error(`${label} is being edited by ${r.email}. Save again when they are done.`);
        held.push({ id: r.floorId, label, email: r.email });
        send = restoreFloor(send, r.floorId, saved);
      } else {
        if (renewed) throw new Error('Some sticker codes belong to another campus and could not be replaced.');
        renewed = r.taken.length;
        doc = renewStickers(doc, r.taken);
        send = held.reduce((d, h) => restoreFloor(d, h.id, saved!), doc); // the same new codes in both
      }
    }
  }
  throw new Error('Others are saving at the same moment. Try again.');
}
