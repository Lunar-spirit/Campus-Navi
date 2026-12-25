// Xray.tsx — the building X-ray (More → X-ray view): every floor of the route above each other, the walls peeled
// away. Drag or use the arrow keys to turn it. The floors are also listed in words.
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildStack, easeInOut, fitStack, floorName, projectStack, routeFloors, STOREY_M, levelZ, type Campus, type RouteTrack, type StackView, type Theme } from '@campus-nav/core';
import Dialog from '../components/Dialog';
import { secondaryButton } from '../components/Sheet';
import { paintStack, stackContext } from './stackPaint';

const PEEL_MS = 1400;
const DRAG_DEG_PER_PX = 0.5;
const KEY_DEG = 15;

export default function Xray({ campus, theme, track, destinationName, reducedMotion, onClose }: { campus: Campus; theme: Theme; track: RouteTrack; destinationName: string; reducedMotion: boolean; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const yaw = useRef(30);
  const touched = useRef(false);
  const redraw = useRef(() => {});
  const [walls, setWalls] = useState(false);
  const wallsRef = useRef(walls);
  wallsRef.current = walls;
  const floors = useMemo(() => routeFloors(track), [track]);
  const stack = useMemo(() => buildStack(campus, theme, floors, track), [campus, theme, track, floors]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const { stackGapM, stackTiltDeg, heroTurnDegPerS } = theme.effects;
    let peeled = reducedMotion ? 1 : 0;
    let last = performance.now();
    let raf = 0;
    const draw = (dt: number) => {
      const goal = wallsRef.current ? 0 : 1;
      peeled = reducedMotion ? goal : goal > peeled ? Math.min(goal, peeled + (dt * 1000) / PEEL_MS) : Math.max(goal, peeled - (dt * 1000) / PEEL_MS);
      if (!reducedMotion && !touched.current) yaw.current += heroTurnDegPerS * 2 * dt;
      const e = easeInOut(peeled);
      const box = { width: canvas.clientWidth, height: canvas.clientHeight };
      const v: StackView = { yawDeg: yaw.current, tiltDeg: stackTiltDeg, scale: fitStack(stack, box, stackTiltDeg, stackGapM, 28), x: box.width / 2, y: box.height / 2, gapM: STOREY_M + (stackGapM - STOREY_M) * e };
      const ctx = stackContext(canvas);
      if (!ctx) return;
      ctx.clearRect(0, 0, box.width, box.height);
      paintStack(ctx, stack, v, theme, { walls: 1 - e, floorAlpha: () => 1 - 0.15 * e, labels: e > 0.5 });
      const end = stack.route.at(-1);
      if (end) {
        const q = projectStack(stack, v, end, levelZ(stack, v, end.level));
        ctx.beginPath();
        ctx.arc(q.x, q.y, theme.route.destinationRadiusPx, 0, 2 * Math.PI);
        ctx.fillStyle = theme.route.destinationColor;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = theme.route.destinationStroke;
        ctx.stroke();
      }
    };
    redraw.current = () => draw(0);
    const tick = (now: number) => {
      draw(Math.min(0.1, (now - last) / 1000));
      last = now;
      raf = requestAnimationFrame(tick);
    };
    if (reducedMotion) draw(0);
    else raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stack, theme, reducedMotion]);
  useEffect(() => redraw.current(), [walls]);

  const turn = (deg: number) => {
    touched.current = true;
    yaw.current += deg;
    redraw.current();
  };
  const from = useRef<number | null>(null);
  return (
    <Dialog title="X-ray view" onClose={onClose} testId="xray">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="img"
        aria-label={`The route through ${floors.length} floors, seen without walls. Arrow keys turn it.`}
        className="h-[46dvh] w-full cursor-grab touch-none rounded-[var(--ui-button-radius)] bg-[var(--map-background)]"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          from.current = e.clientX;
        }}
        onPointerMove={(e) => {
          if (from.current === null) return;
          turn((e.clientX - from.current) * DRAG_DEG_PER_PX);
          from.current = e.clientX;
        }}
        onPointerUp={() => (from.current = null)}
        onPointerCancel={() => (from.current = null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          e.stopPropagation();
          turn(e.key === 'ArrowLeft' ? -KEY_DEG : KEY_DEG);
        }}
      />
      <div className="mt-[var(--gap)] flex items-start justify-between gap-3">
        <ol className="grid gap-1 text-sm" aria-label="Floors on the way">
          {floors.map((id, i) => (
            <li key={id}>
              <span className="font-semibold">{i + 1}.</span> {floorName(campus, id)}
              {i === floors.length - 1 && <span className="text-[var(--ui-muted)]"> · {destinationName}</span>}
            </li>
          ))}
        </ol>
        <button type="button" aria-pressed={walls} className={`${secondaryButton} shrink-0 text-sm`} onClick={() => setWalls((w) => !w)}>
          {walls ? 'Hide walls' : 'Show walls'}
        </button>
      </div>
    </Dialog>
  );
}
