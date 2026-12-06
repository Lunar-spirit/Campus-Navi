// colors.ts — tiny colour helpers for theme values (hex, rgb(), rgba()).

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Parses #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(...) and rgba(...). Returns null for anything else. */
export function parseColor(input: string): Rgba | null {
  const s = input.trim().toLowerCase();
  const hex = s.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const fn = s.match(/^rgba?\(([^)]+)\)$/);
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.slice(0, 3).some((v) => Number.isNaN(v))) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] === undefined || Number.isNaN(parts[3]) ? 1 : parts[3] };
  }
  return null;
}

/** Mixes colour a towards b by t (0 = a, 1 = b). Falls back to b when a colour can't be parsed. */
export function mixColors(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return t < 0.5 ? a : b;
  const m = (x: number, y: number) => x + (y - x) * t;
  const round = (v: number) => Math.round(v);
  return `rgba(${round(m(ca.r, cb.r))}, ${round(m(ca.g, cb.g))}, ${round(m(ca.b, cb.b))}, ${+m(ca.a, cb.a).toFixed(3)})`;
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** "#rrggbb" for a colour (alpha dropped), or null if it can't be parsed. */
export function toHex(input: string): string | null {
  const c = parseColor(input);
  if (!c) return null;
  return `#${[c.r, c.g, c.b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('')}`;
}

/** The colour with a new opacity: "#rrggbb" when fully opaque, otherwise "rgba(...)". */
export function withAlpha(input: string, alpha: number): string {
  const c = parseColor(input);
  if (!c) return input;
  const a = Math.max(0, Math.min(1, alpha));
  if (a >= 1) return toHex(input)!;
  return `rgba(${clamp255(c.r)}, ${clamp255(c.g)}, ${clamp255(c.b)}, ${+a.toFixed(3)})`;
}

/** What a see-through colour looks like painted over a solid background. */
export function flattenOver(input: string, background: string): Rgba | null {
  const c = parseColor(input);
  const bg = parseColor(background);
  if (!c) return null;
  if (c.a >= 1 || !bg) return { ...c, a: 1 };
  return { r: c.r * c.a + bg.r * (1 - c.a), g: c.g * c.a + bg.g * (1 - c.a), b: c.b * c.a + bg.b * (1 - c.a), a: 1 };
}

/** WCAG relative luminance (0 black … 1 white). */
export function relativeLuminance(c: Rgba): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

/**
 * WCAG contrast ratio between two colours (1 … 21). See-through colours are first painted over
 * `background` (default white). Returns 21 when a colour can't be parsed (nothing to warn about).
 */
export function contrastRatio(a: string, b: string, background = '#ffffff'): number {
  const bb = flattenOver(b, background);
  const ca = bb ? flattenOver(a, `rgb(${bb.r}, ${bb.g}, ${bb.b})`) : null;
  if (!ca || !bb) return 21;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(bb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** CIE L*a*b* of a colour (for "how different do these look"). */
function toLab(c: Rgba): [number, number, number] {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = lin(c.r);
  const g = lin(c.g);
  const b = lin(c.b);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** How different two colours look (CIE76 ΔE: under ~10 looks alike, over ~30 clearly different). */
export function colorDistance(a: string, b: string, background = '#ffffff'): number {
  const ca = flattenOver(a, background);
  const cb = flattenOver(b, background);
  if (!ca || !cb) return 100;
  const [l1, a1, b1] = toLab(ca);
  const [l2, a2, b2] = toLab(cb);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/**
 * The colour nudged darker or lighter (keeping its hue and opacity) until it reaches `ratio` contrast
 * against `against`; picks whichever direction needs the smaller change.
 */
export function ensureContrast(input: string, against: string, ratio: number, background = '#ffffff'): string {
  const c = parseColor(input);
  if (!c || contrastRatio(input, against, background) >= ratio) return input;
  const tryTowards = (target: number) => {
    for (let t = 0.02; t <= 1.0001; t += 0.02) {
      const mixed = { r: c.r + (target - c.r) * t, g: c.g + (target - c.g) * t, b: c.b + (target - c.b) * t };
      const s = c.a >= 1 ? `#${[mixed.r, mixed.g, mixed.b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('')}` : `rgba(${clamp255(mixed.r)}, ${clamp255(mixed.g)}, ${clamp255(mixed.b)}, ${c.a})`;
      if (contrastRatio(s, against, background) >= ratio) return { s, t };
    }
    return null;
  };
  const dark = tryTowards(0);
  const light = tryTowards(255);
  if (dark && light) return dark.t <= light.t ? dark.s : light.s;
  return (dark ?? light)?.s ?? (relativeLuminance(flattenOver(against, background)!) > 0.18 ? '#000000' : '#ffffff');
}
