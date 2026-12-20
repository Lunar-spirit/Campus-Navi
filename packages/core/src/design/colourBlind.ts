// colourBlind.ts — how a colour looks with the common kinds of colour blindness (Machado et al. 2009,
// full severity), so the colour-blind safe look can be tested: route, rooms and pins must stay apart.
import { parseColor } from '../colors';

export type ColourBlindness = 'protanopia' | 'deuteranopia' | 'tritanopia';

const MATRICES: Record<ColourBlindness, number[][]> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

const toLinear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (v: number) => {
  const c = Math.min(1, Math.max(0, v));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
};

/** The colour as someone with this colour blindness sees it (opaque hex; unparseable colours come back unchanged). */
export function seenWith(kind: ColourBlindness, color: string): string {
  const c = parseColor(color);
  if (!c) return color;
  const lin = [toLinear(c.r), toLinear(c.g), toLinear(c.b)];
  const m = MATRICES[kind];
  const out = m.map((row) => toSrgb(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2]));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export const COLOUR_BLINDNESS: ColourBlindness[] = ['protanopia', 'deuteranopia', 'tritanopia'];
