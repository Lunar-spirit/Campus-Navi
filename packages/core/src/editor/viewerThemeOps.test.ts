// "Viewer display options" in the Studio: the section / theme choice / option switches, the allowed list
// (none compulsory), default, light/dark pair, keep brand, custom looks (duplicate, edit, rename, delete), export into campus.json and back, and
// merging with someone else's copy.
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { CampusManifestSchema } from '../schema';
import type { StudioDoc } from './doc';
import { exportMap, importMap } from './exportMap';
import {
  deleteCustomTheme,
  docCustomThemes,
  docViewerThemes,
  duplicateTheme,
  exportViewerThemes,
  renameCustomTheme,
  setCustomThemeLook,
  setDefaultTheme,
  isLastOfferedTheme,
  noHighContrastOffered,
  setDisplayOption,
  setFollowPhone,
  setKeepBrand,
  setShowDisplaySettings,
  setThemeChoice,
  setThemeOffered,
  studioThemeLook,
  themeOffered,
} from './viewerThemeOps';
import { projectOf } from './project';
import { campusChanged, mergeProjects } from '../team/parts';
import { presetById } from '../design/presets';
import { displayRules, offeredThemeIds, pickViewerTheme } from '../design/viewerThemes';
import { setThemeValue } from '../design/fields';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const sampleDoc = (withThemes = false): StudioDoc => {
  const m = copy(sampleManifest) as Record<string, unknown>;
  if (!withThemes) delete m.viewerThemes;
  const r = importMap(copy([...sampleFloors.values()]), m);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.doc;
};
const manifestOf = (doc: StudioDoc) => {
  const out = exportMap(doc);
  if (!out.ok) throw new Error(out.errors.join('\n'));
  return CampusManifestSchema.parse(out.files.campus);
};

describe('themes for viewers in the Studio', () => {
  it('an older campus has no settings: campus.json gets none and phones show only the campus look', () => {
    const doc = sampleDoc();
    expect(docViewerThemes(doc)).toBeUndefined();
    expect(manifestOf(doc).viewerThemes).toBeUndefined();
    expect(themeOffered(undefined, 'campus')).toBe(true);
    expect(themeOffered(undefined, 'ocean')).toBe(false);
    expect(themeOffered(undefined, 'dark')).toBe(false);
    expect(displayRules(manifestOf(doc).viewerThemes)).toMatchObject({ section: true, themePicker: false });
  });

  it('allow 5 looks (no high contrast: a note, not a block) and set the default: exactly those reach the phone', () => {
    let doc = sampleDoc();
    for (const id of ['ocean', 'forest', 'sunset', 'sepia', 'blueprint']) doc = setThemeOffered(doc, id, true);
    doc = setThemeOffered(doc, 'campus', false);
    doc = setDefaultTheme(doc, 'ocean');
    expect(noHighContrastOffered(docViewerThemes(doc))).toBe(true);
    expect(noHighContrastOffered(docViewerThemes(setThemeOffered(doc, 'high-contrast-dark', true)))).toBe(false);
    expect(campusChanged(sampleDoc(), doc)).toBe(true);
    const m = manifestOf(doc);
    expect(m.viewerThemes).toMatchObject({ default: 'ocean', keepBrand: false, custom: [] });
    expect(offeredThemeIds(m.viewerThemes)).toEqual(['blueprint', 'sepia', 'ocean', 'forest', 'sunset']);
    expect(m.viewerThemes).toMatchObject({ showSettings: true, themeChoice: true, options: { largeText: true, reduceMotion: true, highContrast: true } });
    expect(pickViewerTheme({ settings: m.viewerThemes, saved: null, phoneDark: false, phoneMoreContrast: false }).id).toBe('ocean');
  });

  it('any look can be unticked but the last one; unticking the default or half the pair moves them', () => {
    expect(setThemeOffered(sampleDoc(), 'campus', false)).toEqual(sampleDoc()); // the last look left
    expect(isLastOfferedTheme(undefined, 'campus')).toBe(true);
    let doc = setDefaultTheme(sampleDoc(), 'forest');
    doc = setFollowPhone(doc, { light: 'forest', dark: 'night' });
    expect(docViewerThemes(doc)!.allowed).toEqual(['campus', 'forest', 'night']);
    doc = setThemeOffered(doc, 'forest', false);
    expect(docViewerThemes(doc)).toMatchObject({ allowed: ['campus', 'night'], default: 'campus', keepBrand: false });
    expect(docViewerThemes(doc)!.followPhone).toBeUndefined();
    doc = setThemeOffered(setDefaultTheme(doc, 'night'), 'campus', false);
    doc = setThemeOffered(setThemeOffered(doc, 'ocean', true), 'night', false);
    expect(docViewerThemes(doc)).toMatchObject({ allowed: ['ocean'], default: 'ocean' }); // the default is always one of the allowed
    doc = setFollowPhone(setKeepBrand(doc, true), { light: 'light', dark: 'dark' });
    expect(docViewerThemes(doc)).toMatchObject({ allowed: ['ocean', 'light', 'dark'], default: 'ocean', keepBrand: true, followPhone: { light: 'light', dark: 'dark' } });
    expect(docViewerThemes(setFollowPhone(doc, null))!.followPhone).toBeUndefined();
  });

  it('the master switches and the option switches reach the phone', () => {
    let doc = setThemeOffered(sampleDoc(), 'ocean', true);
    doc = setDisplayOption(setThemeChoice(doc, false), 'highContrast', false);
    let m = manifestOf(doc);
    expect(m.viewerThemes).toMatchObject({ themeChoice: false, options: { largeText: true, reduceMotion: true, highContrast: false } });
    expect(displayRules(m.viewerThemes)).toEqual({ section: true, themePicker: false, options: { largeText: true, reduceMotion: true, highContrast: false } });
    m = manifestOf(setShowDisplaySettings(doc, false));
    expect(displayRules(m.viewerThemes).section).toBe(false);
  });

  it('duplicates a built-in look into a custom one, edited with the theme controls', () => {
    const r = duplicateTheme(sampleDoc(), 'ocean');
    expect(r.id).toBe('custom-ocean-copy');
    const own = docCustomThemes(r.doc);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ name: 'Ocean (copy)', dark: false });
    expect(studioThemeLook(r.doc, r.id)).toEqual({ ...presetById('ocean')!.theme, name: 'Ocean (copy)' });
    const again = duplicateTheme(r.doc, 'ocean');
    expect(again.id).toBe('custom-ocean-copy-2');
    expect(docCustomThemes(again.doc)[1].name).toBe('Ocean (copy 2)');
    // Edit with the same controls as the campus look.
    const edited = setCustomThemeLook(r.doc, r.id, setThemeValue(studioThemeLook(r.doc, r.id)!, 'route.color', '#123456'));
    expect(studioThemeLook(edited, r.id)!.route.color).toBe('#123456');
    expect(studioThemeLook(edited, 'campus')).toEqual(edited.theme ?? studioThemeLook(sampleDoc(), 'campus')); // the campus look is untouched
    const renamed = renameCustomTheme(edited, r.id, '  Sea breeze ', 'For open days');
    expect(docCustomThemes(renamed)[0]).toMatchObject({ name: 'Sea breeze', description: 'For open days' });
    expect(studioThemeLook(renamed, r.id)!.name).toBe('Sea breeze');
    expect(renameCustomTheme(renamed, r.id, '   ')).toBe(renamed);
    // The campus look itself can be copied too.
    expect(docCustomThemes(duplicateTheme(sampleDoc(), 'campus').doc)[0].name).toBe('Campus look (copy)');
  });

  it('only custom looks that phones may pick are published; a deleted one is dropped from the settings', () => {
    let { doc, id } = duplicateTheme(sampleDoc(), 'night');
    doc = duplicateTheme(doc, 'sepia').doc; // not offered: stays in the Studio only
    doc = setFollowPhone(doc, { light: 'light', dark: id });
    let m = manifestOf(doc);
    expect(m.viewerThemes!.custom.map((c) => c.id)).toEqual([id]);
    expect(offeredThemeIds(m.viewerThemes)).toContain(id);
    expect(pickViewerTheme({ settings: m.viewerThemes, saved: null, phoneDark: true, phoneMoreContrast: false }).id).toBe(id);
    doc = deleteCustomTheme(doc, id);
    m = manifestOf(doc);
    expect(m.viewerThemes).toMatchObject({ allowed: ['campus', 'light'], default: 'campus', custom: [] });
    expect(m.viewerThemes!.followPhone).toBeUndefined();
    expect(exportViewerThemes({ ...projectOf(doc), viewerThemes: { ...docViewerThemes(doc)!, allowed: [], default: 'custom-gone' } })!.default).toBe('campus');
  });

  it('opening a published campus.json brings the settings and custom looks back', () => {
    let { doc, id } = duplicateTheme(sampleDoc(), 'forest');
    doc = setDefaultTheme(setKeepBrand(doc, true), id);
    const out = exportMap(doc);
    if (!out.ok) throw new Error();
    const back = importMap(copy(out.files.floors.map((f) => f.floor)), copy(out.files.campus));
    if (!back.ok) throw new Error(back.errors.join());
    expect(docViewerThemes(back.doc)).toEqual(docViewerThemes(doc));
    expect(docCustomThemes(back.doc)).toEqual(docCustomThemes(doc));
    expect(manifestOf(back.doc).viewerThemes).toEqual(manifestOf(doc).viewerThemes);
  });

  it('merging: settings from whoever changed them; custom looks one by one', () => {
    const base = sampleDoc();
    const mine = duplicateTheme(base, 'ocean').doc;
    const theirs = setDefaultTheme(duplicateTheme(base, 'night').doc, 'sunset');
    const merged = mergeProjects(base, mine, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(docCustomThemes(merged.doc).map((c) => c.name).sort()).toEqual(['Night (OLED black) (copy)', 'Ocean (copy)']);
    expect(docViewerThemes(merged.doc)!.default).toBe('sunset');
  });
});
