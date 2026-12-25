// stackPaint.ts — paints a floor stack (core stack.ts) on a plain 2D canvas: slabs, rooms with or without their
// walls, the route on every floor and the dot. Colours come from the theme.
import { frontEdges, levelZ, mixColors, paintOrder, projectStack, withAlpha, type Point, type Stack, type StackView, type Theme } from '@campus-nav/core';

export interface StackPicture {
  walls: number; // 1 = rooms at their height, 0 = walls peeled away
  floorAlpha: (floorId: string) => number;
  dot?: { at: Point; z: number } | null; // z in meters above the middle of the stack
  labels?: boolean;
}

/** Makes the canvas as sharp as the screen (at most 2×) and returns its context, in CSS pixels. */
export function stackContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(canvas.clientWidth * dpr), Math.round(canvas.clientHeight * dpr)];
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function paintStack(ctx: CanvasRenderingContext2D, stack: Stack, v: StackView, theme: Theme, pic: StackPicture): void {
  const path = (ring: Point[], z: number, close = true) => {
    ctx.beginPath();
    ring.forEach((p, i) => {
      const q = projectStack(stack, v, p, z);
      if (i) ctx.lineTo(q.x, q.y);
      else ctx.moveTo(q.x, q.y);
    });
    if (close) ctx.closePath();
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const f of stack.floors) {
    const alpha = pic.floorAlpha(f.floorId);
    if (alpha <= 0) continue;
    const z = levelZ(stack, v, f.level);
    ctx.globalAlpha = alpha;
    path(f.slab, z);
    ctx.save();
    ctx.shadowColor = withAlpha(theme.labels.color, 0.25);
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = theme.map.floor;
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = theme.map.floorOutline;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    for (const r of paintOrder(stack, v, f.rooms)) {
      const top = z + r.heightM * pic.walls;
      if (pic.walls > 0.02)
        for (const [a, b] of frontEdges(stack, v, r.ring)) {
          ctx.beginPath();
          for (const [p, h, first] of [[a, z, true], [b, z, false], [b, top, false], [a, top, false]] as Array<[Point, number, boolean]>) {
            const q = projectStack(stack, v, p, h);
            if (first) ctx.moveTo(q.x, q.y);
            else ctx.lineTo(q.x, q.y);
          }
          ctx.closePath();
          ctx.fillStyle = mixColors(r.fill, r.outline, 0.35);
          ctx.fill();
        }
      path(r.ring, top);
      ctx.fillStyle = r.fill;
      ctx.fill();
      ctx.strokeStyle = r.outline;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // The route on this floor; the climb to the next one is drawn with the lower floor.
    const width = Math.max(3, theme.route.widthPx * 0.6);
    const line = (from: number, to: number, color: string, w: number) => {
      const [a, b] = [stack.route[from], stack.route[to]];
      const p = projectStack(stack, v, a, levelZ(stack, v, a.level));
      const q = projectStack(stack, v, b, levelZ(stack, v, b.level));
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.stroke();
    };
    for (const [color, w] of [[theme.route.casingColor, width + 3], [theme.route.color, width]] as Array<[string, number]>)
      for (let i = 0; i < stack.route.length - 1; i++) if (Math.min(stack.route[i].level, stack.route[i + 1].level) === f.level) line(i, i + 1, color, w);
    if (pic.labels) {
      const left = f.slab.map((p) => projectStack(stack, v, p, z)).reduce((a, b) => (b.y > a.y ? b : a));
      ctx.font = `700 14px ${theme.ui.fontFamily}`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = theme.labels.haloColor;
      ctx.fillStyle = theme.labels.color;
      ctx.strokeText(f.name, left.x, left.y + 18);
      ctx.fillText(f.name, left.x, left.y + 18);
    }
  }
  ctx.globalAlpha = 1;
  if (pic.dot) {
    const q = projectStack(stack, v, pic.dot.at, pic.dot.z);
    ctx.beginPath();
    ctx.arc(q.x, q.y, theme.marker.dotSizePx / 2, 0, 2 * Math.PI);
    ctx.fillStyle = theme.marker.color;
    ctx.fill();
    ctx.lineWidth = theme.marker.ringWidthPx;
    ctx.strokeStyle = theme.marker.ringColor;
    ctx.stroke();
  }
}
