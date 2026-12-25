// effects.ts — the viewer's effects (Studio → Design → Interface → Effects): what each one is called, which are
// essential, the two presets, and the timing and readability maths behind them. Pure. With reduced motion the
// viewer turns every movement into a fade or leaves it out, whatever is switched on here.
import { EFFECT_IDS, type EffectId, type Effects } from '../schema';
import type { Theme } from '../theme';
import { contrastRatio, mixColors, withAlpha } from '../colors';
import { TEXT_CONTRAST } from './readability';

export const EFFECTS: Array<{ id: EffectId; label: string; hint: string; group: string }> = [
  { id: 'splash', label: 'Splash', hint: 'The campus initials form from the map’s lines. Once per visit, a tap skips it, never after a sticker scan.', group: 'Opening' },
  { id: 'hero', label: 'Home hero', hint: 'A slowly turning 3D campus behind the search, a greeting for the time of day, quick chips springing in.', group: 'Opening' },
  { id: 'skeleton', label: 'Skeleton loading', hint: 'Grey shapes of what is coming instead of a “Loading” text.', group: 'Opening' },
  { id: 'morph', label: 'Morphing search result', hint: 'The picked room turns into the destination title while the map flies there.', group: 'Search' },
  { id: 'searchPreview', label: 'Live search preview', hint: 'Scrolling the results glides the map to each room and lifts it in 3D.', group: 'Search' },
  { id: 'glass', label: 'Glass sheet', hint: 'The bottom sheet lets the map shine through, as far as the text stays readable.', group: 'Walking' },
  { id: 'turnArrow', label: 'Large turn arrow', hint: 'A big moving arrow beside the instruction.', group: 'Walking' },
  { id: 'progressRing', label: 'Progress ring', hint: 'A ring that fills up, with the arrival time in it.', group: 'Walking' },
  { id: 'floorStack', label: 'Floor stack', hint: 'Changing floors: the floors separate, the route climbs the stairs, they close on the new floor.', group: 'Walking' },
  { id: 'xray', label: 'Building X-ray', hint: 'A 3D view without walls, showing the route through every floor (in More).', group: 'Walking' },
  { id: 'arrival', label: 'Arrival', hint: 'The destination rises and glows, with a soft ripple and a gentle vibration.', group: 'Walking' },
  { id: 'explore', label: 'Explore mode', hint: 'Guided tours with small achievements, kept only on the phone.', group: 'Extras' },
  { id: 'sounds', label: 'Soft sounds', hint: 'Quiet tones for turns, floors and arriving. Visitors can mute them.', group: 'Extras' },
];

const only = (on: readonly EffectId[]): Effects => Object.fromEntries(EFFECT_IDS.map((id) => [id, on.includes(id)])) as Effects;

/** "Minimal effects": only what helps while something loads (also what maps from before the effects get). */
export const ESSENTIAL_EFFECTS: readonly EffectId[] = ['skeleton'];
export const MINIMAL_EFFECTS: Effects = only(ESSENTIAL_EFFECTS);
/** "Full effects": everything except sounds, which are always switched on by hand. */
export const FULL_EFFECTS: Effects = only(EFFECT_IDS.filter((id) => id !== 'sounds'));

export const sameEffects = (a: Effects, b: Effects): boolean => EFFECT_IDS.every((id) => a[id] === b[id]);

/** "Good morning" until noon, "Good afternoon" until 5 pm, then "Good evening". */
export function greeting(at: Date): string {
  const h = at.getHours();
  return h >= 4 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * The glass sheet's background. The theme says how see-through it may be; it gets more solid until the sheet's
 * texts stay readable (4.5:1) over every colour the map can put behind it.
 */
export function glassSheet(theme: Theme): string {
  const behind = [theme.map.background, theme.map.floor, theme.route.color, theme.route.stepColor, theme.outdoor.ground, theme.labels.color, ...Object.values(theme.rooms.types).map((r) => r.fill)];
  const texts = [theme.ui.text, theme.ui.textMuted, theme.ui.primary];
  const readable = (opacity: number) =>
    behind.every((b) => {
      const seen = mixColors(b, theme.ui.sheet, opacity);
      // A text that misses 4.5:1 on the solid sheet already is the readability check's business, not the glass's.
      return texts.every((t) => contrastRatio(t, seen) >= Math.min(TEXT_CONTRAST, contrastRatio(t, theme.ui.sheet)));
    });
  let opacity = theme.effects.glassOpacity;
  while (opacity < 1 && !readable(opacity)) opacity = Math.min(1, opacity + 0.02);
  return withAlpha(theme.ui.sheet, Math.round(opacity * 100) / 100);
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Slow at both ends. */
export const easeInOut = (t: number): number => ((t = clamp01(t)), t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Quick, then settling a little past the end and back. */
export const easeOutBack = (t: number): number => ((t = clamp01(t)), 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2));

/** What a kiosk does after this many seconds without a touch. */
export const KIOSK_WARNING_S = 10;
export function kioskIdle(idleS: number, resetAfterS: number, atHome: boolean): { state: 'active' | 'warning' | 'reset'; leftS: number } {
  const leftS = Math.max(0, Math.ceil(resetAfterS - idleS));
  if (leftS === 0) return { state: 'reset', leftS };
  return { state: !atHome && leftS <= KIOSK_WARNING_S ? 'warning' : 'active', leftS };
}
