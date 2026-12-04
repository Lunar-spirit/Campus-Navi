import { describe, it, expect } from 'vitest';
import { parseColor, mixColors } from './colors';

describe('parseColor', () => {
  it('reads hex and rgb forms', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('#00ff0080')).toEqual({ r: 0, g: 255, b: 0, a: 128 / 255 });
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('rgb(1 2 3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
  });

  it('returns null for unknown formats', () => {
    expect(parseColor('hsl(0, 50%, 50%)')).toBeNull();
    expect(parseColor('#12')).toBeNull();
  });
});

describe('mixColors', () => {
  it('mixes part of the way', () => {
    expect(mixColors('#000000', '#ffffff', 0.5)).toBe('rgba(128, 128, 128, 1)');
    expect(mixColors('#ff0000', '#0000ff', 0)).toBe('rgba(255, 0, 0, 1)');
    expect(mixColors('#ff0000', '#0000ff', 1)).toBe('rgba(0, 0, 255, 1)');
  });

  it('falls back when a colour is not parseable', () => {
    expect(mixColors('hsl(0,0%,0%)', '#fff', 0.8)).toBe('#fff');
  });
});
