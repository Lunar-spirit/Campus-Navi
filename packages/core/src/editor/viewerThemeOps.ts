// viewerThemeOps.ts — the Design tab's "Themes for viewers": which looks visitors may pick, the default,
// the light/dark pair and "keep campus brand" (doc.project.viewerThemes; only owners and publishers may
// change these, the database checks it), and the campus's own custom looks (doc.project.customThemes;
// any editor). Exported into campus.json as `viewerThemes`.
import type { CustomTheme, ViewerThemeSettings, ViewerThemes } from '../schema';
import { defaultTheme, themeOverride, type Theme } from '../theme';
import { presetById } from '../design/presets';
import { CAMPUS_THEME, customThemeLook, isAlwaysOffered, isCustomThemeId, isDarkTheme, themeExists } from '../design/viewerThemes';
import { projectOf } from './project';
import type { Project, StudioDoc } from './doc';

/** Settings a campus starts with when someone first changes them: only the campus look, as the default. */
export const START_VIEWER_THEMES: ViewerThemeSettings = { allowed: [CAMPUS_THEME], default: CAMPUS_THEME, keepBrand: false };

export const docViewerThemes = (doc: StudioDoc): ViewerThemeSettings | undefined => projectOf(doc).viewerThemes;
export const docCustomThemes = (doc: StudioDoc): CustomTheme[] => projectOf(doc).customThemes ?? [];

function withSettings(doc: StudioDoc, change: (s: ViewerThemeSettings) => ViewerThemeSettings): StudioDoc {
  const p = projectOf(doc);
  return { ...doc, project: { ...p, viewerThemes: change(p.viewerThemes ?? START_VIEWER_THEMES) } };
}

const unique = (ids: string[]) => [...new Set(ids)];

/** Ticks or unticks a look for visitors. The always-offered ones can't be unticked; unticking the default or half of the pair also resets those. */
export function setThemeOffered(doc: StudioDoc, id: string, offered: boolean): StudioDoc {
  if (isAlwaysOffered(id)) return doc;
  return withSettings(doc, (s) => {
    if (offered) return { ...s, allowed: unique([...s.allowed, id]) };
    const { followPhone, ...rest } = s;
    const allowed = s.allowed.filter((x) => x !== id);
    const def = s.default === id ? CAMPUS_THEME : s.default;
    const keepPair = followPhone && followPhone.light !== id && followPhone.dark !== id ? followPhone : undefined;
    const withDefault = def === CAMPUS_THEME && !allowed.includes(CAMPUS_THEME) ? [CAMPUS_THEME, ...allowed] : allowed;
    return { ...rest, allowed: withDefault, default: def, ...(keepPair ? { followPhone: keepPair } : {}) };
  });
}

/** The look phones show until the visitor picks one (offered too). */
export function setDefaultTheme(doc: StudioDoc, id: string): StudioDoc {
  return withSettings(doc, (s) => ({ ...s, default: id, allowed: isAlwaysOffered(id) ? s.allowed : unique([...s.allowed, id]) }));
}

/** "Follow phone's light/dark setting" with this pair (offered too), or off (null). */
export function setFollowPhone(doc: StudioDoc, pair: { light: string; dark: string } | null): StudioDoc {
  return withSettings(doc, (s) => {
    if (!pair) {
      const { followPhone: _f, ...rest } = s;
      return rest;
    }
    return { ...s, followPhone: pair, allowed: unique([...s.allowed, ...[pair.light, pair.dark].filter((id) => !isAlwaysOffered(id))]) };
  });
}

export function setKeepBrand(doc: StudioDoc, keepBrand: boolean): StudioDoc {
  return withSettings(doc, (s) => ({ ...s, keepBrand }));
}

/** Is this look offered to visitors (allowed, always, default or part of the pair)? */
export function themeOffered(s: ViewerThemeSettings | undefined, id: string): boolean {
  if (isAlwaysOffered(id)) return true;
  if (!s) return id === CAMPUS_THEME;
  return s.allowed.includes(id) || s.default === id || s.followPhone?.light === id || s.followPhone?.dark === id;
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30) || 'theme';

/** The look a theme id stands for in the Studio (the campus look for "campus"). */
export function studioThemeLook(doc: StudioDoc, id: string): Theme | null {
  if (id === CAMPUS_THEME) return doc.theme ?? defaultTheme;
  if (isCustomThemeId(id)) {
    const c = docCustomThemes(doc).find((x) => x.id === id);
    return c ? customThemeLook(c) : null;
  }
  return presetById(id)?.theme ?? null;
}

/** Copies any look (built-in, the campus look or a custom one) into a new custom look the editor can change. */
export function duplicateTheme(doc: StudioDoc, sourceId: string): { doc: StudioDoc; id: string } {
  const source = studioThemeLook(doc, sourceId);
  if (!source) return { doc, id: '' };
  const own = docCustomThemes(doc);
  const baseName = sourceId === CAMPUS_THEME ? 'Campus look' : source.name;
  let name = `${baseName} (copy)`.slice(0, 40);
  for (let n = 2; own.some((c) => c.name === name); n++) name = `${baseName} (copy ${n})`.slice(0, 40);
  let id = `custom-${slug(name)}`;
  for (let n = 2; own.some((c) => c.id === id); n++) id = `custom-${slug(name)}-${n}`;
  const theme: CustomTheme = {
    id,
    name,
    description: `Made from ${baseName}.`,
    dark: isDarkTheme(source),
    theme: themeOverride({ ...source, name }),
  };
  const p = projectOf(doc);
  return { doc: { ...doc, project: { ...p, customThemes: [...own, theme] } }, id };
}

function withCustom(doc: StudioDoc, id: string, change: (c: CustomTheme) => CustomTheme): StudioDoc {
  const p = projectOf(doc);
  return { ...doc, project: { ...p, customThemes: docCustomThemes(doc).map((c) => (c.id === id ? change(c) : c)) } };
}

/** Saves an edited custom look (only what differs from the built-in default is kept). */
export function setCustomThemeLook(doc: StudioDoc, id: string, look: Theme): StudioDoc {
  return withCustom(doc, id, (c) => ({ ...c, dark: isDarkTheme(look), theme: themeOverride({ ...look, name: c.name }) }));
}

export function renameCustomTheme(doc: StudioDoc, id: string, name: string, description?: string): StudioDoc {
  const clean = name.trim().slice(0, 40);
  if (!clean) return doc;
  return withCustom(doc, id, (c) => ({ ...c, name: clean, ...(description !== undefined ? { description: description.slice(0, 160) } : {}) }));
}

/** Removes a custom look. Visitor settings that name it are cleaned up when exported. */
export function deleteCustomTheme(doc: StudioDoc, id: string): StudioDoc {
  const p = projectOf(doc);
  return { ...doc, project: { ...p, customThemes: docCustomThemes(doc).filter((c) => c.id !== id) } };
}

/** campus.json's `viewerThemes` from a project (undefined when the campus never set them: phones show only the campus look). */
export function exportViewerThemes(p: Project): ViewerThemes | undefined {
  const s = p.viewerThemes;
  if (!s) return undefined;
  const own = (p.customThemes ?? []).filter((c) => customThemeLook(c) !== null);
  const ok = (id: string) => themeExists(id, own);
  const allowed = unique(s.allowed.filter(ok));
  const def = ok(s.default) ? s.default : CAMPUS_THEME;
  const pair = s.followPhone && ok(s.followPhone.light) && ok(s.followPhone.dark) ? s.followPhone : undefined;
  const used = new Set([...allowed, def, ...(pair ? [pair.light, pair.dark] : [])]);
  return {
    allowed: def === CAMPUS_THEME && !allowed.includes(CAMPUS_THEME) ? [CAMPUS_THEME, ...allowed] : allowed,
    default: def,
    ...(pair ? { followPhone: pair } : {}),
    keepBrand: s.keepBrand,
    custom: own.filter((c) => used.has(c.id)),
  };
}

/** The project fields for a published `viewerThemes` (when a campus.json is opened in the Studio). */
export function importViewerThemes(v: ViewerThemes | undefined): Partial<Pick<Project, 'viewerThemes' | 'customThemes'>> {
  if (!v) return {};
  const { custom, ...settings } = v;
  return { viewerThemes: settings, ...(custom.length ? { customThemes: custom } : {}) };
}
