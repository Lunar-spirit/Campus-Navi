// TiltMap.tsx — the mini map that rises from the floor when the phone points down (Camera guide and AR), on
// a frosted, dimmed camera picture. One animation number runs 0 → 1 (unfold) and back (raise the phone); it is
// reported every frame so the path, arrows and pill can sink and fade out in step. Nothing here moves the
// position: the engine keeps getting it from the sensors or AR, and this only draws it.
import { useEffect, useRef } from 'react';
import { lerpAngleDeg, pointAtDistance, tiltMapLook, unfoldFrame, withAlpha, type Campus, type RouteTrack, type Theme } from '@campus-nav/core';
import type { NavEngine } from '../nav/useNavEngine';
import { getDisplay } from '../data/display';
import { paintTiltMap, prepareTiltMap, type LabelFades, type TiltMapScene } from './tiltMapPaint';

export interface TiltMapProps {
  track: RouteTrack;
  engine: NavEngine;
  campus: Campus;
  theme: Theme;
  heading: () => number | null;
  shown: boolean;
  /** Changes when another view takes over (AR ↔ Camera guide): jump to the end instead of animating. */
  cut?: unknown;
  reducedMotion: boolean;
  /** Under the map: "Turn right in 6 m" and where you're going. */
  caption: string;
  destinationName: string;
  /** Every frame while it moves: how much of the path shows (1 = all) and how far it has sunk (0…1). */
  onFrame: (path: number, sink: number) => void;
  /** AR: the browser may pause window frames, so frames come from the AR session. Returns "stop". */
  frames?: (tick: (nowMs: number) => void) => () => void;
}

const windowFrames = (tick: (nowMs: number) => void) => {
  let raf = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    tick(now);
  };
  raf = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(raf);
};

export default function TiltMap(p: TiltMapProps) {
  const { track, engine, campus, theme, shown, reducedMotion } = p;
  const look = tiltMapLook(theme);
  const root = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const s = useRef({ t: shown ? 1 : 0, last: null as number | null, drawnMs: shown ? Infinity : 0, heading: null as number | null, applied: -1 });
  const wanted = useRef(shown);
  wanted.current = shown;
  const props = useRef(p);
  props.current = p;

  // Another view took over: be where it was, without playing the animation.
  const lastCut = useRef(p.cut);
  if (lastCut.current !== p.cut) {
    lastCut.current = p.cut;
    s.current.t = shown ? 1 : 0;
    s.current.drawnMs = Infinity;
  }

  // A light tap when it comes up.
  const wasShown = useRef(shown);
  useEffect(() => {
    if (shown && !wasShown.current && theme.tiltMap.vibrateMs > 0 && getDisplay().tiltVibrate) navigator.vibrate?.(theme.tiltMap.vibrateMs);
    wasShown.current = shown;
  }, [shown, theme]);

  useEffect(() => {
    const st = s.current;
    const cfg = theme.tiltMap;
    const fades: LabelFades = new Map();
    let scene: TiltMapScene | null = null;
    let painted = ''; // what the last frame showed: standing still draws nothing new
    st.applied = -1;
    const tick = (now: number) => {
      const dt = st.last === null ? 0 : Math.min(250, Math.max(0, now - st.last));
      st.last = now;
      const target = wanted.current ? 1 : 0;
      if (st.t === 0 && target === 0 && st.applied === 0) return; // away: nothing to do
      const ms = reducedMotion ? cfg.fadeMs : cfg.unfoldMs;
      const by = ms > 0 ? dt / ms : 1;
      st.t = target > st.t ? Math.min(1, st.t + by) : Math.max(target, st.t - by);
      if (st.t === 0) {
        st.drawnMs = 0;
        st.heading = null;
      }
      if (st.t !== st.applied) {
        st.applied = st.t;
        const f = unfoldFrame(st.t, cfg.unfoldFromDeg, reducedMotion);
        if (root.current) {
          root.current.style.visibility = st.t > 0 ? 'visible' : 'hidden';
          root.current.dataset.t = st.t.toFixed(3);
        }
        if (dim.current) dim.current.style.opacity = String(f.dim);
        if (card.current) {
          card.current.style.opacity = String(f.opacity);
          card.current.style.transform = f.tiltDeg || f.drop ? `translateY(${(f.drop * 34).toFixed(2)}vh) rotateX(${f.tiltDeg.toFixed(2)}deg) scale(${f.scale.toFixed(3)})` : 'none';
        }
        if (caption.current) caption.current.style.opacity = String(Math.max(0, (f.dim - 0.85) / 0.15));
        props.current.onFrame(f.path, f.sink);
      }
      const c = canvas.current;
      if (st.t === 0 || !c) return;

      // The line draws itself once the map has mostly risen; then the marker pulses once.
      if (st.t > 0.7 && st.drawnMs !== Infinity) st.drawnMs += dt;
      const draw = reducedMotion || cfg.routeDrawMs <= 0 ? 1 : Math.min(1, st.drawnMs / cfg.routeDrawMs);
      const beat = cfg.pulseMs > 0 ? (st.drawnMs - cfg.routeDrawMs * 0.6) / cfg.pulseMs : 1;
      const pulse = !reducedMotion && beat > 0 && beat < 1 ? beat : null;

      const size = c.clientWidth;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (c.width !== Math.round(size * dpr)) {
        c.width = c.height = Math.round(size * dpr);
        painted = '';
      }
      const ctx = c.getContext('2d')!;
      const d = engine.state.distance;
      const at = pointAtDistance(track, d);
      if (!scene || scene.floorId !== at.floorId) scene = prepareTiltMap(ctx, campus, at.floorId, theme);
      const to = props.current.heading() ?? at.headingDeg;
      const k = 1 - Math.exp((-theme.camera.facingRate * dt) / 1000);
      st.heading = st.heading === null ? to : lerpAngleDeg(st.heading, to, k);
      const key = `${at.floorId}|${d.toFixed(2)}|${st.heading.toFixed(1)}|${draw}|${pulse}`;
      if (key !== painted) painted = paintTiltMap(ctx, size, dpr, scene, theme, { track, distance: d, headingDeg: st.heading, draw: 1 - (1 - draw) ** 2, pulse, dtS: dt / 1000 }, fades) ? '' : key;
      if (import.meta.env.DEV) (window as unknown as { __tiltMap: unknown }).__tiltMap = { t: st.t, headingDeg: st.heading, distance: d, draw, floorId: at.floorId };
    };
    return (p.frames ?? windowFrames)(tick);
  }, [track, engine, campus, theme, reducedMotion]); // eslint-disable-line react-hooks/exhaustive-deps

  const glow = withAlpha(look.glowColor, look.glowOpacity);
  const blur = `blur(${look.blurPx}px)`;
  return (
    <div ref={root} className="pointer-events-none absolute inset-0 overflow-hidden" style={{ visibility: 'hidden' }} data-testid="tilt-map" data-shown={shown} aria-hidden>
      <div ref={dim} className="absolute inset-0" style={{ opacity: 0, background: withAlpha(look.dimColor, look.dimOpacity), backdropFilter: blur, WebkitBackdropFilter: blur }} />
      <div className="absolute inset-x-0 top-[47%] flex -translate-y-1/2 flex-col items-center gap-4" style={{ perspective: '900px' }}>
        <div
          ref={card}
          className="relative aspect-square rounded-full will-change-transform"
          style={{
            width: `min(${look.sizeShare * 100}vw, 56vh)`,
            opacity: 0,
            background: withAlpha(look.background, look.backgroundOpacity),
            boxShadow: `0 0 0 ${look.borderWidthPx}px ${look.borderColor}, 0 0 ${look.glowPx}px ${look.glowPx * 0.25}px ${glow}, inset 0 0 ${look.glowPx * 0.7}px ${withAlpha(look.glowColor, look.glowOpacity * 0.45)}`,
          }}
          data-testid="tilt-map-card"
        >
          <canvas ref={canvas} className="absolute inset-0 h-full w-full rounded-full" />
        </div>
        <div ref={caption} className="max-w-[86vw] rounded-[var(--ui-button-radius)] px-4 py-2 text-center" style={{ opacity: 0, background: look.pillBackground, color: look.pillText, boxShadow: 'var(--ui-shadow)' }}>
          <p className="font-bold leading-snug" style={{ fontSize: 'var(--ui-instruction-size)' }}>
            {p.caption}
          </p>
          <p className="text-sm">to {p.destinationName}</p>
        </div>
      </div>
    </div>
  );
}
