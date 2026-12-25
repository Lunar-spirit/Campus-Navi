// viewerThemes.ts — the "Viewer display options" rules: whether phones show Display & accessibility, which
// looks a visitor may pick there, which other options show, and which look shows. Pure: the published
// settings, the visitor's saved choices and the phone's own settings in; a theme id, the display choices
// that stay and the finished look out.
//
// Rules
// - A map without these settings (published before they existed) shows only the campus look, with the
//   section and all its options (as before).
// - Otherwise phones offer the allowed looks (the default and the light/dark pair are allowed too); no look is
//   compulsory. The theme picker shows only while the section shows, theme choice is on and there are at
//   least two looks to pick from.
// - A saved choice that is no longer offered (or the picker is gone) falls back to the default; so does a
//   saved display choice whose option is gone. The phone says so once, only when what shows changes.
// - Nothing chosen: a phone asking for more contrast gets a high-contrast look (dark or light like the phone);
//   with "Follow phone's light/dark setting" on, the light or dark look of the pair; else the default.
//   The phone's own settings (more contrast, dark mode, reduced motion, text size) are always followed.
// - "Keep campus brand" gives every look (except the high-contrast ones) the campus accent colour and typeface.
// - A built-in or custom look keeps the campus's own room kinds and decoration presets, coloured like the
//   nearest built-in kind of that look.
import { colorDistance, contrastRatio, ensureContrast, mixColors, parseColor, relativeLuminance } from '../colors';
import { isBuiltInDecorPreset, isBuiltInRoomType, resolveTheme, type Theme } from '../theme';
import { ALL_DISPLAY_OPTIONS, type CustomTheme, type DisplayOptions, type ViewerThemeSettings, type ViewerThemes } from '../schema';
import { HIGH_CONTRAST_DARK, HIGH_CONTRAST_LIGHT, presetById, themePresets } from './presets';
import { TEXT_CONTRAST } from './readability';

export const CAMPUS_THEME = 'campus';
export const AUTO_THEME = 'auto';
/** The high-contrast looks: the Studio gently notes when none of them is offered. */
export const HIGH_CONTRAST_LOOKS = [HIGH_CONTRAST_LIGHT, HIGH_CONTRAST_DARK] as const;
export const NO_HIGH_CONTRAST_NOTE = 'Some users with low vision rely on these.';
export const isHighContrastLook = (id: string): boolean => (HIGH_CONTRAST_LOOKS as readonly string[]).includes(id);
export const isCustomThemeId = (id: string): boolean => id.startsWith('custom-');

export interface ThemeChoice {
  id: string;
  name: string;
  description: string;
  dark: boolean;
  theme: Theme;
  custom: boolean; // the campus's own
}

/** A look whose panels are dark. */
export function isDarkTheme(theme: Theme): boolean {
  const c = parseColor(theme.ui.sheet);
  return !!c && relativeLuminance(c) < 0.2;
}

const customCache = new WeakMap<CustomTheme, Theme | null>();
/** A custom theme's look (its changes over the built-in default), or null when it is broken. */
export function customThemeLook(c: CustomTheme): Theme | null {
  if (customCache.has(c)) return customCache.get(c)!;
  let look: Theme | null;
  try {
    look = resolveTheme({ ...c.theme, name: c.name });
  } catch {
    look = null;
  }
  customCache.set(c, look);
  return look;
}

/** Every look there is for this campus: its own look first, then the built-in ones, then its custom ones. */
export function themeCatalogue(campusTheme: Theme, custom: readonly CustomTheme[] = []): ThemeChoice[] {
  const campus: ThemeChoice = { id: CAMPUS_THEME, name: 'Campus default', description: 'This campus’s own look.', dark: isDarkTheme(campusTheme), theme: campusTheme, custom: false };
  const builtIn = themePresets.map((p) => ({ id: p.id, name: p.name, description: p.description, dark: p.dark, theme: p.theme, custom: false }));
  const own = custom.flatMap((c) => {
    const theme = customThemeLook(c);
    return theme ? [{ id: c.id, name: c.name, description: c.description, dark: c.dark, theme, custom: true }] : [];
  });
  return [campus, ...builtIn, ...own];
}

/** True when the id names a look that exists for these settings (campus, built-in or one of its custom looks). */
export function themeExists(id: string, custom: readonly CustomTheme[] = []): boolean {
  if (id === CAMPUS_THEME) return true;
  if (isCustomThemeId(id)) return custom.some((c) => c.id === id && customThemeLook(c) !== null);
  return !!presetById(id);
}

const ORDER = (custom: readonly CustomTheme[]) => [CAMPUS_THEME, ...themePresets.map((p) => p.id), ...custom.map((c) => c.id)];

/** The ids phones offer, in catalogue order: allowed ∪ default ∪ the light/dark pair. [] for a map without settings. */
export function offeredThemeIds(settings: ViewerThemes | undefined): string[] {
  if (!settings) return [];
  const want = new Set<string>([...settings.allowed, settings.default]);
  if (settings.followPhone) want.add(settings.followPhone.light).add(settings.followPhone.dark);
  return ORDER(settings.custom).filter((id) => want.has(id) && themeExists(id, settings.custom));
}

/** The looks phones offer, ready to show (thumbnails, names). */
export function offeredThemes(settings: ViewerThemes | undefined, campusTheme: Theme): ThemeChoice[] {
  const ids = new Set(offeredThemeIds(settings));
  return themeCatalogue(campusTheme, settings?.custom ?? []).filter((c) => ids.has(c.id));
}

export interface PickInput {
  settings: ViewerThemes | undefined;
  saved: string | null | undefined; // the visitor's choice on this phone: a theme id, "auto" or nothing
  phoneDark: boolean | null; // prefers-color-scheme: dark (null = the phone doesn't say)
  phoneMoreContrast: boolean; // prefers-contrast: more
}

export interface PickedTheme {
  id: string; // the look to show
  auto: boolean; // following the phone's light/dark setting
  reason: 'old-map' | 'saved' | 'default' | 'phone-contrast' | 'phone-scheme';
  dropped: string | null; // a saved choice that is not offered any more (forget it; a note once when the look changed)
}

/** What the Display & accessibility section shows on phones for these settings. */
export interface DisplayRules {
  section: boolean; // the Display & accessibility entry and screen
  themePicker: boolean; // the theme grid (theme choice on and at least two looks)
  options: DisplayOptions; // which of the other options show (all off while the section is hidden)
}

const NO_OPTIONS: DisplayOptions = { largeText: false, reduceMotion: false, highContrast: false };

export function displayRules(settings: ViewerThemes | undefined): DisplayRules {
  if (!settings) return { section: true, themePicker: false, options: ALL_DISPLAY_OPTIONS };
  if (!settings.showSettings) return { section: false, themePicker: false, options: NO_OPTIONS };
  return { section: true, themePicker: settings.themeChoice && offeredThemeIds(settings).length > 1, options: settings.options ?? ALL_DISPLAY_OPTIONS };
}

/** The light/dark pair phones follow, when both looks are offered. */
export function followPhonePair(settings: ViewerThemes | undefined): { light: string; dark: string } | undefined {
  if (!settings?.followPhone) return undefined;
  const offered = new Set(offeredThemeIds(settings));
  const { light, dark } = settings.followPhone;
  return offered.has(light) && offered.has(dark) ? { light, dark } : undefined;
}

/** Which look shows (see the rules at the top). */
export function pickViewerTheme({ settings, saved, phoneDark, phoneMoreContrast }: PickInput): PickedTheme {
  if (!settings) return { id: CAMPUS_THEME, auto: false, reason: 'old-map', dropped: null };
  const offered = new Set(offeredThemeIds(settings));
  const pair = followPhonePair(settings);
  const canPick = displayRules(settings).themePicker;
  let dropped: string | null = null;
  if (saved === AUTO_THEME) {
    if (pair && canPick) return { id: phoneDark ? pair.dark : pair.light, auto: true, reason: 'saved', dropped: null };
    dropped = saved;
  } else if (saved) {
    if (offered.has(saved) && canPick) return { id: saved, auto: false, reason: 'saved', dropped: null };
    dropped = saved;
  }
  if (phoneMoreContrast) return { id: phoneDark ? HIGH_CONTRAST_DARK : HIGH_CONTRAST_LIGHT, auto: false, reason: 'phone-contrast', dropped };
  if (pair && phoneDark !== null) return { id: phoneDark ? pair.dark : pair.light, auto: true, reason: 'phone-scheme', dropped };
  return { id: offered.has(settings.default) ? settings.default : CAMPUS_THEME, auto: false, reason: 'default', dropped };
}

/** The visitor's saved display choices as far as the shown options allow (a hidden option goes back to its default). */
export interface DisplayChoices {
  contrast: boolean;
  text: 'normal' | 'large' | 'largest';
  motion: 'system' | 'reduce';
}
export function allowedDisplayChoices(d: DisplayChoices, rules: DisplayRules): { choices: DisplayChoices; dropped: Array<keyof DisplayChoices> } {
  const dropped: Array<keyof DisplayChoices> = [];
  const choices = { ...d };
  if (d.contrast && !rules.options.highContrast) (choices.contrast = false), dropped.push('contrast');
  if (d.text !== 'normal' && !rules.options.largeText) (choices.text = 'normal'), dropped.push('text');
  if (d.motion !== 'system' && !rules.options.reduceMotion) (choices.motion = 'system'), dropped.push('motion');
  return { choices, dropped };
}

/** The short note a phone shows once when the map took away something the visitor had chosen. */
export function displayDroppedNote(look: string | null, settings: readonly (keyof DisplayChoices)[], custom: readonly CustomTheme[] = []): string | null {
  const what = [
    ...(look ? [`“${viewerThemeName(look, custom)}”`] : []),
    ...settings.map((k) => (k === 'contrast' ? 'high contrast' : k === 'text' ? 'larger text' : 'reduced motion')),
  ];
  if (!what.length) return null;
  const list = what.length === 1 ? what[0] : `${what.slice(0, -1).join(', ')} and ${what.at(-1)}`;
  return `This map no longer offers ${list}, so you’re back to the campus’s default.`;
}

/** The campus's own room kinds and decoration presets, carried into another look (coloured like its nearest built-in kind). */
export function withCampusKinds(look: Theme, campus: Theme): Theme {
  if (look === campus) return look;
  const types = { ...look.rooms.types };
  let changed = false;
  for (const [id, style] of Object.entries(campus.rooms.types)) {
    if (isBuiltInRoomType(id) || types[id]) continue;
    const nearest = (Object.keys(campus.rooms.types).filter(isBuiltInRoomType) as string[]).sort(
      (a, b) => colorDistance(style.fill, campus.rooms.types[a].fill) - colorDistance(style.fill, campus.rooms.types[b].fill),
    )[0] ?? 'other';
    const like = look.rooms.types[nearest] ?? look.rooms.types.other;
    types[id] = { ...style, fill: like.fill, outline: like.outline };
    changed = true;
  }
  const presets = { ...look.decor.presets };
  for (const [id, style] of Object.entries(campus.decor.presets)) {
    if (isBuiltInDecorPreset(id) || presets[id]) continue;
    const nearest = (Object.keys(campus.decor.presets).filter(isBuiltInDecorPreset) as string[]).sort(
      (a, b) => colorDistance(style.fill, campus.decor.presets[a].fill) - colorDistance(style.fill, campus.decor.presets[b].fill),
    )[0] ?? 'marking';
    const like = look.decor.presets[nearest] ?? look.decor.presets.marking;
    presets[id] = { ...style, fill: like.fill, outline: like.outline, opacity: like.opacity };
    changed = true;
  }
  return changed ? { ...look, rooms: { ...look.rooms, types }, decor: { ...look.decor, presets } } : look;
}

/** The campus accent colour and typeface on another look, kept readable on its panels. */
export function withCampusBrand(look: Theme, campus: Theme): Theme {
  if (look === campus) return look;
  const sheet = look.ui.sheet;
  const primary = ensureContrast(campus.ui.primary, sheet, 3); // buttons stand out from the panel (shapes: 3:1)
  const primaryText = [campus.ui.primaryText, '#ffffff', '#000000'].find((c) => contrastRatio(c, primary) >= TEXT_CONTRAST) ?? '#ffffff';
  const softBase = mixColors(primary, sheet, 0.86);
  const primarySoft = ensureContrast(softBase, primary, TEXT_CONTRAST);
  return {
    ...look,
    labels: { ...look.labels, fontFamily: campus.labels.fontFamily },
    ui: { ...look.ui, primary, primaryText, primarySoft, fontFamily: campus.ui.fontFamily },
  };
}

const lookCache = new WeakMap<Theme, WeakMap<object, Map<string, Theme>>>();
const NO_SETTINGS = {};

/** The finished look for a theme id: campus kinds kept, brand applied when asked (cached per campus look + settings). */
export function viewerLook(id: string, campusTheme: Theme, settings: ViewerThemes | undefined): Theme {
  if (id === CAMPUS_THEME || !settings) return campusTheme;
  let bySettings = lookCache.get(campusTheme);
  if (!bySettings) lookCache.set(campusTheme, (bySettings = new WeakMap()));
  const key = settings ?? NO_SETTINGS;
  let byId = bySettings.get(key);
  if (!byId) bySettings.set(key, (byId = new Map()));
  const hit = byId.get(id);
  if (hit) return hit;
  const custom = isCustomThemeId(id) ? settings.custom.find((c) => c.id === id) : undefined;
  const base = custom ? customThemeLook(custom) : presetById(id)?.theme;
  if (!base) return campusTheme;
  let look = withCampusKinds(base, campusTheme);
  if (settings.keepBrand && id !== HIGH_CONTRAST_LIGHT && id !== HIGH_CONTRAST_DARK) look = withCampusBrand(look, campusTheme);
  byId.set(id, look);
  return look;
}

/** The high-contrast look matching a look's brightness (the "High contrast" switch), with the campus kinds kept. */
export function highContrastFor(look: Theme, campusTheme: Theme): Theme {
  const id = isDarkTheme(look) ? HIGH_CONTRAST_DARK : HIGH_CONTRAST_LIGHT;
  const cached = hcCache.get(campusTheme)?.get(id);
  if (cached) return cached;
  const hc = withCampusKinds(presetById(id)!.theme, campusTheme);
  if (!hcCache.has(campusTheme)) hcCache.set(campusTheme, new Map());
  hcCache.get(campusTheme)!.set(id, hc);
  return hc;
}
const hcCache = new WeakMap<Theme, Map<string, Theme>>();

/** A theme's name for messages ("Dark", "Campus default", a custom name). */
export function viewerThemeName(id: string, custom: readonly CustomTheme[] = []): string {
  if (id === CAMPUS_THEME) return 'Campus default';
  if (id === AUTO_THEME) return 'Automatic (follow phone)';
  return custom.find((c) => c.id === id)?.name ?? presetById(id)?.name ?? id;
}

type LooseSettings = Partial<ViewerThemeSettings> | null | undefined;

/** The change history line for a change to the viewer theme settings ("allowed Ocean, set the default to Dark"). */
export function viewerThemesChangeText(before: LooseSettings, after: LooseSettings, custom: readonly CustomTheme[] = []): string {
  const name = (id: string) => viewerThemeName(id, custom);
  const parts: string[] = [];
  const was = new Set(before?.allowed ?? []);
  const now = new Set(after?.allowed ?? []);
  const added = [...now].filter((id) => !was.has(id));
  const removed = [...was].filter((id) => !now.has(id));
  if (added.length) parts.push(`offered ${added.map(name).join(', ')} to visitors`);
  if (removed.length) parts.push(`stopped offering ${removed.map(name).join(', ')}`);
  if ((before?.default ?? CAMPUS_THEME) !== (after?.default ?? CAMPUS_THEME)) parts.push(`made ${name(after?.default ?? CAMPUS_THEME)} the default look`);
  const bp = before?.followPhone;
  const ap = after?.followPhone;
  if (JSON.stringify(bp ?? null) !== JSON.stringify(ap ?? null)) parts.push(ap ? `set phones to follow their light/dark setting (${name(ap.light)} / ${name(ap.dark)})` : 'stopped following the phone’s light/dark setting');
  const on = (s: LooseSettings, k: 'showSettings' | 'themeChoice') => s?.[k] !== false;
  if (on(before, 'showSettings') !== on(after, 'showSettings')) parts.push(on(after, 'showSettings') ? 'showed Display & accessibility to visitors' : 'hid Display & accessibility from visitors');
  if (on(before, 'themeChoice') !== on(after, 'themeChoice')) parts.push(on(after, 'themeChoice') ? 'let visitors choose a theme' : 'stopped visitors choosing a theme');
  const optionNames: Record<keyof DisplayOptions, string> = { largeText: 'larger text', reduceMotion: 'reduce motion', highContrast: 'the high contrast switch' };
  for (const k of Object.keys(optionNames) as Array<keyof DisplayOptions>) {
    const b = before?.options?.[k] !== false;
    const a = after?.options?.[k] !== false;
    if (b !== a) parts.push(a ? `showed ${optionNames[k]}` : `hid ${optionNames[k]}`);
  }
  if (!!before?.keepBrand !== !!after?.keepBrand) parts.push(after?.keepBrand ? 'kept the campus brand on every look' : 'stopped keeping the campus brand on every look');
  if (!before && after && !parts.length) parts.push('set the display options for visitors');
  if (before && !after) parts.push('went back to only the campus look for visitors');
  return parts.length ? parts.join(', ') : 'saved the display options for visitors';
}
