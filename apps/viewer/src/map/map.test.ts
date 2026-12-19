import { describe, it, expect } from 'vitest';
import { FloorSchema, defaultTheme, resolveTheme } from '@campus-nav/core';
import floorJson from '@campus-nav/core/samples/sample-floor.json';
import { boundsOf, fromLngLat, pxPerMeterAtZoom, toLngLat, toRing, zoomForPxPerMeter } from './adapter';
import { floorScene } from './scene';
import { buildStyle, floorSources, flowDashFrames, flowLayerId, FLOW_FRAMES, layerVisibility, restyle, LAYERS, SOURCES } from './style';
import { themeCssVars } from '../theme/cssVars';

const floor = floorScene(FloorSchema.parse(floorJson), 3);

describe('adapter', () => {
  it('round-trips meters through MapLibre coordinates', () => {
    const p = { x: 31.25, y: -4.5 };
    const back = fromLngLat({ lng: toLngLat(p)[0], lat: toLngLat(p)[1] });
    expect(back.x).toBeCloseTo(p.x, 9);
    expect(back.y).toBeCloseTo(p.y, 9);
  });

  it('keeps x → lng and y → lat (no swap)', () => {
    const [lng, lat] = toLngLat({ x: 10, y: 0 });
    expect(lng).toBeGreaterThan(0);
    expect(lat).toBe(0);
  });

  it('converts between zoom and pixels per meter', () => {
    expect(pxPerMeterAtZoom(zoomForPxPerMeter(16))).toBeCloseTo(16, 9);
    expect(zoomForPxPerMeter(32) - zoomForPxPerMeter(16)).toBeCloseTo(1, 9);
  });

  it('closes polygon rings and boxes points', () => {
    const ring = toRing([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]);
    expect(ring).toHaveLength(4);
    expect(ring[0]).toEqual(ring[3]);
    const [[w, s], [e, n]] = boundsOf([{ x: -1, y: 2 }, { x: 3, y: -4 }]);
    expect(w).toBeLessThan(e);
    expect(s).toBeLessThan(n);
  });
});

describe('decoration', () => {
  const block = (id: string, extra: object) => ({ id, preset: 'stage', shape: { kind: 'rect', points: [{ x: 32, y: 13 }, { x: 35, y: 13 }, { x: 35, y: 15 }, { x: 32, y: 15 }] }, ...extra });
  const scene = floorScene(FloorSchema.parse({ ...floorJson, decor: [block('D1', { layer: 'over' }), block('D2', { layer: 'under', heightM: 0, opacity: 0.5 }), block('D3', { layer: 'over', heightM: 0 })] }), 3);
  const props = (id: string) => floorSources(scene, defaultTheme).decor.features.find((f) => f.properties!.id === id)!.properties!;

  it('stands on the room it is over, and lies flat under the rooms', () => {
    const roomHeight = defaultTheme.rooms.types.lab.heightM; // inside 214, the Physics Lab
    expect(props('D1')).toMatchObject({ base: roomHeight, top: roomHeight + defaultTheme.decor.presets.stage.heightM, fill: defaultTheme.decor.presets.stage.fill });
    expect(props('D2')).toMatchObject({ base: 0, top: 0, opacity: 0.5 });
    expect(props('D3').top).toBeCloseTo(roomHeight + defaultTheme.decor.flatThicknessM);
  });

  it('is drawn under or over the rooms, always under the route, and follows the theme', () => {
    const order = buildStyle(scene, defaultTheme, false).layers.map((l) => l.id);
    const is = (a: string, b: string) => expect(order.indexOf(a), `${a} before ${b}`).toBeLessThan(order.indexOf(b));
    is(LAYERS.decorUnderFill, LAYERS.roomsFill);
    is(LAYERS.decorGroundFill, LAYERS.rooms3d);
    is(LAYERS.roomsOutline, LAYERS.decorOverFill);
    for (const id of [LAYERS.decorOverLine, LAYERS.decor3d]) is(id, 'route-casing');
    expect(layerVisibility(false)).toMatchObject({ [LAYERS.decorOverFill]: 'visible', [LAYERS.decor3d]: 'none' });
    expect(layerVisibility(true)).toMatchObject({ [LAYERS.decorUnderFill]: 'none', [LAYERS.decorGroundFill]: 'visible', [LAYERS.decor3d]: 'visible' });
    const red = resolveTheme({ decor: { presets: { stage: { fill: '#ff0000' } } } });
    expect(JSON.stringify(buildStyle(scene, red, false).sources.decor)).toContain('#ff0000');
  });
});

describe('style built from the theme', () => {
  const findLayer = (style: ReturnType<typeof buildStyle>, id: string) => style.layers.find((l) => l.id === id)!;

  it('uses theme colours and heights, not hard-coded values', () => {
    const theme = resolveTheme({
      map: { background: '#010203' },
      route: { color: '#abcdef' },
      rooms: { types: { lab: { fill: '#123456', heightM: 7 } } },
    });
    const style = buildStyle(floor, theme, true);
    expect((findLayer(style, 'background') as { paint: Record<string, unknown> }).paint['background-color']).toBe('#010203');
    expect((findLayer(style, 'route-line') as { paint: Record<string, unknown> }).paint['line-color']).toBe('#abcdef');
    const lab = floorSources(floor, theme).rooms.features.find((f) => f.properties!.id === 'B1-F2-R214')!;
    expect(lab.properties).toMatchObject({ fill: '#123456', height: 7 });
  });

  it('changing the theme changes the style; the default stays polished and complete', () => {
    const a = JSON.stringify(buildStyle(floor, defaultTheme, false));
    const b = JSON.stringify(buildStyle(floor, resolveTheme({ walls: { color: '#ff0000' } }), false));
    expect(a).not.toBe(b);
    expect(a).not.toContain('undefined');
  });

  it('needs no network resources (works offline)', () => {
    const style = buildStyle(floor, defaultTheme, false);
    expect(style.glyphs).toBeUndefined();
    expect(style.sprite).toBeUndefined();
    expect(JSON.stringify(style)).not.toMatch(/https?:\/\//);
  });

  it('2D/3D switch shows flat or extruded layers', () => {
    expect(layerVisibility(true)).toMatchObject({ [LAYERS.rooms3d]: 'visible', [LAYERS.roomsFill]: 'none' });
    expect(layerVisibility(false)).toMatchObject({ [LAYERS.rooms3d]: 'none', [LAYERS.roomsFill]: 'visible' });
  });

  it('draws the route above the 3D blocks so it is never hidden', () => {
    const ids = buildStyle(floor, defaultTheme, true).layers.map((l) => l.id);
    expect(ids.indexOf('route-line')).toBeGreaterThan(ids.indexOf(LAYERS.rooms3d));
    expect(ids.indexOf('route-line')).toBeGreaterThan(ids.indexOf(LAYERS.walls3d));
  });

  it('cuts door gaps into the wall geometry', () => {
    const sources = floorSources(floor, defaultTheme);
    const openings = floor.floor.walls.reduce((n, w) => n + w.openings.length, 0);
    expect(sources.wallLines.features.length).toBe(floor.floor.walls.length + openings);
  });
});

describe('flowDashFrames', () => {
  it('every frame covers exactly one dash + gap period with no negative parts', () => {
    for (const frame of flowDashFrames([1, 3], 16)) {
      expect(frame.reduce((a, b) => a + b, 0)).toBeCloseTo(4, 9);
      expect(Math.min(...frame)).toBeGreaterThanOrEqual(0);
      expect(frame[0] + frame[2]).toBeCloseTo(1, 9); // dash length is constant
    }
  });
});

describe('flowing route dashes', () => {
  // Stepping line-dasharray on one layer makes MapLibre rebuild the route tiles every frame (~20/s);
  // on a phone left on a route for minutes that piled up until the tab died.
  it('one prebuilt layer per dash frame, exactly one shown, swapped without blending', () => {
    const layers = buildStyle(floor, defaultTheme, false).layers.filter((l) => l.id.startsWith(`${LAYERS.routeFlow}-`));
    expect(layers.map((l) => l.id)).toEqual(Array.from({ length: FLOW_FRAMES }, (_, k) => flowLayerId(k)));
    const paints = layers.map((l) => (l as { paint: Record<string, unknown> }).paint);
    expect(paints.map((p) => p['line-dasharray'])).toEqual(flowDashFrames(defaultTheme.route.flowDash));
    expect(paints.filter((p) => p['line-opacity'] === 1)).toHaveLength(1);
    expect(paints.every((p) => (p['line-opacity-transition'] as { duration: number }).duration === 0)).toBe(true);
  });
});

describe('theme CSS variables', () => {
  it('maps theme values to CSS custom properties', () => {
    const vars = themeCssVars(resolveTheme({ ui: { primary: '#112233' }, fading: { transitionMs: 250 } }));
    expect(vars['--ui-primary']).toBe('#112233');
    expect(vars['--fade-ms']).toBe('250ms');
    expect(Object.values(vars).every((v) => typeof v === 'string' && v.length > 0)).toBe(true);
  });
});

describe('restyle (Design Studio preview)', () => {
  const fakeMap = () => {
    const calls: string[] = [];
    const data: Record<string, unknown> = {};
    return {
      calls,
      data,
      setPaintProperty: (layer: string, name: string, value: unknown) => calls.push(`paint ${layer} ${name} ${JSON.stringify(value)}`),
      setLayoutProperty: (layer: string, name: string) => calls.push(`layout ${layer} ${name}`),
      setLight: () => calls.push('light'),
      getSource: (id: string) => ({ setData: (d: unknown) => ((data[id] = d), calls.push(`data ${id}`)) }),
    };
  };

  it('changes only what the new theme changes', () => {
    const before = buildStyle(floor, defaultTheme, false);
    const after = buildStyle(floor, resolveTheme({ route: { color: '#ff00aa' } }), false);
    const map = fakeMap();
    expect(restyle(map, before, after)).toBe(1);
    expect(map.calls).toEqual(['paint route-line line-color "#ff00aa"']);
  });

  it('updates room colours, light and dash shape, never the route data or which dash frame shows', () => {
    const before = buildStyle(floor, defaultTheme, true);
    const after = buildStyle(
      floor,
      resolveTheme({ rooms: { types: { lab: { fill: '#000000' } } }, map: { light: { intensity: 0.9 } }, route: { flowDash: [2, 2] } }),
      true,
    );
    const map = fakeMap();
    restyle(map, before, after);
    expect(map.calls).toContain(`data ${SOURCES.rooms}`);
    expect(map.calls).toContain('light');
    expect(map.calls.some((c) => c === `data ${SOURCES.route}` || c.includes('line-opacity'))).toBe(false);
    expect(map.calls).toContain(`paint ${flowLayerId(1)} line-dasharray ${JSON.stringify(flowDashFrames([2, 2])[1])}`);
  });

  it('the same theme changes nothing', () => {
    const map = fakeMap();
    expect(restyle(map, buildStyle(floor, defaultTheme, false), buildStyle(floor, defaultTheme, false))).toBe(0);
  });
});
