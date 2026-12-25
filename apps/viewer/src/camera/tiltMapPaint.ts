// tiltMapPaint.ts — draws the tilt-down mini map on a 2D canvas: floor, rooms, walls, labels, the way walked and
// the way ahead, the next turn with its distance, the destination (or its direction at the rim) and you with your
// facing cone. All looks come from the theme; all positions from core's tiltMap maths. Shapes are prepared once
// per floor (Path2D in map meters), so a frame only sets one transform.
import {
  contrastRatio,
  declutterLabels,
  decorLook,
  decorMapLabel,
  decorPolygon,
  floorSlab,
  onTiltMap,
  pointAtDistance,
  polygonCenter,
  roomMapLabel,
  roomStyle,
  tiltMapLook,
  tiltMapMatrix,
  tiltMapPlace,
  tiltMapTarget,
  tiltMapTurn,
  tiltMapView,
  trackPartsOnFloor,
  wallPieces,
  withAlpha,
  type Campus,
  type LabelBox,
  type Point,
  type RouteTrack,
  type Theme,
} from '@campus-nav/core';

interface Shape {
  path: Path2D;
  fill: string;
  outline: string;
  outlinePx: number;
  opacity: number;
}

export interface TiltMapScene {
  floorId: string;
  shapes: Shape[];
  walls: Path2D;
  walkways: Path2D | null; // outdoors: the paths between buildings
  labels: Array<{ id: string; at: Point; text: string; priority: number; width: number }>;
}

function shapePath(points: Point[]): Path2D {
  const p = new Path2D();
  points.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y)));
  p.closePath();
  return p;
}

const labelFont = (theme: Theme) => `${theme.labels.fontWeight} ${theme.labels.fontSizePx}px ${theme.labels.fontFamily}`;

/** Everything on one floor that doesn't change while you walk. */
export function prepareTiltMap(ctx: CanvasRenderingContext2D, campus: Campus, floorId: string, theme: Theme): TiltMapScene {
  const floor = campus.floors.get(floorId);
  const outdoor = !!campus.info.get(floorId)?.outdoor;
  const scene: TiltMapScene = { floorId, shapes: [], walls: new Path2D(), walkways: null, labels: [] };
  if (!floor) return scene;
  ctx.font = labelFont(theme);
  const label = (id: string, at: Point, text: string, priority: number) => text && scene.labels.push({ id, at, text, priority, width: ctx.measureText(text).width });
  const slab = floorSlab(campus, floorId, theme.map.floorMarginM);
  if (slab.length) scene.shapes.push({ path: shapePath(slab), fill: outdoor ? theme.outdoor.ground : theme.map.floor, outline: theme.map.floorOutline, outlinePx: outdoor ? 0 : 1.5, opacity: 1 });
  const decor = (layer: 'under' | 'over') => {
    for (const d of floor.decor) {
      if (d.layer !== layer) continue;
      const outline = decorPolygon(d.shape);
      if (outline.length < 3) continue;
      const look = decorLook(theme, d);
      scene.shapes.push({ path: shapePath(outline), fill: look.fill, outline: look.outline, outlinePx: look.outlineWidthPx, opacity: look.opacity });
      label(d.id, polygonCenter(outline), decorMapLabel(theme, d), 1);
    }
  };
  decor('under');
  if (outdoor) {
    scene.walkways = new Path2D();
    const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
    for (const e of floor.edges) {
      const a = nodes.get(e.from);
      const b = nodes.get(e.to);
      if (!a || !b) continue;
      scene.walkways.moveTo(a.x, a.y);
      scene.walkways.lineTo(b.x, b.y);
    }
    for (const b of campus.manifest.buildings) {
      const outline = campus.outlines.get(b.id);
      if (!outline) continue;
      scene.shapes.push({ path: shapePath(outline), fill: theme.outdoor.building, outline: theme.outdoor.buildingOutline, outlinePx: 1.5, opacity: 1 });
      label(b.id, polygonCenter(outline), b.name, 3);
    }
  }
  for (const r of floor.rooms) {
    const s = roomStyle(theme, r.type);
    scene.shapes.push({ path: shapePath(r.polygon), fill: s.fill, outline: s.outline, outlinePx: theme.rooms.outlineWidthPx, opacity: theme.rooms.fillOpacity });
    label(r.id, polygonCenter(r.polygon), roomMapLabel(theme, r), 2);
  }
  decor('over');
  for (const [a, b] of wallPieces(floor)) {
    scene.walls.moveTo(a.x, a.y);
    scene.walls.lineTo(b.x, b.y);
  }
  return scene;
}

export interface TiltMapMoment {
  track: RouteTrack;
  distance: number;
  headingDeg: number; // smoothed
  draw: number; // 0…1: how much of the way ahead has drawn itself in
  pulse: number | null; // 0…1 while the marker pulses once
  dtS: number;
}

/** Labels ease in and out instead of popping when the map turns (kept between frames). */
export type LabelFades = Map<string, { alpha: number; on: boolean }>;

/** Draws one frame. Returns true while labels are still fading (draw again even if nothing moves). */
export function paintTiltMap(ctx: CanvasRenderingContext2D, size: number, dpr: number, scene: TiltMapScene, theme: Theme, m: TiltMapMoment, fades: LabelFades): boolean {
  const look = tiltMapLook(theme);
  const here = pointAtDistance(m.track, m.distance);
  const v = tiltMapView(here, m.headingDeg, size, look.radiusM, look.markerY);
  const [a, b, c, d, e, f] = tiltMapMatrix(v);
  const mapSpace = () => ctx.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, e * dpr, f * dpr);
  const cardSpace = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const px = 1 / v.pxPerM; // one screen pixel in map meters
  cardSpace();
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(v.centre.x, v.centre.y, v.radiusPx, 0, Math.PI * 2);
  ctx.clip();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Floor, rooms, walls.
  mapSpace();
  const stroke = (path: Path2D, color: string, widthPx: number) => {
    if (widthPx <= 0) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = widthPx * px;
    ctx.stroke(path);
  };
  scene.shapes.forEach((s, i) => {
    if (i === 1 && scene.walkways) {
      stroke(scene.walkways, theme.outdoor.pathOutline, theme.outdoor.pathWidthPx + 2);
      stroke(scene.walkways, theme.outdoor.path, theme.outdoor.pathWidthPx);
    }
    ctx.globalAlpha = s.opacity * look.roomOpacity;
    ctx.fillStyle = s.fill;
    ctx.fill(s.path);
    stroke(s.path, s.outline, s.outlinePx);
  });
  ctx.globalAlpha = 1;
  stroke(scene.walls, theme.walls.color, theme.walls.width2dPx);

  // The way walked (faded) and the way ahead (drawing itself in at first).
  const line = (parts: Point[][], alpha: number) => {
    const p = new Path2D();
    for (const part of parts) part.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y)));
    ctx.globalAlpha = alpha;
    stroke(p, look.routeCasingColor, look.routeWidthPx + Math.max(3, theme.route.casingWidthPx - theme.route.widthPx));
    stroke(p, look.routeColor, look.routeWidthPx);
    ctx.globalAlpha = 1;
  };
  const inView = look.radiusM * 2.2;
  const doneFrom = Math.max(0, m.distance - inView);
  if (m.distance > 0.05) line(trackPartsOnFloor(m.track, scene.floorId, doneFrom, m.distance), look.doneOpacity);
  const until = m.draw >= 1 ? m.track.length : Math.min(m.track.length, m.distance + inView * m.draw);
  if (until > m.distance + 0.05) line(trackPartsOnFloor(m.track, scene.floorId, m.distance, until), 1);

  // What gets a mark, and the labels that fit round the marks.
  cardSpace();
  const text = theme.labels.fontSizePx;
  const target = tiltMapTarget(m.track, m.distance);
  const turn = tiltMapTurn(m.track, m.distance);
  const chip = text + 5; // radius of the round marks
  const turnAt = turn && turn.meters > 0.7 ? tiltMapPlace(v, turn.point, chip + 6) : null;
  const targetAt = target.meters > 1 ? tiltMapPlace(v, target.point, chip + 6) : null;
  // The corner's mark sits beside the line, on the outside of the bend, so the line stays readable.
  let turnBadge: Point | null = null;
  if (turn && turnAt && !turnAt.off) {
    const out = ((turn.outDeg - m.headingDeg) * Math.PI) / 180;
    const back = { x: -Math.sin(out), y: Math.cos(out) };
    const push = chip + look.routeWidthPx / 2 + 5;
    turnBadge = keepInside({ x: turnAt.at.x + back.x * push, y: turnAt.at.y + back.y * push }, v.centre, v.radiusPx - chip - 6);
  }
  const boxes: LabelBox[] = [{ id: '#me', x: v.me.x, y: v.me.y, width: look.dotSizePx * 1.8, height: look.dotSizePx * 1.8, priority: 100 }];
  if (turnBadge) boxes.push({ id: '#turn', x: turnBadge.x, y: turnBadge.y + chip * 0.6, width: chip * 2.8, height: chip * 3.4, priority: 99 });
  if (targetAt) boxes.push({ id: '#target', x: targetAt.at.x, y: targetAt.at.y, width: chip * 2.4, height: chip * 3.4, priority: 98 });
  const near = scene.labels
    .map((l) => ({ l, at: onTiltMap(v, l.at) }))
    .filter(({ l, at }) => Math.hypot(Math.abs(at.x - v.centre.x) + l.width / 2, at.y - v.centre.y) < v.radiusPx - 8);
  for (const { l, at } of near) boxes.push({ id: l.id, x: at.x, y: at.y, width: l.width, height: text * 1.25, priority: l.priority + (fades.get(l.id)?.on ? 0.5 : 0) });
  const shown = declutterLabels(boxes, theme.labels.paddingPx / 2);
  ctx.font = labelFont(theme);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = theme.fading.transitionMs > 0 ? (m.dtS * 1000) / theme.fading.transitionMs : 1;
  const seen = new Set<string>();
  let fading = false;
  for (const { l, at } of near) {
    seen.add(l.id);
    const on = shown.has(l.id);
    const fade = fades.get(l.id) ?? { alpha: on ? 1 : 0, on };
    fade.on = on;
    fade.alpha = Math.max(0, Math.min(1, fade.alpha + (on ? step : -step)));
    fades.set(l.id, fade);
    fading ||= fade.alpha !== (on ? 1 : 0);
    if (fade.alpha <= 0) continue;
    ctx.globalAlpha = fade.alpha;
    haloText(ctx, theme, l.text, at.x, at.y);
  }
  for (const id of [...fades.keys()]) if (!seen.has(id)) fades.delete(id);
  ctx.globalAlpha = 1;

  // The rim melts into the glass.
  ctx.globalCompositeOperation = 'destination-out';
  const rim = ctx.createRadialGradient(v.centre.x, v.centre.y, v.radiusPx * 0.84, v.centre.x, v.centre.y, v.radiusPx);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(1, 'rgba(0,0,0,0.75)');
  ctx.fillStyle = rim;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();

  cardSpace();
  if (targetAt) {
    const color = target.kind === 'destination' ? theme.route.destinationColor : look.turnColor;
    if (targetAt.off) rimPointer(ctx, theme, v.centre, targetAt, chip, color, target.kind, target.meters);
    else if (target.kind === 'destination') pin(ctx, theme, targetAt.at, chip);
    else badge(ctx, theme, targetAt.at, chip, color, (r) => (target.kind === 'entrance' ? doorway(ctx, r) : stairs(ctx, r)), `${Math.round(target.meters)} m`);
  }
  if (turn && turnBadge) badge(ctx, theme, turnBadge, chip, look.turnColor, (r) => turnArrow(ctx, r, turn.outDeg - m.headingDeg), `${Math.max(1, Math.round(turn.meters))} m`);
  marker(ctx, theme, v.me, look, m.pulse);
  return fading;
}

/** Pulls a point back inside a circle (marks near the rim). */
function keepInside(p: Point, centre: Point, r: number): Point {
  const dx = p.x - centre.x;
  const dy = p.y - centre.y;
  const len = Math.hypot(dx, dy);
  return len <= r ? p : { x: centre.x + (dx / len) * r, y: centre.y + (dy / len) * r };
}

/** Black or white, whichever reads better on a colour. */
const inkOn = (color: string) => (contrastRatio('#ffffff', color) >= contrastRatio('#000000', color) ? '#ffffff' : '#000000');

function haloText(ctx: CanvasRenderingContext2D, theme: Theme, text: string, x: number, y: number): void {
  if (theme.labels.haloWidthPx > 0) {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = theme.labels.haloColor;
    ctx.lineWidth = theme.labels.haloWidthPx * 1.6;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = theme.labels.color;
  ctx.fillText(text, x, y);
}

function disc(ctx: CanvasRenderingContext2D, at: Point, r: number, fill: string, ring: string, ringPx: number): void {
  ctx.beginPath();
  ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = ring;
  ctx.lineWidth = ringPx;
  ctx.stroke();
}

/** A round mark with a drawing in it and its distance underneath. */
function badge(ctx: CanvasRenderingContext2D, theme: Theme, at: Point, r: number, color: string, draw: (r: number) => void, below: string): void {
  disc(ctx, at, r, color, theme.route.destinationStroke, 2);
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.strokeStyle = ctx.fillStyle = inkOn(color);
  draw(r);
  ctx.restore();
  distanceLabel(ctx, theme, below, at.x, at.y + r + theme.labels.fontSizePx * 0.75);
}

function distanceLabel(ctx: CanvasRenderingContext2D, theme: Theme, text: string, x: number, y: number): void {
  ctx.font = labelFont(theme);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  haloText(ctx, theme, text, x, y);
}

/** An arrow the way the route goes on after the corner (0 = up the card). */
function turnArrow(ctx: CanvasRenderingContext2D, r: number, deg: number): void {
  ctx.rotate((deg * Math.PI) / 180);
  ctx.lineWidth = r * 0.24;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, r * 0.52);
  ctx.lineTo(0, -r * 0.5);
  ctx.moveTo(-r * 0.4, -r * 0.1);
  ctx.lineTo(0, -r * 0.52);
  ctx.lineTo(r * 0.4, -r * 0.1);
  ctx.stroke();
}

function stairs(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.lineWidth = r * 0.2;
  ctx.lineCap = ctx.lineJoin = 'round';
  const s = r * 0.36;
  ctx.beginPath();
  ctx.moveTo(-s * 1.5, s * 1.3);
  for (let i = 0; i < 3; i++) {
    ctx.lineTo(-s * 1.5 + s * i, s * 1.3 - s * (i + 0.85));
    ctx.lineTo(-s * 1.5 + s * (i + 1), s * 1.3 - s * (i + 0.85));
  }
  ctx.stroke();
}

function doorway(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.lineWidth = r * 0.18;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-r * 0.55, r * 0.5);
  ctx.lineTo(r * 0.55, r * 0.5);
  ctx.moveTo(-r * 0.32, r * 0.5);
  ctx.lineTo(-r * 0.32, -r * 0.55);
  ctx.lineTo(r * 0.32, -r * 0.55);
  ctx.lineTo(r * 0.32, r * 0.5);
  ctx.stroke();
}

/** The destination: a drop-shaped pin whose tip is the place. */
function pin(ctx: CanvasRenderingContext2D, theme: Theme, at: Point, r: number): void {
  const R = r * 0.85;
  const cy = at.y - R * 1.75;
  ctx.beginPath();
  ctx.arc(at.x, cy, R, Math.PI * 0.85, Math.PI * 0.15);
  ctx.quadraticCurveTo(at.x + R * 0.55, cy + R * 0.95, at.x, at.y);
  ctx.quadraticCurveTo(at.x - R * 0.55, cy + R * 0.95, at.x + R * Math.cos(Math.PI * 0.85), cy + R * Math.sin(Math.PI * 0.85));
  ctx.closePath();
  ctx.fillStyle = theme.route.destinationColor;
  ctx.fill();
  ctx.strokeStyle = theme.route.destinationStroke;
  ctx.lineWidth = 2;
  ctx.stroke();
  disc(ctx, { x: at.x, y: cy }, R * 0.36, theme.route.destinationStroke, theme.route.destinationStroke, 0.5);
}

/** Off the card: a mark at the rim with a point towards the place, and how far it is. */
function rimPointer(ctx: CanvasRenderingContext2D, theme: Theme, centre: Point, place: { at: Point; angleDeg: number }, r: number, color: string, kind: string, meters: number): void {
  const { at, angleDeg } = place;
  const g = r * 0.8;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.beginPath();
  ctx.arc(0, 0, g, -Math.PI * 0.22, Math.PI * 1.22);
  ctx.lineTo(0, -g * 1.65);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = theme.route.destinationStroke;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.rotate((-angleDeg * Math.PI) / 180);
  ctx.strokeStyle = ctx.fillStyle = inkOn(color);
  if (kind === 'destination') {
    ctx.beginPath();
    ctx.arc(0, 0, g * 0.34, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'entrance') doorway(ctx, g);
  else stairs(ctx, g);
  ctx.restore();
  // The distance, on the card's side of the mark.
  const len = Math.hypot(centre.x - at.x, centre.y - at.y) || 1;
  const gap = g + theme.labels.fontSizePx * 1.35;
  distanceLabel(ctx, theme, `${Math.round(meters)} m`, at.x + ((centre.x - at.x) / len) * gap, at.y + ((centre.y - at.y) / len) * gap);
}

/** You: a dot with its ring, the way you face as a soft cone (always up), and one pulse when the map appears. */
function marker(ctx: CanvasRenderingContext2D, theme: Theme, at: Point, look: Theme['tiltMap'], pulse: number | null): void {
  const mk = theme.marker;
  const r = look.dotSizePx / 2;
  if (pulse !== null) {
    ctx.beginPath();
    ctx.arc(at.x, at.y, r + pulse * r * 3.2, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(mk.color, 0.45 * (1 - pulse) ** 1.5);
    ctx.fill();
  }
  const half = ((mk.coneAngleDeg / 2) * Math.PI) / 180;
  const cone = ctx.createRadialGradient(at.x, at.y, r * 0.6, at.x, at.y, look.coneSizePx);
  cone.addColorStop(0, withAlpha(mk.coneColor, Math.min(1, mk.coneOpacity * 1.6)));
  cone.addColorStop(1, withAlpha(mk.coneColor, 0));
  ctx.beginPath();
  ctx.moveTo(at.x, at.y);
  ctx.arc(at.x, at.y, look.coneSizePx, -Math.PI / 2 - half, -Math.PI / 2 + half);
  ctx.closePath();
  ctx.fillStyle = cone;
  ctx.fill();
  disc(ctx, at, r, mk.color, mk.ringColor, mk.ringWidthPx);
}
