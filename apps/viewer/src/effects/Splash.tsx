// Splash.tsx — the campus's initials form from the lines of its map. A tap, a key or Skip ends it at once.
import { useEffect, useMemo, useRef } from 'react';
import { easeInOut, logoLines, mapLines, splashLines, type Line } from '@campus-nav/core';
import { campus } from '../data/floor';
import { currentLook } from '../theme/useTheme';

const VIEW = 1000;
const MAP_LINES = 70;
const FADE_MS = 260;

export default function Splash({ onDone }: { onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGGElement>(null);
  const name = campus.manifest.name;
  const lines = useMemo(() => splashLines(mapLines(campus, campus.order[0], MAP_LINES), logoLines(name)), [name]);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const ms = currentLook().effects.splashMs;
    const els = [...svg.current!.children] as SVGLineElement[];
    let startedAt = 0;
    let raf = 0;
    const middle: Line = [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }];
    const tick = (now: number) => {
      startedAt ||= now;
      const t = (now - startedAt) / ms;
      els.forEach((el, i) => {
        const { from, to } = lines[i];
        // Each line sets off a little later than the one before it.
        const k = easeInOut((t - 0.15 - 0.2 * (i / els.length)) / 0.5);
        const [a, b] = [from ?? middle, to ?? from!];
        const at = (n: 0 | 1, c: 'x' | 'y') => String(Math.round((a[n][c] + (b[n][c] - a[n][c]) * k) * VIEW * 10) / 10);
        el.setAttribute('x1', at(0, 'x'));
        el.setAttribute('y1', at(0, 'y'));
        el.setAttribute('x2', at(1, 'x'));
        el.setAttribute('y2', at(1, 'y'));
        el.style.opacity = String(Math.min(1, t / 0.12) * (to ? 0.35 + 0.65 * k : 0.35 * (1 - k)));
        el.style.strokeWidth = String(4 + (to ? 18 * k : 0));
      });
      if (t < 1) raf = requestAnimationFrame(tick);
      else leave();
    };
    let left = false;
    let timer = 0;
    const leave = () => {
      if (left) return;
      left = true;
      cancelAnimationFrame(raf);
      box.current?.style.setProperty('opacity', '0');
      timer = window.setTimeout(() => done.current(), FADE_MS);
    };
    raf = requestAnimationFrame(tick);
    window.addEventListener('keydown', leave);
    const el = box.current!;
    el.addEventListener('pointerdown', leave);
    el.addEventListener('click', leave); // the Skip button, also from a screen reader
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener('keydown', leave);
      el.removeEventListener('pointerdown', leave);
      el.removeEventListener('click', leave);
    };
  }, [lines]);
  return (
    <div ref={box} className="fixed inset-0 z-[4000] grid place-content-center justify-items-center gap-4 bg-[var(--ui-sheet)] text-[var(--ui-text)]" style={{ transition: `opacity ${FADE_MS}ms ease` }} data-testid="splash">
      <svg viewBox={`0 0 ${VIEW} ${VIEW}`} className="w-[min(72vw,44dvh)] text-[var(--ui-primary)]" aria-hidden>
        <g ref={svg} stroke="currentColor" strokeLinecap="round">
          {lines.map((_, i) => (
            <line key={i} opacity="0" />
          ))}
        </g>
      </svg>
      <p className="px-6 text-center text-xl font-bold">{name}</p>
      <button type="button" className="absolute right-3 top-3 min-h-11 rounded-full px-4 text-sm font-semibold text-[var(--ui-muted)]">
        Skip
      </button>
    </div>
  );
}
