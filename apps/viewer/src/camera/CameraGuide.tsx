// CameraGuide.tsx — the Camera guide (phones without AR, iPhones included): the rear camera full screen
// with the route drawn in perspective on the floor ahead, turned in real time by the gyroscope heading
// (the same one Facing uses), moved by Auto mode's step counting. Stickers in view are read straight
// from the camera picture and correct the position and heading, with no Scan tap. Soft visuals: the
// position is an estimate. A small map, the instruction, "Look up" and "Stairs ahead" sit on top.
//
// The camera only runs while this view is visible (raised phone, page in front); frames are read on
// the phone and dropped, never uploaded. Also drawn inside AR (overlayOnly) while AR tracking is lost:
// then the AR camera picture is underneath and this only draws the overlay.
//
// Loaded only when the Camera guide is used, never precached for offline use.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LookUpReminder,
  cameraFixFromSticker,
  cameraGuideFrame,
  coverCamera,
  distanceToStepEnd,
  findSticker,
  fixQuality,
  minimapItems,
  pointAtDistance,
  screenCamera,
  snapToCorridor,
  stairsAhead,
  stepAtDistance,
  stickerPoseFromCorners,
  upcomingText,
  DEFAULT_CAMERA_HEIGHT_M,
  type Campus,
  type CameraFix,
  type CorridorSnap,
  type GuideFrame,
  type RouteTrack,
  type Theme,
} from '@campus-nav/core';
import type { NavEngine } from '../nav/useNavEngine';
import { arrivedAtText, tapWhenText } from '../components/NavSheet';
import { stickerIdFromScan } from '../router';
import { createQrReader, type QrReader } from './qrReader';

export interface CameraGuideProps {
  track: RouteTrack;
  engine: NavEngine;
  campus: Campus;
  theme: Theme;
  /** The phone's map heading now (gyroscope, Facing), or null when unknown. */
  heading: () => number | null;
  /** The camera's tilt and roll now, or null when the phone has no orientation sensor. */
  tilt: () => { pitchDeg: number; rollDeg: number } | null;
  isWalking: () => boolean;
  /** Inside AR while its tracking is lost: no camera of our own, only the overlay. */
  overlayOnly?: boolean;
  /** A sticker in view put the phone here (on the route): move the position and heading. */
  onStickerFix: (fix: CameraFix, snap: CorridorSnap) => void;
  /** A sticker of this campus is in view but not on this route (lost?). */
  onOtherSticker?: (shortId: string) => void;
  onShowMap?: () => void;
  onExit?: () => void;
  /** The camera couldn't start (refused, none): the app goes back to the map. */
  onCameraFailed?: (why: 'denied' | 'failed') => void;
}

const QR_EVERY_MS = 350;
const SAME_STICKER_MS = 2500; // one correction per sticker per this long
const MINIMAP_EVERY_MS = 250;
const DEFAULT_PITCH_DEG = 25; // no tilt sensor: assume the phone looks a little down the corridor

export default function CameraGuide(p: CameraGuideProps) {
  const { track, engine, theme } = p;
  const look = theme.cameraGuide;
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'starting' | 'on' | 'denied' | 'failed'>(p.overlayOnly ? 'on' : 'starting');
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [card, setCard] = useState({ step: 0, toEnd: 0, stairsM: null as number | null, lookUp: false, atStop: false });
  const [note, setNote] = useState<string | null>(null);
  const live = useRef({ frame: null as GuideFrame | null, lastFix: null as CameraFix | null, seen: new Map<string, number>() });
  const lookUp = useMemo(() => new LookUpReminder(look.lookUpAfterS), [look.lookUpAfterS]);

  // The camera runs only while the page is in front.
  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Rear camera stream: started when shown, stopped when hidden or closed.
  useEffect(() => {
    if (p.overlayOnly || !visible) return;
    let stream: MediaStream | null = null;
    let alive = true;
    setStatus('starting');
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then((s) => {
        if (!alive) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          void v.play().catch(() => {});
        }
        setStatus('on');
      })
      .catch((e: unknown) => {
        if (!alive) return;
        const why = (e as { name?: string })?.name === 'NotAllowedError' ? 'denied' : 'failed';
        setStatus(why);
        p.onCameraFailed?.(why);
      });
    return () => {
      alive = false;
      stream?.getTracks().forEach((t) => t.stop());
      const v = videoRef.current;
      if (v) v.srcObject = null;
    };
  }, [visible, p.overlayOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every frame: the route in perspective on the floor ahead.
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const d = engine.state.distance;
      const at = pointAtDistance(track, d);
      const t = p.tilt();
      const v = videoRef.current;
      const cam = v?.videoWidth && v.videoHeight && !p.overlayOnly ? coverCamera(v.videoWidth, v.videoHeight, W, H) : screenCamera(W, H);
      const pose = { x: at.x, y: at.y, heightM: DEFAULT_CAMERA_HEIGHT_M, headingDeg: p.heading() ?? at.headingDeg, pitchDeg: t?.pitchDeg ?? DEFAULT_PITCH_DEG, rollDeg: t?.rollDeg ?? 0 };
      const frame = cameraGuideFrame(track, d, at.floorId, pose, cam, look);
      live.current.frame = frame;
      paint(ctx, frame, look, W, H);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [track, engine, look, p.overlayOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // The card, the reminders and the small map: a few times a second.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const d = engine.state.distance;
      const i = stepAtDistance(track, d);
      const stairs = stairsAhead(track, d, look.stairsWarnM);
      const atStop = !!track.steps[i]?.change && d < track.length - 0.01;
      const showLookUp = lookUp.update(performance.now() / 1000, p.isWalking(), true);
      setCard((c) => {
        const next = { step: i, toEnd: Math.round(distanceToStepEnd(track, d)), stairsM: stairs && !atStop ? stairs.meters : null, lookUp: showLookUp, atStop };
        return c.step === next.step && c.toEnd === next.toEnd && c.stairsM === next.stairsM && c.lookUp === next.lookUp && c.atStop === next.atStop ? c : next;
      });
      const mini = miniRef.current;
      if (mini) {
        const at = pointAtDistance(track, d);
        drawMinimap(mini, minimapItems(p.campus.floors.get(at.floorId), track, d, at.floorId, p.heading() ?? at.headingDeg, look.minimapRadiusM), theme);
      }
    }, MINIMAP_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [track, engine, look, lookUp, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stickers in view: read their codes and correct the position (no Scan tap).
  useEffect(() => {
    if (p.overlayOnly || status !== 'on') return;
    let reader: QrReader | null = null;
    let alive = true;
    let busy = false;
    void createQrReader().then((r) => (alive ? (reader = r) : r.close()));
    const timer = window.setInterval(() => {
      const v = videoRef.current;
      if (!reader || busy || !v || !v.videoWidth || v.readyState < 2) return;
      busy = true;
      reader
        .read(v)
        .then((hits) => {
          for (const h of hits) handleCode(h.text, h.corners, v.videoWidth, v.videoHeight);
        })
        .catch(() => {})
        .finally(() => (busy = false));
    }, QR_EVERY_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
      reader?.close();
    };
  }, [status, p.overlayOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A code in the picture (corners in video pixels): where the phone is, from the sticker's place and size. */
  function handleCode(text: string, corners: Array<{ x: number; y: number }>, vw: number, vh: number): 'fixed' | 'other' | 'ignored' {
    const id = stickerIdFromScan(text);
    const sticker = id ? findSticker(p.campus, id) : null;
    if (!sticker) return 'ignored';
    const now = performance.now();
    if ((live.current.seen.get(sticker.shortId) ?? -Infinity) > now - SAME_STICKER_MS) return 'ignored';
    const d = engine.state.distance;
    const floorId = pointAtDistance(track, d).floorId;
    const k = screenCamera(vw, vh);
    const pose = stickerPoseFromCorners(corners, k, sticker.sizeMm);
    if (!pose || !fixQuality(pose).ok || sticker.floorId !== floorId) return 'ignored';
    const fix = cameraFixFromSticker(sticker, pose);
    const snap = snapToCorridor(track, fix, floorId, d);
    live.current.seen.set(sticker.shortId, now);
    if (!snap) {
      p.onOtherSticker?.(sticker.shortId);
      return 'other';
    }
    live.current.lastFix = fix;
    p.onStickerFix(fix, snap);
    setNote(`Position checked at the sticker “${sticker.label}”`);
    return 'fixed';
  }

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 2500);
    return () => window.clearTimeout(t);
  }, [note]);

  if (import.meta.env.DEV) (window as unknown as { __camera: unknown }).__camera = { live: live.current, handleCode, video: videoRef, status };

  const step = track.steps[card.step];
  const btn = 'min-h-11 rounded-full px-4 text-sm font-semibold shadow-[var(--ui-shadow)]';
  return (
    <div className={`fixed inset-0 z-[2400] overflow-hidden ${p.overlayOnly ? 'pointer-events-none' : 'bg-black'} font-[family-name:var(--ui-font)]`} data-testid="camera-guide" data-status={status}>
      {!p.overlayOnly && <video ref={videoRef} className="absolute inset-0 h-full w-full object-cover" playsInline muted autoPlay aria-hidden />}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden data-testid="camera-canvas" />

      <div className="pointer-events-auto absolute inset-x-3 top-3 grid gap-2">
        <div className="rounded-[var(--ui-radius)] bg-[var(--ui-sheet)]/95 p-3 text-[var(--ui-text)] shadow-[var(--ui-shadow)]" role="status" aria-live="polite">
          <p className="font-bold leading-snug" style={{ fontSize: 'var(--ui-instruction-size)' }} data-testid="camera-title">
            {step?.text}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-[var(--ui-primary)]">{step && (card.atStop ? tapWhenText(step) : upcomingText(step, card.toEnd))}</p>
        </div>
        {card.stairsM !== null && (
          <p role="alert" className="rounded-[var(--ui-button-radius)] bg-[var(--ui-warning)] px-3 py-2 text-sm font-semibold text-[var(--ui-warning-text)]" data-testid="camera-stairs">
            Stairs ahead — {card.stairsM} m. Lower the phone and hold the rail.
          </p>
        )}
        {card.lookUp && (
          <p role="alert" className="rounded-[var(--ui-button-radius)] bg-[var(--ui-text)] px-3 py-2 text-sm font-semibold text-[var(--ui-sheet)]" data-testid="camera-lookup">
            Look up from your phone now and then — watch where you walk.
          </p>
        )}
        {note && (
          <p className="rounded-full bg-[var(--ui-success)] px-3 py-1.5 text-center text-xs font-semibold text-[var(--ui-primary-text)]" data-testid="camera-note">
            {note}
          </p>
        )}
        {status === 'denied' && <p className="rounded-[var(--ui-button-radius)] bg-[var(--ui-sheet)] px-3 py-2 text-sm text-[var(--ui-text)]">The camera is off for this site. Allow it in the browser’s settings to use the Camera guide.</p>}
      </div>

      {!p.overlayOnly && (
        <div className="pointer-events-auto absolute inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] flex items-end gap-2">
          <canvas
            ref={miniRef}
            width={look.minimapSizePx * 2}
            height={look.minimapSizePx * 2}
            style={{ width: look.minimapSizePx, height: look.minimapSizePx }}
            className="shrink-0 rounded-full border-2 border-[var(--ui-sheet)] shadow-[var(--ui-shadow)]"
            aria-hidden
            data-testid="camera-minimap"
          />
          <div className="flex flex-1 flex-wrap justify-end gap-2">
            {card.atStop && step?.change && (
              <button type="button" className={`${btn} w-full bg-[var(--ui-primary)] text-[var(--ui-primary-text)]`} onClick={() => engine.state.next(performance.now())} data-testid="camera-floor-done">
                {arrivedAtText(step)}
              </button>
            )}
            <button type="button" className={`${btn} bg-[var(--ui-sheet)] text-[var(--ui-text)]`} onClick={p.onShowMap} data-testid="camera-show-map">
              Map
            </button>
            <button type="button" className={`${btn} bg-[var(--ui-sheet)] text-[var(--ui-text)]`} onClick={p.onExit} data-testid="camera-exit">
              Exit camera
            </button>
            <p className="w-full text-right text-[11px] text-white/90 [text-shadow:0_1px_2px_rgb(0_0_0/0.8)]">The camera picture stays on this phone.</p>
          </div>
        </div>
      )}
    </div>
  );
}

type Look = Theme['cameraGuide'];

function rgba(color: string, alpha: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(Math.max(0, Math.min(1, alpha)) * 100)}%, transparent)`;
}

function poly(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>): void {
  ctx.beginPath();
  pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
  ctx.closePath();
}

/** The soft path, arrows, the next corner, the destination / stairs ring and the "turn this way" hint. */
function paint(ctx: CanvasRenderingContext2D, f: GuideFrame, look: Look, W: number, H: number): void {
  ctx.lineJoin = 'round';
  for (const band of f.bands) {
    poly(ctx, band);
    ctx.fillStyle = rgba(look.pathColor, look.pathOpacity);
    ctx.fill();
    ctx.strokeStyle = rgba(look.edgeColor, look.pathOpacity);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  for (const a of [...f.arrows].sort((x, y) => y.depthM - x.depthM)) {
    poly(ctx, a.points);
    ctx.fillStyle = rgba(look.arrowColor, look.arrowOpacity * a.fade);
    ctx.fill();
  }
  for (const t of f.turns) {
    poly(ctx, t.points);
    ctx.fillStyle = rgba(look.turnColor, look.arrowOpacity);
    ctx.fill();
  }
  const ring = (r: GuideFrame['destination'], color: string) => {
    if (!r) return;
    ctx.beginPath();
    ctx.ellipse(r.at.x, r.at.y, r.radiusPx, r.radiusPx * 0.45, 0, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(color, 0.9);
    ctx.lineWidth = Math.max(2, r.radiusPx * 0.15);
    ctx.stroke();
  };
  ring(f.destination, look.destinationColor);
  ring(f.stop, look.turnColor);
  if (f.hint) {
    // A big soft chevron at the edge: turn this way to see the path.
    const s = Math.min(W, H) * 0.12;
    const cy = H * 0.5;
    const cx = f.hint === 'left' ? s * 0.9 : f.hint === 'right' ? W - s * 0.9 : W / 2;
    ctx.save();
    ctx.translate(cx, f.hint === 'behind' ? H * 0.62 : cy);
    ctx.rotate(f.hint === 'left' ? Math.PI : f.hint === 'right' ? 0 : Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(-s * 0.4, -s * 0.6);
    ctx.lineTo(s * 0.4, 0);
    ctx.lineTo(-s * 0.4, s * 0.6);
    ctx.lineWidth = s * 0.28;
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(look.turnColor, 0.9);
    ctx.stroke();
    ctx.restore();
    if (f.hint === 'behind') {
      ctx.font = `600 ${Math.round(s * 0.32)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = rgba(look.edgeColor, 0.95);
      ctx.fillText('Turn around', W / 2, H * 0.62 + s);
    }
  }
}

/** Heading-up small map: walls, the route ahead, the part walked, and you in the middle. */
function drawMinimap(canvas: HTMLCanvasElement, m: ReturnType<typeof minimapItems>, theme: Theme): void {
  const ctx = canvas.getContext('2d')!;
  const S = canvas.width;
  const r = S / 2;
  ctx.clearRect(0, 0, S, S);
  ctx.save();
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.fillStyle = theme.map.background;
  ctx.fill();
  ctx.clip();
  const to = (q: { x: number; y: number }) => [r + q.x * r, r - q.y * r] as const;
  ctx.strokeStyle = theme.walls.color;
  ctx.lineWidth = Math.max(1, S / 60);
  for (const [a, b] of m.walls) {
    ctx.beginPath();
    ctx.moveTo(...to(a));
    ctx.lineTo(...to(b));
    ctx.stroke();
  }
  const line = (parts: typeof m.route, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const part of parts) {
      ctx.beginPath();
      part.forEach((q, i) => (i ? ctx.lineTo(...to(q)) : ctx.moveTo(...to(q))));
      ctx.stroke();
    }
  };
  line(m.done, theme.route.casingColor, S / 30);
  line(m.route, theme.route.color, S / 22);
  // You: a dot with a wedge pointing up (the way the phone faces).
  ctx.fillStyle = theme.marker.color;
  ctx.beginPath();
  ctx.moveTo(r, r - S * 0.11);
  ctx.lineTo(r + S * 0.06, r + S * 0.03);
  ctx.lineTo(r - S * 0.06, r + S * 0.03);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(r, r, S * 0.045, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
