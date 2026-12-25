// themes.test.ts — the built-in themes (complete, readable, colour-blind safe where promised), their
// thumbnails, and the viewer display options on the phone (allowed list, none compulsory, default, the
// light/dark pair, section / picker / options shown or hidden, a saved choice that is gone,
// prefers-contrast / prefers-color-scheme, brand).
import { describe, expect, it } from 'vitest';
import { defaultTheme, resolveTheme, themeOverride, ThemeSchema, type Theme } from '../theme';
import { contrastRatio, colorDistance } from '../colors';
import { CampusManifestSchema, ViewerThemesSchema, type ViewerThemes } from '../schema';
import { HIGH_CONTRAST_DARK, HIGH_CONTRAST_LIGHT, presetById, themePresets } from './presets';
import { checkReadability, lowestTextContrast, MIN_ROUTE_DISTANCE, routeSeparationFromRooms, TEXT_CONTRAST } from './readability';
import { COLOUR_BLINDNESS, seenWith } from './colourBlind';
import { themeThumbnailSvg, themeThumbnailUrl } from './thumbnail';
import {
  allowedDisplayChoices,
  AUTO_THEME,
  CAMPUS_THEME,
  displayDroppedNote,
  displayRules,
  highContrastFor,
  isDarkTheme,
  offeredThemeIds,
  offeredThemes,
  pickViewerTheme,
  themeCatalogue,
  viewerLook,
  viewerThemesChangeText,
  withCampusBrand,
  withCampusKinds,
} from './viewerThemes';
import sampleCampus from '../../samples/sample-campus.json';

/** Every leaf path of a value ("route.color", "rooms.types.lab.fill", ...). */
function leaves(v: unknown, prefix = ''): string[] {
  if (v && typeof v === 'object' && !Array.isArray(v)) return Object.entries(v).flatMap(([k, x]) => leaves(x, prefix ? `${prefix}.${k}` : k));
  return [prefix];
}
const at = (obj: unknown, path: string) => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

const settings = (o: Partial<ViewerThemes> = {}): ViewerThemes => ViewerThemesSchema.parse(o);
const campus: Theme = resolveTheme({ name: 'City College', ui: { primary: '#b91c1c' }, rooms: { types: { gym: { fill: '#c6ecc0', outline: '#79c46c', heightM: 3, icon: '🏀', name: 'Gym' } } } });

describe('built-in themes', () => {
  it('has the campus look plus at least 14 complete looks, each named, described and marked light or dark', () => {
    expect(themePresets.length).toBeGreaterThanOrEqual(14);
    expect(new Set(themePresets.map((p) => p.id)).size).toBe(themePresets.length);
    expect(themePresets.map((p) => p.id)).toEqual(
      expect.arrayContaining(['light', 'dark', 'high-contrast', 'high-contrast-dark', 'pastel', 'game', 'minimal', 'blueprint', 'night', 'sepia', 'ocean', 'forest', 'sunset', 'mono', 'colour-blind']),
    );
    for (const p of themePresets) {
      expect(p.name.length).toBeGreaterThan(2);
      expect(p.description.length).toBeGreaterThan(20);
      expect(p.theme.name).toBe(p.name);
      expect(isDarkTheme(p.theme)).toBe(p.dark);
    }
    expect(defaultTheme.name).toBe('Campus default');
  });

  it.each(themePresets.map((p) => [p.name, p.theme] as const))('%s validates and sets every theme field', (_n, theme) => {
    expect(ThemeSchema.safeParse(theme).success).toBe(true);
    for (const path of leaves(defaultTheme)) expect(at(theme, path), path).not.toBeUndefined();
  });

  it('no built-in look borrows the campus default colours: each picks its own floor, rooms, route and panels', () => {
    const own = ['map.floor', 'map.background', 'rooms.types.classroom.fill', 'route.color', 'ui.sheet', 'labels.color', 'outdoor.ground'];
    for (const p of themePresets) expect(own.filter((path) => at(p.theme, path) !== at(defaultTheme, path)).length, p.id).toBeGreaterThanOrEqual(4);
  });

  it.each(themePresets.map((p) => [p.name, p.theme] as const))('%s passes every readability check (text AA, route visible against rooms)', (_n, theme) => {
    expect(checkReadability(theme).map((i) => i.message)).toEqual([]);
    expect(lowestTextContrast(theme).value).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    expect(routeSeparationFromRooms(theme)).toBeGreaterThanOrEqual(MIN_ROUTE_DISTANCE);
  });

  it('the high-contrast looks reach WCAG AAA (7:1) for every text', () => {
    for (const id of [HIGH_CONTRAST_LIGHT, HIGH_CONTRAST_DARK]) {
      const t = presetById(id)!.theme;
      const low = lowestTextContrast(t);
      expect(low.value, `${id}: ${low.what}`).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(t.route.color, t.route.casingColor)).toBeGreaterThanOrEqual(7);
    }
    expect(presetById(HIGH_CONTRAST_LIGHT)!.dark).toBe(false);
    expect(presetById(HIGH_CONTRAST_DARK)!.dark).toBe(true);
  });

  it('the colour-blind safe look keeps the route, pins and marker apart for protanopia, deuteranopia and tritanopia', () => {
    const t = presetById('colour-blind')!.theme;
    for (const kind of COLOUR_BLINDNESS) {
      const see = (c: string) => seenWith(kind, c);
      expect(routeSeparationFromRooms(t, see), kind).toBeGreaterThanOrEqual(MIN_ROUTE_DISTANCE);
      expect(colorDistance(see(t.route.color), see(t.route.destinationColor)), kind).toBeGreaterThanOrEqual(MIN_ROUTE_DISTANCE);
      expect(colorDistance(see(t.marker.color), see(t.route.color)), kind).toBeGreaterThanOrEqual(MIN_ROUTE_DISTANCE);
      expect(colorDistance(see(t.extras.closureColor), see(t.route.color)), kind).toBeGreaterThanOrEqual(MIN_ROUTE_DISTANCE);
    }
    // Where colour alone would say what a room is, an icon says it too; the route has a dash pattern.
    for (const [type, s] of Object.entries(t.rooms.types)) expect(s.icon, type).not.toBe('');
    expect(t.labels.showIcons).toBe(true);
    expect(t.route.flowSpeed).toBeGreaterThan(0);
  });

  it('every look survives the round trip through campus.json (only what differs is stored)', () => {
    for (const p of themePresets) expect(resolveTheme(themeOverride(p.theme))).toEqual(p.theme);
  });
});

describe('thumbnails', () => {
  it('draws each look from its own colours, small, as a data URL', () => {
    for (const p of themePresets) {
      const svg = themeThumbnailSvg(p.theme);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain(p.theme.map.floor);
      expect(svg).toContain(p.theme.route.color);
      expect(svg).toContain(p.theme.ui.primary);
      expect(svg.length).toBeLessThan(5000);
      expect(themeThumbnailUrl(p.theme)).toMatch(/^data:image\/svg\+xml/);
    }
    expect(themeThumbnailUrl(defaultTheme)).toBe(themeThumbnailUrl(defaultTheme)); // cached
    expect(themeThumbnailSvg({ ...defaultTheme, labels: { ...defaultTheme.labels, haloColor: '"><script>' } })).not.toContain('<script>');
  });
});

describe('looks offered on the phone', () => {
  it('a map without settings offers nothing to pick and shows the campus look (as before)', () => {
    expect(offeredThemeIds(undefined)).toEqual([]);
    expect(pickViewerTheme({ settings: undefined, saved: 'dark', phoneDark: true, phoneMoreContrast: true })).toEqual({ id: CAMPUS_THEME, auto: false, reason: 'old-map', dropped: null });
    expect(viewerLook('dark', campus, undefined)).toBe(campus);
  });

  it('offers exactly the allowed looks, in catalogue order: none is compulsory', () => {
    const s = settings({ allowed: ['ocean', 'campus', 'sepia', 'forest', 'sunset'], default: 'ocean' });
    expect(offeredThemeIds(s)).toEqual(['campus', 'sepia', 'ocean', 'forest', 'sunset']);
    expect(offeredThemeIds(settings())).toEqual(['campus']);
    expect(offeredThemes(s, campus).map((c) => c.name)).toContain('Campus default');
    expect(offeredThemeIds(settings({ allowed: ['ocean'], default: 'ocean' }))).toEqual(['ocean']); // even the campus look can go
  });

  it('the default, the light/dark pair and custom looks are offered; unknown ids are left out', () => {
    const custom = { id: 'custom-night-shift', name: 'Night shift', description: '', dark: true, theme: themeOverride(presetById('night')!.theme) };
    const s = settings({ allowed: ['nope', 'custom-gone'], default: 'pastel', followPhone: { light: 'light', dark: 'custom-night-shift' }, custom: [custom] });
    expect(offeredThemeIds(s)).toEqual(['light', 'pastel', 'custom-night-shift']);
    expect(themeCatalogue(campus, [custom]).at(-1)!.custom).toBe(true);
  });

  it('a saved choice wins while it is offered', () => {
    const s = settings({ allowed: ['ocean'] });
    expect(pickViewerTheme({ settings: s, saved: 'ocean', phoneDark: true, phoneMoreContrast: true })).toMatchObject({ id: 'ocean', reason: 'saved', dropped: null });
    expect(pickViewerTheme({ settings: s, saved: 'dark', phoneDark: false, phoneMoreContrast: false })).toMatchObject({ id: 'campus', dropped: 'dark' }); // not offered
  });

  it('a saved choice no longer offered falls back to the default and says so once', () => {
    const s = settings({ allowed: ['ocean', 'forest'], default: 'forest' });
    expect(pickViewerTheme({ settings: s, saved: 'sunset', phoneDark: false, phoneMoreContrast: false })).toEqual({ id: 'forest', auto: false, reason: 'default', dropped: 'sunset' });
    expect(pickViewerTheme({ settings: s, saved: AUTO_THEME, phoneDark: false, phoneMoreContrast: false })).toMatchObject({ id: 'forest', dropped: AUTO_THEME }); // the pair was turned off
    expect(pickViewerTheme({ settings: s, saved: null, phoneDark: false, phoneMoreContrast: false }).dropped).toBeNull();
  });

  it('nothing chosen: prefers-contrast gives a high-contrast look matching the phone, else the default', () => {
    const s = settings({ allowed: ['ocean'], default: 'ocean' });
    expect(pickViewerTheme({ settings: s, saved: null, phoneDark: true, phoneMoreContrast: true })).toMatchObject({ id: HIGH_CONTRAST_DARK, reason: 'phone-contrast' });
    expect(pickViewerTheme({ settings: s, saved: null, phoneDark: false, phoneMoreContrast: true }).id).toBe(HIGH_CONTRAST_LIGHT);
    expect(pickViewerTheme({ settings: s, saved: null, phoneDark: true, phoneMoreContrast: false })).toMatchObject({ id: 'ocean', reason: 'default' }); // without the pair the campus default stays
  });

  it('with the light/dark pair: nothing chosen or "Automatic" follows prefers-color-scheme', () => {
    const s = settings({ allowed: ['light'], followPhone: { light: 'light', dark: 'night' } });
    expect(pickViewerTheme({ settings: s, saved: null, phoneDark: true, phoneMoreContrast: false })).toMatchObject({ id: 'night', auto: true, reason: 'phone-scheme' });
    expect(pickViewerTheme({ settings: s, saved: null, phoneDark: false, phoneMoreContrast: false })).toMatchObject({ id: 'light', auto: true });
    expect(pickViewerTheme({ settings: s, saved: null, phoneDark: null, phoneMoreContrast: false })).toMatchObject({ id: 'campus', reason: 'default' }); // the phone doesn't say
    expect(pickViewerTheme({ settings: s, saved: AUTO_THEME, phoneDark: true, phoneMoreContrast: true })).toMatchObject({ id: 'night', auto: true, reason: 'saved' });
    expect(pickViewerTheme({ settings: s, saved: 'sepia', phoneDark: true, phoneMoreContrast: false })).toMatchObject({ id: 'night', dropped: 'sepia' });
  });

  it('the section, the picker and each option show only when the editor lets them', () => {
    expect(displayRules(undefined)).toEqual({ section: true, themePicker: false, options: { largeText: true, reduceMotion: true, highContrast: true } }); // an older map: as before
    const five = settings({ allowed: ['campus', 'ocean', 'forest', 'sunset', 'sepia'] });
    expect(displayRules(five)).toMatchObject({ section: true, themePicker: true });
    expect(displayRules(settings({ ...five, themeChoice: false }))).toMatchObject({ section: true, themePicker: false, options: { largeText: true } });
    expect(displayRules(settings({ allowed: ['ocean'], default: 'ocean' })).themePicker).toBe(false); // one look: nothing to pick
    expect(displayRules(settings({ ...five, options: { largeText: false, reduceMotion: true, highContrast: false } })).options).toEqual({ largeText: false, reduceMotion: true, highContrast: false });
    expect(displayRules(settings({ ...five, showSettings: false }))).toEqual({ section: false, themePicker: false, options: { largeText: false, reduceMotion: false, highContrast: false } });
  });

  it('theme choice off or the section hidden: the default (or the pair by the phone) shows and a saved look is dropped', () => {
    const off = settings({ allowed: ['campus', 'ocean', 'night'], default: 'ocean', themeChoice: false });
    expect(pickViewerTheme({ settings: off, saved: 'night', phoneDark: true, phoneMoreContrast: false })).toEqual({ id: 'ocean', auto: false, reason: 'default', dropped: 'night' });
    const hidden = settings({ allowed: ['light', 'night'], default: 'light', followPhone: { light: 'light', dark: 'night' }, showSettings: false });
    expect(pickViewerTheme({ settings: hidden, saved: null, phoneDark: true, phoneMoreContrast: false })).toMatchObject({ id: 'night', reason: 'phone-scheme' });
    expect(pickViewerTheme({ settings: hidden, saved: AUTO_THEME, phoneDark: false, phoneMoreContrast: false })).toMatchObject({ id: 'light', dropped: AUTO_THEME });
    expect(pickViewerTheme({ settings: hidden, saved: null, phoneDark: false, phoneMoreContrast: true }).id).toBe(HIGH_CONTRAST_LIGHT); // the phone's own setting still counts
  });

  it('a saved display choice whose option is hidden goes back to normal; the note names what went', () => {
    const rules = displayRules(settings({ options: { largeText: false, reduceMotion: true, highContrast: false } }));
    expect(allowedDisplayChoices({ contrast: true, text: 'largest', motion: 'reduce' }, rules)).toEqual({ choices: { contrast: false, text: 'normal', motion: 'reduce' }, dropped: ['contrast', 'text'] });
    expect(allowedDisplayChoices({ contrast: false, text: 'normal', motion: 'system' }, displayRules(settings({ showSettings: false }))).dropped).toEqual([]);
    expect(displayDroppedNote('night', ['text'])).toBe('This map no longer offers “Night (OLED black)” and larger text, so you’re back to the campus’s default.');
    expect(displayDroppedNote(null, ['contrast', 'text', 'motion'])).toBe('This map no longer offers high contrast, larger text and reduced motion, so you’re back to the campus’s default.');
    expect(displayDroppedNote(null, [])).toBeNull();
  });

  it('a built-in look keeps the campus’s own room kinds, coloured like that look', () => {
    const s = settings({ allowed: ['night'] });
    const night = viewerLook('night', campus, s);
    expect(night.rooms.types.gym.icon).toBe('🏀');
    expect(night.rooms.types.gym.fill).toBe(presetById('night')!.theme.rooms.types.library.fill); // gym was green like libraries
    expect(withCampusKinds(campus, campus)).toBe(campus);
    expect(viewerLook('night', campus, s)).toBe(night); // cached: the map restyles only on a real change
  });

  it('keep campus brand: the accent colour and typeface carry over, readable on dark panels; never on high contrast', () => {
    const s = settings({ allowed: ['night', 'ocean'], keepBrand: true });
    for (const id of ['night', 'ocean', 'dark']) {
      const look = viewerLook(id, campus, s);
      expect(look.ui.fontFamily).toBe(campus.ui.fontFamily);
      expect(colorDistance(look.ui.primary, campus.ui.primary)).toBeLessThan(40);
      expect(contrastRatio(look.ui.primaryText, look.ui.primary)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(contrastRatio(look.ui.primary, look.ui.primarySoft)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    }
    expect(viewerLook(HIGH_CONTRAST_DARK, campus, s).ui.primary).toBe(presetById(HIGH_CONTRAST_DARK)!.theme.ui.primary);
    expect(withCampusBrand(campus, campus)).toBe(campus);
  });

  it('the High contrast switch picks the light or dark high-contrast look to match', () => {
    expect(highContrastFor(presetById('night')!.theme, campus).name).toBe('High contrast (dark)');
    expect(highContrastFor(campus, campus).name).toBe('High contrast (light)');
    expect(highContrastFor(campus, campus).rooms.types.gym.icon).toBe('🏀');
  });

  it('describes changes for the change history', () => {
    const base = { allowed: ['campus'], default: 'campus', keepBrand: false };
    expect(viewerThemesChangeText(base, { ...base, showSettings: false })).toBe('hid Display & accessibility from visitors');
    expect(viewerThemesChangeText({ ...base, themeChoice: false }, { ...base, options: { largeText: false, reduceMotion: true, highContrast: true } })).toBe('let visitors choose a theme, hid larger text');
    expect(viewerThemesChangeText(null, { allowed: ['campus', 'ocean'], default: 'ocean', keepBrand: false })).toBe('offered Campus default, Ocean to visitors, made Ocean the default look');
    expect(viewerThemesChangeText({ allowed: ['ocean'], default: 'campus', keepBrand: false }, { allowed: [], default: 'campus', keepBrand: true, followPhone: { light: 'light', dark: 'night' } })).toBe(
      'stopped offering Ocean, set phones to follow their light/dark setting (Light / Night (OLED black)), kept the campus brand on every look',
    );
  });

  it('the sample campus offers every look (a demo of them all) and validates', () => {
    const m = CampusManifestSchema.parse(sampleCampus);
    expect(m.viewerThemes).toBeDefined();
    expect(offeredThemeIds(m.viewerThemes)).toHaveLength(themePresets.length + 1);
    expect(displayRules(m.viewerThemes)).toMatchObject({ section: true, themePicker: true });
  });
});
