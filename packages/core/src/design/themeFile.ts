// themeFile.ts — reading a theme file given to the Design Studio: a theme (whole or partial), a
// campus.json with a theme, or a Studio project. Everything is checked against the theme schema.
import { resolveTheme, type Theme } from '../theme';

export type ThemeFileResult = { ok: true; theme: Theme } | { ok: false; error: string };

export function readThemeFile(json: unknown): ThemeFileResult {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, error: 'This file is not a theme.' };
  const o = json as Record<string, unknown>;
  // campus.json (schemaVersion + theme) or a Studio project (version + theme): use the theme inside.
  const inner = ('schemaVersion' in o || ('version' in o && 'floor' in o)) ? o.theme : o;
  if (inner === undefined) return { ok: false, error: 'This file has no theme in it.' };
  try {
    return { ok: true, theme: resolveTheme(inner) };
  } catch (e) {
    const issues = (e as { issues?: { path: (string | number)[]; message: string }[] }).issues;
    const first = issues?.[0];
    return { ok: false, error: first ? `The theme has a problem at “${first.path.join('.')}”: ${first.message}` : 'The theme could not be read.' };
  }
}
