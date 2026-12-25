import { describe, expect, it } from 'vitest';
import { sampleManifest } from '../../samples/sample';
import { CampusManifestSchema, DEFAULT_VIEWER_INTERFACE, ViewerInterfaceSchema, type ViewerInterface } from '../schema';
import { defaultTheme } from '../theme';
import { themePresets } from './presets';
import { displayRules } from './viewerThemes';
import { INTERFACE_ELEMENTS, offeredLayouts, pickInterface, viewerInterfaceChangeText, withInstructionSize, withInterfaceRules } from './viewerInterface';
import { createStudioDoc } from '../editor/doc';
import { projectOf } from '../editor/project';
import { docViewerInterface, exportViewerInterface, setDefaultLayout, setElementShown, setLayoutOffered, setViewerInterface } from '../editor/viewerInterfaceOps';
import { mergeProjects } from '../team/parts';

const settings = (over: Partial<ViewerInterface> = {}): ViewerInterface => ({ ...DEFAULT_VIEWER_INTERFACE, layouts: ['classic', 'minimal'], ...over });

describe('interface settings', () => {
  it('an older map has none and gets the standard interface', () => {
    const { viewerInterface: _, ...older } = JSON.parse(JSON.stringify(sampleManifest));
    expect(CampusManifestSchema.parse(older).viewerInterface).toBeUndefined();
    expect(pickInterface(undefined, { layout: 'minimal' }, true)).toMatchObject({ layout: 'classic', density: 'comfortable', layoutPicker: false, buttons: 'labels', sheetStart: 'medium' });
  });

  it('fills in what a newer or shorter file leaves out, and refuses nonsense', () => {
    expect(ViewerInterfaceSchema.parse({ show: { quickChips: false } }).show).toMatchObject({ quickChips: false, share: true, scaleBar: false });
    for (const bad of [{ layouts: [] }, { layouts: ['fancy'] }, { density: 'tight' }, { fadeDelayS: 0 }]) expect(ViewerInterfaceSchema.safeParse(bad).success).toBe(false);
  });

  it('lists every optional element once', () => {
    expect(INTERFACE_ELEMENTS.map((e) => e.id).sort()).toEqual(Object.keys(DEFAULT_VIEWER_INTERFACE.show).sort());
  });
});

describe('what a phone shows', () => {
  it('uses the visitor’s layout and density while they are offered', () => {
    expect(pickInterface(settings(), { layout: 'minimal', density: 'compact' }, true)).toMatchObject({ layout: 'minimal', density: 'compact', layoutPicker: true, densityPicker: true });
  });
  it('quietly goes back to the campus’s when they are not', () => {
    const saved = { layout: 'minimal', density: 'compact' };
    expect(pickInterface(settings({ layouts: ['classic'] }), saved, true)).toMatchObject({ layout: 'classic', layoutPicker: false });
    expect(pickInterface(settings({ layoutChoice: false, defaultLayout: 'classic' }), saved, true).layout).toBe('classic');
    expect(pickInterface(settings({ viewerChoices: false, density: 'spacious' }), saved, true)).toMatchObject({ density: 'spacious', densityPicker: false });
    expect(pickInterface(settings({ density: 'spacious' }), saved, false)).toMatchObject({ layout: 'classic', density: 'spacious', layoutPicker: false, densityPicker: false });
    expect(pickInterface(settings(), { layout: 'nonsense', density: 'nonsense' }, true)).toMatchObject({ layout: 'classic', density: 'comfortable' });
  });
  it('the default layout is always offered', () => {
    expect(offeredLayouts(settings({ layouts: ['classic'], defaultLayout: 'minimal' }))).toEqual(['classic', 'minimal']);
  });
  it('the text size choice needs both switches', () => {
    const rules = displayRules(undefined);
    expect(withInterfaceRules(rules, settings()).options.largeText).toBe(true);
    expect(withInterfaceRules(rules, settings({ viewerChoices: false })).options).toMatchObject({ largeText: false, highContrast: true });
  });
  it('large instruction text works with every look', () => {
    for (const look of [defaultTheme, ...themePresets.map((p) => p.theme)]) {
      expect(withInstructionSize(look, 'large').ui.instructionSizePx).toBeGreaterThan(look.ui.instructionSizePx);
      expect(withInstructionSize(look, 'normal')).toBe(look);
    }
  });
  it('spacing is on the 4 px scale and nothing to tap is under 44 px', () => {
    for (const d of Object.values(defaultTheme.layout.density)) {
      for (const px of Object.values(d)) expect(px % 4).toBe(0);
      expect(Math.min(d.rowPx, d.actionPx)).toBeGreaterThanOrEqual(44);
    }
  });
});

describe('editing the interface in the Studio', () => {
  const doc = createStudioDoc();
  it('starts unset, and publishes nothing until changed', () => {
    expect(exportViewerInterface(projectOf(doc))).toBeUndefined();
    expect(docViewerInterface(doc)).toBe(DEFAULT_VIEWER_INTERFACE);
  });
  it('the last layout can’t be unticked, and the default follows', () => {
    expect(setLayoutOffered(doc, 'classic', false)).toBe(doc);
    const both = setLayoutOffered(doc, 'minimal', true);
    expect(docViewerInterface(both)).toMatchObject({ layouts: ['classic', 'minimal'], defaultLayout: 'classic' });
    expect(docViewerInterface(setLayoutOffered(both, 'classic', false))).toMatchObject({ layouts: ['minimal'], defaultLayout: 'minimal' });
    expect(docViewerInterface(setDefaultLayout(doc, 'minimal'))).toMatchObject({ layouts: ['classic', 'minimal'], defaultLayout: 'minimal' });
  });
  it('the example from the brief', () => {
    let d = setLayoutOffered(doc, 'minimal', true);
    d = setViewerInterface(d, { density: 'compact', buttons: 'icons' });
    d = setElementShown(setElementShown(d, 'quickChips', false), 'progressBar', false);
    expect(exportViewerInterface(projectOf(d))).toMatchObject({ layouts: ['classic', 'minimal'], defaultLayout: 'classic', density: 'compact', buttons: 'icons', show: { quickChips: false, progressBar: false, share: true } });
    expect(viewerInterfaceChangeText(undefined, docViewerInterface(d))).toBe('allowed the Minimal layout, set density to Compact, hid quick chips, progress bar, made buttons icons only');
    expect(viewerInterfaceChangeText(docViewerInterface(d), null)).toBe('went back to the standard interface for visitors');
  });
  it('merging two people’s work keeps the side that changed it', () => {
    const mine = { ...doc, campusName: 'Renamed' };
    const theirs = setViewerInterface(doc, { density: 'spacious' });
    expect(docViewerInterface(mergeProjects(doc, mine, theirs).doc).density).toBe('spacious');
    expect(docViewerInterface(mergeProjects(doc, theirs, mine).doc).density).toBe('spacious');
  });
});
