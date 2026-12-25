// viewerInterface.test.ts — the database rule for the Interface settings (step 17): only owners and
// publishers may change doc.project.viewerInterface in a campus's draft, whoever saves it; every change is in
// the change history. Runs the real migrations in a real Postgres (testDb.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { openTestDb, type TestDb } from './testDb';
import { activityText } from '../team/activity';

const id = (n: number) => `00000000-0000-0000-0000-00000000030${n}`;
const OWNER = id(1), PUBLISHER = id(2), EDITOR = id(3), OUTSIDER = id(4);
const USERS = { [OWNER]: 'owner@a.edu', [PUBLISHER]: 'publisher@a.edu', [EDITOR]: 'editor@a.edu', [OUTSIDER]: 'owner@b.edu' };
const project = (label: string, viewerInterface?: object) =>
  JSON.stringify({
    version: 1,
    campusName: 'A',
    floor: { campusId: 'x', buildingId: 'B1', id: 'B1-F1', rooms: [{ id: 'B1-F1-R001', label }], qrRecords: [] },
    floorLabel: 'Floor 1',
    elevationM: 0,
    calibration: null,
    counters: {},
    plan: { opacity: 0.5, visible: true },
    project: { buildings: [], floors: [], connections: [], ...(viewerInterface ? { viewerInterface } : {}) },
  });
const COMPACT = { layouts: ['classic', 'minimal'], defaultLayout: 'classic', density: 'compact', show: { quickChips: false } };

let db: TestDb;
let version = 0;
const SAVE = `select public.save_draft('college-a', $1::jsonb, $2) as v`;
const save = async (who: string, doc: string) => (version = (await db.as<{ v: number }>(who, SAVE, [doc, version]))[0].v);

beforeAll(async () => {
  db = await openTestDb(USERS);
  await db.as(OWNER, `select public.create_campus('college-a', 'College A')`);
  await db.as(OUTSIDER, `select public.create_campus('college-b', 'College B')`);
  for (const [uid, role] of [[PUBLISHER, 'publisher'], [EDITOR, 'editor']]) {
    await db.as(OWNER, `select public.invite_member('college-a', $1, $2)`, [USERS[uid], role]);
    await db.as(uid, `select public.answer_invite('college-a', true)`);
  }
  await save(EDITOR, project('101'));
}, 60_000);

describe('what viewers see: only owners and publishers change it', () => {
  it('refuses an editor and an outsider, allows a publisher, and logs it', async () => {
    expect(await db.refused(EDITOR, SAVE, [project('101', COMPACT), version])).toContain('viewer_interface_locked');
    expect(await db.refused(OUTSIDER, SAVE, [project('101', COMPACT), version])).toContain('can');
    await save(PUBLISHER, project('101', COMPACT));
    const log = await db.as<{ email: string; kind: string; details: { before: unknown; after: unknown } }>(EDITOR, `select * from public.list_activity('college-a') where kind = 'viewer_interface'`);
    expect(log.map((l) => [l.email, activityText(l)])).toEqual([['publisher@a.edu', 'allowed the Minimal layout, set density to Compact, hid quick chips']]);
  });
  it('an editor keeps saving with the settings as they are, but can’t remove them', async () => {
    await save(EDITOR, project('102', COMPACT));
    expect(await db.refused(EDITOR, SAVE, [project('103'), version])).toContain('viewer_interface_locked');
  });
  it('an owner may take them away again', async () => {
    await save(OWNER, project('102'));
    const log = await db.as<{ kind: string; details: { before: unknown; after: unknown } }>(OWNER, `select * from public.list_activity('college-a') where kind = 'viewer_interface' order by id desc limit 1`);
    expect(activityText(log[0])).toBe('went back to the standard interface for visitors');
  });
});
