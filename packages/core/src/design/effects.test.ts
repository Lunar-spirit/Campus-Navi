import { describe, expect, it } from 'vitest';
import { EFFECT_IDS, ViewerInterfaceSchema } from '../schema';
import { createStudioDoc, docViewerInterface, exportViewerInterface, projectOf, setDefaultLayout, setEffect, setEffects, setLayoutOffered } from '../editor';
import { contrastRatio, mixColors, parseColor } from '../colors';
import { EFFECTS, FULL_EFFECTS, glassSheet, greeting, kioskIdle, logoLines, MINIMAL_EFFECTS, campusInitials, pickInterface, offeredLayouts, sameEffects, splashLines, themePresets, viewerInterfaceChangeText } from './index';

describe('effects', () => {
  it('every effect has a name, and an older map gets the minimal ones', () => {
    expect(EFFECTS.map((e) => e.id).sort()).toEqual([...EFFECT_IDS].sort());
    expect(ViewerInterfaceSchema.parse({}).effects).toEqual(MINIMAL_EFFECTS);
  });
  it('full = everything but sounds; minimal = only the essentials', () => {
    expect(EFFECT_IDS.filter((id) => !FULL_EFFECTS[id])).toEqual(['sounds']);
    expect(EFFECT_IDS.filter((id) => MINIMAL_EFFECTS[id])).toEqual(['skeleton']);
  });
  it('the brief: three layouts, some effects on, splash and sounds off, then minimal in one go', () => {
    let d = createStudioDoc();
    for (const id of ['dashboard', 'immersive'] as const) d = setLayoutOffered(d, id, true);
    for (const id of ['floorStack', 'morph', 'arrival'] as const) d = setEffect(d, id, true);
    const s = exportViewerInterface(projectOf(d))!;
    expect(s.layouts).toEqual(['classic', 'dashboard', 'immersive']);
    expect(s.effects).toEqual({ ...MINIMAL_EFFECTS, floorStack: true, morph: true, arrival: true });
    expect(viewerInterfaceChangeText(undefined, s)).toBe('allowed the Dashboard, Immersive layouts, turned on the effects morphing search result, floor stack, arrival');
    const calm = setEffects(d, MINIMAL_EFFECTS);
    expect(sameEffects(docViewerInterface(calm).effects, MINIMAL_EFFECTS)).toBe(true);
    expect(viewerInterfaceChangeText(s, docViewerInterface(calm))).toBe('chose minimal effects');
  });
  it('a project saved before the effects existed still opens', () => {
    const d = setLayoutOffered(createStudioDoc(), 'minimal', true);
    const old = structuredClone(d) as typeof d;
    delete (old.project!.viewerInterface as { effects?: unknown }).effects;
    expect(docViewerInterface(old).effects).toEqual(MINIMAL_EFFECTS);
    expect(exportViewerInterface(projectOf(old))!.effects).toEqual(MINIMAL_EFFECTS);
  });
  it.each(themePresets.map((p) => [p.name, p.theme] as const))('glass stays readable: %s', (_n, theme) => {
    const a = parseColor(glassSheet(theme))!.a;
    expect(a).toBeGreaterThanOrEqual(theme.effects.glassOpacity - 0.001);
    const solid = contrastRatio(theme.ui.text, theme.ui.sheet);
    for (const r of Object.values(theme.rooms.types)) expect(contrastRatio(theme.ui.text, mixColors(r.fill, theme.ui.sheet, a))).toBeGreaterThanOrEqual(Math.min(4.4, solid - 0.1));
  });
  it('greets by the clock', () => {
    const at = (h: number) => greeting(new Date(2026, 5, 1, h));
    expect([at(8), at(13), at(19), at(2)]).toEqual(['Good morning', 'Good afternoon', 'Good evening', 'Good evening']);
  });
});

describe('kiosk', () => {
  const s = ViewerInterfaceSchema.parse({ layouts: ['classic', 'kiosk'] });
  it('is never a phone’s layout, and only opens from its link', () => {
    expect(offeredLayouts(s)).toEqual(['classic']);
    expect(offeredLayouts(ViewerInterfaceSchema.parse({ layouts: ['kiosk'], defaultLayout: 'kiosk' }))).toEqual(['classic']);
    expect(pickInterface(s, { layout: 'kiosk' }, true).layout).toBe('classic');
    expect(pickInterface(s, {}, true, true)).toMatchObject({ layout: 'kiosk', layoutPicker: false, densityPicker: false });
    expect(pickInterface(ViewerInterfaceSchema.parse({}), {}, true, true).layout).toBe('classic');
  });
  it('can’t be the default or the only layout', () => {
    const d = setLayoutOffered(createStudioDoc(), 'kiosk', true);
    expect(setDefaultLayout(d, 'kiosk')).toBe(d);
    expect(setLayoutOffered(d, 'classic', false)).toBe(d);
  });
  it('warns for ten seconds, then starts over; at home it just starts over', () => {
    expect(kioskIdle(30, 60, false).state).toBe('active');
    expect(kioskIdle(52, 60, false)).toEqual({ state: 'warning', leftS: 8 });
    expect(kioskIdle(52, 60, true).state).toBe('active');
    expect(kioskIdle(60, 60, false).state).toBe('reset');
  });
});

describe('splash logo', () => {
  it('initials', () => {
    expect(['City Engineering College', 'College of the Arts', 'Demo', 'ಕಾಲೇಜು'].map(campusInitials)).toEqual(['CEC', 'CA', 'DE', 'GO']);
  });
  it('every stroke starts from a map line, inside the square', () => {
    const logo = logoLines('City Engineering College');
    for (const p of logo.flat()) expect(Math.min(p.x, p.y, 1 - p.x, 1 - p.y)).toBeGreaterThan(0);
    const map = Array.from({ length: 50 }, (_, i): [{ x: number; y: number }, { x: number; y: number }] => [{ x: i / 50, y: 0.2 }, { x: i / 50, y: 0.8 }]);
    const lines = splashLines(map, logo);
    expect(lines.filter((l) => l.to)).toHaveLength(logo.length);
    expect(lines.every((l) => l.from)).toBe(true);
    expect(splashLines([], logo).every((l) => l.from === null)).toBe(true);
  });
});
