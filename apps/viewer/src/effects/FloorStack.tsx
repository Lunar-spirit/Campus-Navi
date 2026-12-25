// FloorStack.tsx — changing floors: over the map, the floors separate, the dot climbs the stairs, and they close
// on the new floor. A tap skips it. Never shown with reduced motion.
import { useEffect, useMemo, useRef } from 'react';
import { buildStack, changePath, fitStack, floorChangeFrame, floorsBetween, levelZ, STOREY_M, type Campus, type RouteTrack, type StackView, type Theme } from '@campus-nav/core';
import { paintStack, stackContext } from './stackPaint';

interface Props {
  campus: Campus;
  theme: Theme;
  track: RouteTrack;
  from: string;
  to: string;
  bearingDeg: number; // the map's direction, so the floors open the way the map lies
  cover: { left: number; bottom: number }; // what the sheet covers
  onDone: () => void;
}

export default function FloorStack({ campus, theme, track, from, to, bearingDeg, cover, onDone }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const stack = useMemo(() => buildStack(campus, theme, floorsBetween(campus, from, to), track), [campus, theme, track, from, to]);
  const change = useMemo(() => changePath(track, from, to), [track, from, to]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const { stackMs, stackGapM, stackTiltDeg } = theme.effects;
    const level = (id: string) => stack.floors.find((f) => f.floorId === id)?.level ?? 0;
    const box = { width: canvas.clientWidth, height: canvas.clientHeight };
    const scale = fitStack(stack, box, stackTiltDeg, stackGapM, 16);
    const startedAt = performance.now();
    let raf = 0;
    const draw = (now: number) => {
      const t = Math.min(1, (now - startedAt) / stackMs);
      const f = floorChangeFrame(t);
      const v: StackView = { yawDeg: bearingDeg + 24 * f.open, tiltDeg: stackTiltDeg, scale, x: box.width / 2, y: box.height / 2, gapM: STOREY_M + (stackGapM - STOREY_M) * f.open };
      const ctx = stackContext(canvas);
      if (ctx) {
        ctx.clearRect(0, 0, box.width, box.height);
        const [z0, z1] = [levelZ(stack, v, level(from)), levelZ(stack, v, level(to))];
        paintStack(ctx, stack, v, theme, {
          walls: 0.5,
          floorAlpha: (id) => (id === to ? 1 : f.old),
          labels: f.open > 0.6,
          dot: change && { at: { x: change.at.x + (change.land.x - change.at.x) * f.climb, y: change.at.y + (change.land.y - change.at.y) * f.climb }, z: z0 + (z1 - z0) * f.climb },
        });
      }
      boxRef.current!.style.opacity = String(f.veil);
      if (t >= 1) return done.current();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={boxRef} className="absolute right-0 top-0 z-[1050] bg-[var(--map-background)]" style={{ left: cover.left, bottom: cover.bottom, opacity: 0 }} onPointerDown={() => done.current()} aria-hidden data-testid="floor-stack">
      <canvas ref={canvasRef} className="h-full w-full" />
    </div>
  );
}
