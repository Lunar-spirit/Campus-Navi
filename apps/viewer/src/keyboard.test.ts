import { describe, expect, it } from 'vitest';
import { nextKeyboard, type KeyboardState, type ViewportReading } from './data/keyboardState';

const base: ViewportReading = { width: 375, pageHeight: 812, visibleHeight: 812, offsetTop: 0, typing: false };
const run = (...steps: Array<Partial<ViewportReading>>) => steps.reduce<KeyboardState | null>((s, r) => nextKeyboard(s, { ...base, ...r }), null)!;

describe('is the keyboard open?', () => {
  it('the page gets shorter: open, and nothing to correct', () => {
    expect(run({}, { typing: true, pageHeight: 487, visibleHeight: 487 })).toMatchObject({ open: true, full: 812, cover: null });
  });
  it('only the visible part shrinks: open, with the part that is left', () => {
    expect(run({}, { typing: true, visibleHeight: 487, offsetTop: 40 })).toMatchObject({ open: true, cover: { height: 487, top: 40 } });
  });
  it('closed with the cursor still in the box (Android back arrow)', () => {
    expect(run({}, { typing: true, visibleHeight: 487 }, { typing: true })).toMatchObject({ open: false, cover: null, full: 812 });
  });
  it('stays open while the cursor has left but the keyboard is still there', () => {
    expect(run({}, { typing: true, pageHeight: 487, visibleHeight: 487 }, { pageHeight: 487, visibleHeight: 487 }).open).toBe(true);
  });
  it('browser bars and a smaller window are no keyboard', () => {
    expect(run({}, { typing: true, pageHeight: 756, visibleHeight: 756 }).open).toBe(false);
    expect(run({}, { pageHeight: 400, visibleHeight: 400 }).open).toBe(false);
  });
  it('turning the phone starts again', () => {
    expect(run({}, { width: 812, pageHeight: 375, visibleHeight: 375, typing: true })).toMatchObject({ open: false, full: 375 });
  });
});
