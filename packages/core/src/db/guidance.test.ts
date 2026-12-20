// guidance.test.ts — the database rule for the guidance modes (AR / Camera guide): only owners and
// publishers may change doc.project.guidance in a campus's draft, whoever saves it and however; every
// change is in the change history. Runs the real migrations in a real Postgres (testDb.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { openTestDb, type TestDb } from './testDb';
import { activityText } from '../team/activity';

const id = (n: number) => `00000000-0000-0000-0000-00000000010${n}`;
const OWNER = id(1), PUBLISHER = id(2), EDITOR = id(3), VIEWER = id(4), OUTSIDER = id(5);
const USERS = { [OWNER]: 'owner@a.edu', [PUBLISHER]: 'publisher@a.edu', [EDITOR]: 'editor@a.edu', [VIEWER]: 'viewer@a.edu', [OUTSIDER]: 'owner@b.edu' };

/** A small Studio project; `guidance` goes in project.guidance when given. */
const project = (o: { label?: string; guidance?: object } = {}) =>
  JSON.stringify({
    version: 1,
    campusName: 'A',
    floor: { campusId: 'x', buildingId: 'B1', id: 'B1-F1', rooms: [{ id: 'B1-F1-R001', label: o.label ?? '101' }], qrRecords: [{ shortId: 'gd01' }] },
    floorLabel: 'Floor 1',
    elevationM: 0,
    calibration: null,
    counters: {},
    plan: { opacity: 0.5, visible: true },
    project: { buildings: [], floors: [], connections: [], ...(o.guidance ? { guidance: o.guidance } : {}) },
  });

const CAMERA_ON = { ar: false, camera: true, buildings: {}, floors: {} };
const CAMERA_ON_B2_OFF = { ar: false, camera: true, buildings: {}, floors: { 'B1-F2': { camera: false } } };

let db: TestDb;
let version = 0;
const save = async (who: string, doc: string) => {
  const v = (await db.as<{ v: number }>(who, `select public.save_draft('college-a', $1::jsonb, $2) as v`, [doc, version]))[0].v;
  version = v;
  return v;
};

beforeAll(async () => {
  db = await openTestDb(USERS);
  await db.as(OWNER, `select public.create_campus('college-a', 'College A')`);
  await db.as(OUTSIDER, `select public.create_campus('college-b', 'College B')`);
  for (const [uid, role] of [[PUBLISHER, 'publisher'], [EDITOR, 'editor'], [VIEWER, 'viewer']]) {
    await db.as(OWNER, `select public.invite_member('college-a', $1, $2)`, [USERS[uid], role]);
    await db.as(uid, `select public.answer_invite('college-a', true)`);
  }
  await save(EDITOR, project()); // the first draft: no guidance settings
}, 60_000);

describe('guidance modes: only owners and publishers change them', () => {
  it('an editor can save map changes, but not a change to the guidance modes', async () => {
    expect(await save(EDITOR, project({ label: '102' }))).toBe(2);
    const msg = await db.refused(EDITOR, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ label: '102', guidance: CAMERA_ON }), version]);
    expect(msg).toContain('guidance_locked');
    expect(await db.refused(VIEWER, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ guidance: CAMERA_ON }), version])).toContain('can');
    expect(await db.refused(OUTSIDER, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ guidance: CAMERA_ON }), version])).toContain('can');
  });

  it('a publisher turns the Camera guide on; then the owner turns it off for one floor', async () => {
    await save(PUBLISHER, project({ label: '102', guidance: CAMERA_ON }));
    await save(OWNER, project({ label: '102', guidance: CAMERA_ON_B2_OFF }));
    const doc = (await db.as<{ doc: { project: { guidance: unknown } } }>(VIEWER, `select doc from public.drafts where campus_id = 'college-a'`))[0].doc;
    expect(doc.project.guidance).toEqual(CAMERA_ON_B2_OFF);
  });

  it('an editor can keep saving with the settings as they are (and still can’t remove them)', async () => {
    await save(EDITOR, project({ label: '103', guidance: CAMERA_ON_B2_OFF }));
    expect(await db.refused(EDITOR, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ label: '104' }), version])).toContain('guidance_locked');
  });

  it('nobody writes the drafts table directly, so the rule can’t be skipped', async () => {
    for (const who of [EDITOR, PUBLISHER, OWNER]) {
      expect(await db.refused(who, `update public.drafts set doc = jsonb_set(doc, '{project,guidance}', '{"ar":true}') where campus_id = 'college-a' returning campus_id`)).toMatch(/permission|denied|policy/i);
    }
  });

  it('every change is in the change history, with who and what', async () => {
    const log = await db.as<{ email: string; kind: string; details: { before: unknown; after: unknown } }>(VIEWER, `select * from public.list_activity('college-a') where kind = 'guidance' order by id`);
    expect(log.map((l) => l.email)).toEqual(['publisher@a.edu', 'owner@a.edu']);
    expect(log[0].details).toEqual({ before: null, after: CAMERA_ON });
    expect(activityText(log[0])).toBe('turned the Camera guide on for the whole campus');
    expect(activityText(log[1])).toBe('turned the Camera guide off on B1-F2');
  });
});
