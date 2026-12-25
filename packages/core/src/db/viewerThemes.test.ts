// viewerThemes.test.ts — the database rule for the viewer display options (step 14): only owners and
// publishers may change doc.project.viewerThemes (looks, section / theme choice / option switches) in a campus's draft, whoever saves it and however; any
// editor may make and edit custom looks; every change is in the change history. Runs the real
// migrations in a real Postgres (testDb.ts).
import { beforeAll, describe, expect, it } from 'vitest';
import { openTestDb, type TestDb } from './testDb';
import { activityText } from '../team/activity';

const id = (n: number) => `00000000-0000-0000-0000-00000000020${n}`;
const OWNER = id(1), PUBLISHER = id(2), EDITOR = id(3), VIEWER = id(4), OUTSIDER = id(5);
const USERS = { [OWNER]: 'owner@a.edu', [PUBLISHER]: 'publisher@a.edu', [EDITOR]: 'editor@a.edu', [VIEWER]: 'viewer@a.edu', [OUTSIDER]: 'owner@b.edu' };

const CUSTOM = [{ id: 'custom-open-day', name: 'Open day', description: '', dark: false, theme: { route: { color: '#123456' } } }];
/** A small Studio project; settings go in project.viewerThemes, custom looks in project.customThemes. */
const project = (o: { label?: string; viewerThemes?: object; customThemes?: object[] } = {}) =>
  JSON.stringify({
    version: 1,
    campusName: 'A',
    floor: { campusId: 'x', buildingId: 'B1', id: 'B1-F1', rooms: [{ id: 'B1-F1-R001', label: o.label ?? '101' }], qrRecords: [{ shortId: 'vt01' }] },
    floorLabel: 'Floor 1',
    elevationM: 0,
    calibration: null,
    counters: {},
    plan: { opacity: 0.5, visible: true },
    project: { buildings: [], floors: [], connections: [], ...(o.viewerThemes ? { viewerThemes: o.viewerThemes } : {}), ...(o.customThemes ? { customThemes: o.customThemes } : {}) },
  });

const FIVE = { allowed: ['campus', 'ocean', 'forest', 'sunset', 'sepia'], default: 'ocean', keepBrand: false };
const WITH_PAIR = { ...FIVE, allowed: [...FIVE.allowed, 'custom-open-day'], followPhone: { light: 'custom-open-day', dark: 'night' } };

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
  await save(EDITOR, project()); // the first draft: no viewer theme settings
}, 60_000);

describe('looks for visitors: only owners and publishers change them', () => {
  it('an editor can make a custom look, but not change which looks visitors may pick', async () => {
    expect(await save(EDITOR, project({ label: '102', customThemes: CUSTOM }))).toBe(2);
    const msg = await db.refused(EDITOR, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ customThemes: CUSTOM, viewerThemes: FIVE }), version]);
    expect(msg).toContain('viewer_themes_locked');
    expect(await db.refused(VIEWER, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ viewerThemes: FIVE }), version])).toContain('can');
    expect(await db.refused(OUTSIDER, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ viewerThemes: FIVE }), version])).toContain('can');
  });

  it('a publisher allows five looks with a default; the owner adds the light/dark pair', async () => {
    await save(PUBLISHER, project({ label: '102', customThemes: CUSTOM, viewerThemes: FIVE }));
    await save(OWNER, project({ label: '102', customThemes: CUSTOM, viewerThemes: WITH_PAIR }));
    const doc = (await db.as<{ doc: { project: { viewerThemes: unknown } } }>(VIEWER, `select doc from public.drafts where campus_id = 'college-a'`))[0].doc;
    expect(doc.project.viewerThemes).toEqual(WITH_PAIR);
  });

  it('an editor keeps saving with the settings as they are, edits the custom look, and still can’t remove the settings', async () => {
    const edited = [{ ...CUSTOM[0], theme: { route: { color: '#654321' } } }];
    await save(EDITOR, project({ label: '103', customThemes: edited, viewerThemes: WITH_PAIR }));
    expect(await db.refused(EDITOR, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ label: '104', customThemes: edited }), version])).toContain('viewer_themes_locked');
  });

  it('hiding Display & accessibility or one of its options is a publisher’s call too, and is in the history', async () => {
    const HIDDEN = { ...WITH_PAIR, showSettings: false };
    const NO_CHOICE = { ...WITH_PAIR, showSettings: true, themeChoice: false, options: { largeText: false, reduceMotion: true, highContrast: true } };
    expect(await db.refused(EDITOR, `select public.save_draft('college-a', $1::jsonb, $2)`, [project({ label: '103', customThemes: CUSTOM, viewerThemes: HIDDEN }), version])).toContain('viewer_themes_locked');
    await save(PUBLISHER, project({ label: '103', customThemes: CUSTOM, viewerThemes: HIDDEN }));
    await save(OWNER, project({ label: '103', customThemes: CUSTOM, viewerThemes: NO_CHOICE }));
    const log = await db.as<{ email: string; kind: string; details: { before: unknown; after: unknown } }>(VIEWER, `select * from public.list_activity('college-a') where kind = 'viewer_themes' order by id desc limit 2`);
    expect(log.map(activityText)).toEqual(['showed Display & accessibility to visitors, stopped visitors choosing a theme, hid larger text', 'hid Display & accessibility from visitors']);
  });

  it('nobody writes the drafts table directly, so the rule can’t be skipped', async () => {
    for (const who of [EDITOR, PUBLISHER, OWNER]) {
      expect(await db.refused(who, `update public.drafts set doc = jsonb_set(doc, '{project,viewerThemes}', '{"allowed":[]}') where campus_id = 'college-a' returning campus_id`)).toMatch(/permission|denied|policy/i);
    }
  });

  it('every change is in the change history, with who and what', async () => {
    const log = await db.as<{ email: string; kind: string; details: { before: unknown; after: unknown } }>(VIEWER, `select * from public.list_activity('college-a') where kind = 'viewer_themes' order by id`);
    expect(log.map((l) => l.email)).toEqual(['publisher@a.edu', 'owner@a.edu', 'publisher@a.edu', 'owner@a.edu']);
    expect(log[0].details).toMatchObject({ before: null, after: FIVE });
    expect(activityText(log[0])).toBe('offered Campus default, Ocean, Forest, Sunset, Sepia paper to visitors, made Ocean the default look');
    expect(activityText(log[1])).toBe('offered Open day to visitors, set phones to follow their light/dark setting (Open day / Night (OLED black))');
  });
});
