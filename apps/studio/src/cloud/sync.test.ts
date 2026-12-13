import { describe, expect, it } from 'vitest';
import { addFloor, addRoom, allShortIds, changedFloors, createStudioDoc, projectFloors, setFloorDetails, switchFloor, type StudioDoc } from '@campus-nav/core';
import type { CloudDraft } from '../state/storage';
import { pullDraft, saveProject, type DraftApi } from './sync';

const square = (x: number) => [{ x, y: 0 }, { x: x + 4, y: 0 }, { x: x + 4, y: 4 }, { x, y: 4 }];
const room = (doc: StudioDoc, floorId: string, label: string) => addRoom(switchFloor(doc, floorId), square(Number(label)), { label, type: 'office', aliases: [], hidden: false }).doc;
const labels = (doc: StudioDoc, id: string) => projectFloors(doc).find((f) => f.floor.id === id)?.floor.rooms.map((r) => r.label);
const base = room(addFloor(room(createStudioDoc(), 'B1-F1', '10'), 'B1'), 'B1-F2', '20');

/** A server with versions and locks, like save_draft. */
function server(start: StudioDoc | null, o: { locks?: Record<string, string>; taken?: string[]; forget?: boolean } = {}) {
  const versions: StudioDoc[] = start ? [start] : [];
  const draft = (): CloudDraft | null => (versions.length ? { doc: versions.at(-1)!, raw: versions.at(-1), version: versions.length, updatedAt: '' } : null);
  const api: DraftApi = {
    loadDraft: async () => draft(),
    loadVersion: async (_c, v) => (o.forget ? null : (versions[v - 1] ?? null)),
    saveDraft: async (_c, doc, expected) => {
      if (expected !== versions.length) return { ok: false, why: 'conflict', theirVersion: versions.length };
      const locked = changedFloors(versions.at(-1) ?? createStudioDoc(), doc as StudioDoc).find((f) => o.locks?.[f]);
      if (locked) return { ok: false, why: 'locked', floorId: locked, email: o.locks![locked] };
      const taken = o.taken?.filter((s) => allShortIds(doc as StudioDoc).has(s)) ?? [];
      if (taken.length) return { ok: false, why: 'stickers', taken };
      return { ok: true, version: versions.push(doc as StudioDoc) };
    },
  };
  return { api, versions };
}

describe('saving together', () => {
  it('the first save, a normal save and nothing to save', async () => {
    const s = server(null);
    expect(await saveProject(s.api, 'c', base, 0)).toMatchObject({ kind: 'saved', version: 1, changed: true });
    expect(await saveProject(s.api, 'c', base, 1)).toMatchObject({ kind: 'saved', version: 1, changed: false });
    expect(await saveProject(s.api, 'c', room(base, 'B1-F1', '11'), 1)).toMatchObject({ kind: 'saved', version: 2, fromThem: [] });
  });

  it('keeps both people’s floors', async () => {
    const s = server(base);
    await saveProject(s.api, 'c', room(base, 'B1-F2', '21'), 1);
    const r = await saveProject(s.api, 'c', room(base, 'B1-F1', '11'), 1);
    expect(r).toMatchObject({ kind: 'saved', version: 3, fromThem: [{ id: 'B1-F2' }] });
    for (const d of [(r as { doc: StudioDoc }).doc, s.versions[2]]) expect([labels(d, 'B1-F1'), labels(d, 'B1-F2')]).toEqual([['10', '11'], ['20', '21']]);
  });

  it('asks when both changed a floor, then does what was chosen', async () => {
    const s = server(base);
    await saveProject(s.api, 'c', room(base, 'B1-F2', '21'), 1);
    const mine = room(base, 'B1-F2', '30');
    expect(await saveProject(s.api, 'c', mine, 1)).toEqual({ kind: 'choose', parts: [{ part: 'B1-F2', label: 'Main building, Floor 2' }], version: 2 });
    expect(s.versions).toHaveLength(2); // nothing overwritten
    await saveProject(s.api, 'c', mine, 1, { choices: { 'B1-F2': 'mine' } });
    expect(labels(s.versions[2], 'B1-F2')).toEqual(['20', '30']);
  });

  it('without a common version it asks which project to keep', async () => {
    const s = server(base, { forget: true });
    const mine = room(base, 'B1-F1', '12');
    expect(await saveProject(s.api, 'c', mine, 0)).toEqual({ kind: 'replace', version: 1 });
    expect(await saveProject(s.api, 'c', mine, 0, { keepMine: true })).toMatchObject({ kind: 'saved', version: 2 });
  });

  it('a floor someone else is editing is held back, the rest is saved', async () => {
    const s = server(base, { locks: { 'B1-F2': 'maya@x.y' } });
    const mine = room(room(base, 'B1-F2', '21'), 'B1-F1', '11');
    const r = await saveProject(s.api, 'c', mine, 1);
    expect(r).toMatchObject({ kind: 'saved', version: 2, held: [{ id: 'B1-F2', email: 'maya@x.y' }] });
    expect([labels(s.versions[1], 'B1-F1'), labels(s.versions[1], 'B1-F2')]).toEqual([['10', '11'], ['20']]);
    expect(labels((r as { doc: StudioDoc }).doc, 'B1-F2')).toEqual(['20', '21']); // still on this computer
    // only that floor changed: nothing to save
    expect(await saveProject(s.api, 'c', (r as { doc: StudioDoc }).doc, 2)).toMatchObject({ changed: false, version: 2, held: [{ id: 'B1-F2' }] });
  });

  it('copied sticker codes of another campus are replaced', async () => {
    const q = { shortId: 'abcdef', campusId: 'x', floorId: 'B1-F1', x: 1, y: 1, bearing: 0, nodeId: 'n', heightM: 1.4, sizeMm: 100 } as unknown as StudioDoc['floor']['qrRecords'][number];
    const f1 = switchFloor(base, 'B1-F1');
    const mine = { ...f1, floor: { ...f1.floor, qrRecords: [q] } };
    const s = server(base, { taken: ['abcdef'] });
    const r = await saveProject(s.api, 'c', mine, 1);
    expect(r).toMatchObject({ kind: 'saved', renewed: 1 });
    expect([...allShortIds((r as { doc: StudioDoc }).doc)]).toEqual([...allShortIds(s.versions[1])]);
    expect(allShortIds(s.versions[1]).has('abcdef')).toBe(false);
  });

  it('brings in newer work', async () => {
    const s = server(base);
    expect(await pullDraft(s.api, 'c', base, 1)).toEqual({ kind: 'same' });
    await saveProject(s.api, 'c', setFloorDetails(base, 'B1-F2', { label: 'Upper' }), 1);
    const r = await pullDraft(s.api, 'c', room(base, 'B1-F1', '11'), 1);
    expect(r).toMatchObject({ kind: 'pulled', version: 2, fromThem: [{ id: 'B1-F2' }] });
    expect(projectFloors((r as { doc: StudioDoc }).doc).map((f) => f.floorLabel)).toEqual(['Floor 1', 'Upper']);
  });
});
