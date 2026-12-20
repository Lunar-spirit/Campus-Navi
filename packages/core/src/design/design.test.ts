import { describe, it, expect } from 'vitest';
import { defaultTheme, resolveTheme, roomMapLabel, roomStyle, themeOverride, ThemeSchema, type Theme } from '../theme';
import { colorDistance, contrastRatio, ensureContrast, toHex, withAlpha } from '../colors';
import { CampusManifestSchema, FloorSchema, RoomSchema } from '../schema';
import { themePresets } from './presets';
import { checkReadability, fixAllReadability, MIN_ROUTE_DISTANCE, TEXT_CONTRAST } from './readability';
import { getThemeValue, setThemeValue, themeFieldPaths, themeGroups } from './fields';
import { pickDemoRoute } from './demo';
import { createStudioDoc, exportMap, historyInit, historyPush, historyUndo, importMap, lintFloor } from '../editor';
import sampleFloorJson from '../../samples/sample-floor.json';

const OWN_EDITORS = ['rooms.types', 'decor.presets'];

/** Every leaf path in a theme (room kinds and decoration presets count as one each: they have their own editors). */
function leafPaths(v: unknown, prefix = ''): string[] {
  if (OWN_EDITORS.includes(prefix)) return [prefix];
  if (v && typeof v === 'object' && !Array.isArray(v)) return Object.entries(v).flatMap(([k, x]) => leafPaths(x, prefix ? `${prefix}.${k}` : k));
  return [prefix];
}

describe('colour helpers', () => {
  it('measures contrast like WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767676', '#ffffff')).toBeGreaterThan(4.5);
  });

  it('nudges a colour until it is readable, keeping the hue', () => {
    const fixed = ensureContrast('#9ca3ff', '#ffffff', 4.5);
    expect(contrastRatio(fixed, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(colorDistance(fixed, '#9ca3ff')).toBeLessThan(60);
  });

  it('converts to hex and back with alpha', () => {
    expect(toHex('rgba(255, 0, 0, 0.5)')).toBe('#ff0000');
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(withAlpha('rgba(255, 0, 0, 0.5)', 1)).toBe('#ff0000');
  });
});

describe('room types', () => {
  it('a campus can add its own room type with an icon', () => {
    const theme = resolveTheme({ rooms: { types: { gym: { fill: '#ff0000', outline: '#000000', heightM: 3, icon: '🏀', name: 'Gym' } } } });
    expect(roomStyle(theme, 'gym').icon).toBe('🏀');
    expect(roomMapLabel(theme, { label: 'G1', type: 'gym' })).toBe('🏀 G1');
    expect(RoomSchema.shape.type.safeParse('gym').success).toBe(true);
    expect(RoomSchema.shape.type.safeParse('Gym Hall').success).toBe(false);
  });

  it('unknown types look like "other" and labels can hide icons', () => {
    expect(roomStyle(defaultTheme, 'pool')).toEqual(defaultTheme.rooms.types.other);
    expect(roomMapLabel({ ...defaultTheme, labels: { ...defaultTheme.labels, showIcons: false } }, { label: '7', type: 'restroom' })).toBe('7');
    expect(roomMapLabel(defaultTheme, { label: '7', type: 'restroom' })).toBe('🚻 7');
  });

  it('the linter warns about a room kind the theme does not define', () => {
    const floor = FloorSchema.parse(sampleFloorJson);
    const odd = { ...floor, rooms: floor.rooms.map((r, i) => (i === 0 ? { ...r, type: 'pool' } : r)) };
    expect(lintFloor(odd).some((i) => i.id.startsWith('type-') && i.severity === 'warning')).toBe(true);
    const withPool = resolveTheme({ rooms: { types: { pool: { fill: '#0ff', outline: '#088', heightM: 1 } } } });
    expect(lintFloor(odd, withPool).some((i) => i.id === `type-${odd.rooms[0].id}`)).toBe(false);
  });
});

describe('theme override (what campus.json stores)', () => {
  it('only keeps what differs and resolves back to the same theme', () => {
    const t: Theme = { ...defaultTheme, route: { ...defaultTheme.route, color: '#123456' } };
    expect(themeOverride(t)).toEqual({ route: { color: '#123456' } });
    expect(themeOverride(defaultTheme)).toEqual({});
    for (const preset of themePresets) expect(resolveTheme(themeOverride(preset.theme))).toEqual(preset.theme);
  });
});

describe('presets', () => {
  it('has the built-in looks', () => {
    expect(themePresets.map((p) => p.name)).toEqual(['Light', 'Dark', 'High contrast (light)', 'High contrast (dark)', 'Pastel', 'Game', 'Minimal', 'Blueprint', 'Night (OLED black)', 'Sepia paper', 'Ocean', 'Forest', 'Sunset', 'Monochrome', 'Colour-blind safe']);
  });

  it.each(themePresets.map((p) => [p.name, p.theme] as const))('%s is valid and passes every readability check', (_name, theme) => {
    expect(ThemeSchema.safeParse(theme).success).toBe(true);
    expect(checkReadability(theme).map((i) => i.message)).toEqual([]);
  });

  it('the default look passes too', () => {
    expect(checkReadability(defaultTheme).map((i) => i.message)).toEqual([]);
  });
});

describe('readability checks', () => {
  const broken = (patch: (t: Theme) => Theme) => patch(structuredClone(defaultTheme));

  it.each([
    ['grey text on white', (t: Theme) => ({ ...t, ui: { ...t.ui, textMuted: '#cccccc' } }), 'ui-muted'],
    ['white text on a pale button', (t: Theme) => ({ ...t, ui: { ...t.ui, primary: '#c7d2fe' } }), 'ui-primary-text'],
    ['tiny labels', (t: Theme) => ({ ...t, labels: { ...t.labels, fontSizePx: 8 } }), 'labels-size'],
    ['small directions', (t: Theme) => ({ ...t, ui: { ...t.ui, instructionSizePx: 12 } }), 'instruction-size'],
    ['labels without halo', (t: Theme) => ({ ...t, labels: { ...t.labels, color: '#9aa7c0', haloWidthPx: 0 } }), 'labels-contrast'],
    ['route same as classrooms', (t: Theme) => ({ ...t, route: { ...t.route, color: t.rooms.types.classroom.fill } }), 'route-colour'],
    ['destination same as route', (t: Theme) => ({ ...t, route: { ...t.route, destinationColor: t.route.color } }), 'destination-colour'],
    ['marker lost on the floor', (t: Theme) => ({ ...t, marker: { ...t.marker, color: t.map.floor, ringColor: t.map.floor } }), 'marker-contrast'],
    ['rooms fading away', (t: Theme) => ({ ...t, fading: { ...t.fading, opacity: 0.02 } }), 'fade-too-strong'],
  ])('%s is caught and "Fix for me" fixes it', (_name, patch, id) => {
    const theme = broken(patch);
    const issue = checkReadability(theme).find((i) => i.id === id);
    expect(issue, id).toBeDefined();
    expect(issue!.message.length).toBeGreaterThan(20);
    const fixed = issue!.fix(theme);
    expect(ThemeSchema.safeParse(fixed).success).toBe(true);
    expect(checkReadability(fixed).some((i) => i.id === id)).toBe(false);
  });

  it('"Fix all" clears a badly broken theme', () => {
    const awful = resolveTheme({
      map: { floor: '#ffffff' },
      labels: { color: '#eeeeee', haloWidthPx: 0, fontSizePx: 7 },
      route: { color: '#fafafa', casingColor: '#ffffff', destinationColor: '#fafafa' },
      marker: { color: '#ffffff', ringColor: '#ffffff' },
      ui: { text: '#dddddd', textMuted: '#eeeeee', primary: '#eeeeff', instructionSizePx: 10 },
      fading: { opacity: 0 },
    });
    expect(checkReadability(awful).length).toBeGreaterThan(6);
    const fixed = fixAllReadability(awful);
    expect(checkReadability(fixed).map((i) => i.message)).toEqual([]);
    expect(contrastRatio(fixed.ui.text, fixed.ui.sheet)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    expect(colorDistance(fixed.route.color, fixed.map.floor)).toBeGreaterThanOrEqual(MIN_ROUTE_DISTANCE);
  });
});

describe('design controls', () => {
  it('every theme value has exactly one control', () => {
    const paths = themeFieldPaths();
    expect(new Set(paths).size).toBe(paths.length);
    const expected = leafPaths(defaultTheme).filter((p) => !OWN_EDITORS.includes(p));
    expect([...paths].sort()).toEqual([...expected].sort());
    expect(themeGroups.some((g) => g.roomTypes)).toBe(true);
    expect(themeGroups.some((g) => g.decorPresets)).toBe(true);
  });

  it('every control points at a real value', () => {
    for (const path of themeFieldPaths()) expect(getThemeValue(defaultTheme, path), path).toBeDefined();
  });

  it('setting a value copies only along the path', () => {
    const t = setThemeValue(defaultTheme, 'map.light.color', '#ff0000');
    expect(t.map.light.color).toBe('#ff0000');
    expect(defaultTheme.map.light.color).toBe('#ffffff');
    expect(t.route).toBe(defaultTheme.route);
  });
});

describe('demo route', () => {
  it('picks two connected rooms with a long route', () => {
    const floor = FloorSchema.parse(sampleFloorJson);
    const demo = pickDemoRoute(floor);
    expect(demo).not.toBeNull();
    expect(demo!.from).not.toBe(demo!.to);
    expect(floor.rooms.some((r) => r.id === demo!.from)).toBe(true);
  });

  it('returns null for a floor without rooms', () => {
    expect(pickDemoRoute(FloorSchema.parse({ campusId: 'c', buildingId: 'B1', id: 'B1-F1' }))).toBeNull();
  });
});

describe('Studio document theme', () => {
  it('quick repeats of the same edit become one undo step', () => {
    let h = historyInit(1);
    h = historyPush(h, 2, { key: 'theme:route.color', now: 0 });
    h = historyPush(h, 3, { key: 'theme:route.color', now: 300 });
    h = historyPush(h, 4, { key: 'theme:route.color', now: 600 });
    expect(h.past).toEqual([1]);
    h = historyPush(h, 5, { key: 'theme:route.widthPx', now: 700 });
    expect(h.past).toEqual([1, 4]);
    h = historyPush(h, 6, { key: 'theme:route.widthPx', now: 5000 }); // too late: a new step
    expect(h.past).toEqual([1, 4, 5]);
    expect(historyUndo(h).present).toBe(5);
  });

  it('exports the theme into campus.json and reads it back', () => {
    const floor = FloorSchema.parse(sampleFloorJson);
    const game = themePresets.find((p) => p.id === 'game')!.theme;
    const doc = { ...createStudioDoc({ campusId: floor.campusId, buildingId: floor.buildingId, floorId: floor.id }), floor, theme: game };
    const out = exportMap(doc);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const campus = CampusManifestSchema.parse(JSON.parse(JSON.stringify(out.files.campus)));
    expect(resolveTheme(campus.theme)).toEqual(game);
    const back = importMap(out.files.floor, out.files.campus);
    expect(back.ok && back.doc.theme).toEqual(game);
  });

  it('a default look adds no theme to campus.json', () => {
    const floor = FloorSchema.parse(sampleFloorJson);
    const doc = { ...createStudioDoc({ campusId: floor.campusId, buildingId: floor.buildingId, floorId: floor.id }), floor };
    const out = exportMap(doc);
    expect(out.ok && out.files.campus.theme).toBeUndefined();
  });
});

describe('sample campus', () => {
  it('defines the custom room kind its floor uses', async () => {
    const campus = CampusManifestSchema.parse((await import('../../samples/sample-campus.json')).default);
    const theme = resolveTheme(campus.theme);
    const floor = FloorSchema.parse(sampleFloorJson);
    expect(floor.rooms.some((r) => r.type === 'utility')).toBe(true);
    expect(roomStyle(theme, 'utility').icon).toBe('⚡');
    expect(lintFloor(floor, theme).filter((i) => i.id.startsWith('type-'))).toEqual([]);
  });
});

describe('room type choices', () => {
  it('lists built-ins then campus kinds, and makes safe ids from names', async () => {
    const { roomTypeChoices, newRoomTypeId } = await import('./fields');
    const theme = resolveTheme({ rooms: { types: { gym: { fill: '#f00', outline: '#000', heightM: 3, icon: '🏀', name: 'Gym' } } } });
    const choices = roomTypeChoices(theme);
    expect(choices[0]).toMatchObject({ id: 'classroom', name: 'Classroom', custom: false });
    expect(choices.at(-1)).toMatchObject({ id: 'gym', name: 'Gym', icon: '🏀', custom: true });
    expect(newRoomTypeId(theme, 'Prayer Room!')).toBe('prayer-room');
    expect(newRoomTypeId(theme, 'Gym')).toBe('gym-2');
    expect(newRoomTypeId(theme, '123')).toBe('kind');
  });
});

describe('theme files', () => {
  it('reads a whole theme, a partial one, a campus.json and a Studio project', async () => {
    const { readThemeFile } = await import('./themeFile');
    const game = themePresets.find((p) => p.id === 'game')!.theme;
    expect(readThemeFile(game)).toEqual({ ok: true, theme: game });
    const partial = readThemeFile({ route: { color: '#123456' } });
    expect(partial.ok && partial.theme.route.color).toBe('#123456');
    const campus = readThemeFile({ schemaVersion: 1, theme: themeOverride(game) });
    expect(campus.ok && campus.theme).toEqual(game);
    const project = readThemeFile({ ...createStudioDoc(), theme: game });
    expect(project.ok && project.theme).toEqual(game);
  });

  it('explains what is wrong with a bad file', async () => {
    const { readThemeFile } = await import('./themeFile');
    expect(readThemeFile([1, 2])).toMatchObject({ ok: false });
    expect(readThemeFile({ schemaVersion: 1 })).toEqual({ ok: false, error: 'This file has no theme in it.' });
    const bad = readThemeFile({ fading: { opacity: 7 } });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toMatch(/fading\.opacity/);
  });
});

describe('export guard', () => {
  it('refuses a floor with no rooms', () => {
    const out = exportMap(createStudioDoc());
    expect(out.ok).toBe(false);
    expect(!out.ok && out.errors[0]).toMatch(/no rooms/);
  });
});
