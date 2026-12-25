// ArExperience.tsx — the AR view: line up at a sticker (tap the floor right below it, then face it),
// then arrows on the real floor for the next stretch of the route. The phone's AR position is the
// only thing that moves the route: it becomes "meters along the route" on the shared nav engine, so
// leaving AR shows the same step on the 2D map. Arrows hide while tracking is poor; at stairs it
// pauses until you confirm the floor and line up again at a sticker there. Lining up again at any
// sticker logs how far the AR position had drifted.
//
// With raw camera access, a sticker the camera reads re-anchors the line-up silently (position and
// facing from the code's four corners and printed size). When tracking is lost for a while it hands
// over to the Camera guide (onTrackingLost) and takes back over on the same step once it recovers.
// Walking onto a floor where AR is turned off ends AR (onArUnavailable).
//
// Also runs the /survey tool (survey prop): walk with the phone and mark real positions for the Studio.
//
// Loaded only when AR starts (with three.js), never precached for offline use.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArFollower,
  ArTrackingGate,
  TiltMapDetector,
  edgePointer,
  nextTurnPill,
  alignToSticker,
  alignmentDrift,
  applyMatrix,
  arSceneItems,
  changeText,
  distance,
  extendTrace,
  findSticker,
  floorAtDistance,
  nearestSticker,
  pointAtDistance,
  qrCameraPosition,
  reanchorFromSticker,
  refineWithSticker,
  stickerInXr,
  stickerPoseFromCorners,
  fixQuality,
  xrBearingDeg,
  xrBearingToMap,
  stepAtDistance,
  xrToMap,
  mapToXr,
  mapBearingToXr,
  type ArAlignment,
  type ArDrift,
  type Campus,
  type EdgePointer,
  type Point,
  type QrRecord,
  type RouteTrack,
  type SurveyPoint,
  type Theme,
} from '@campus-nav/core';
import { ArRunner, type ArFrame, type ArPose, type ArQrSighting } from './ArRunner';
import { arrivedAtText } from '../nav/stepText';
import TiltMap from '../camera/TiltMap';
import { EdgeArrow, TurnPill } from '../camera/TurnPill';
import { logArDrift, type XRSessionLike } from '../nav/ar';
import type { NavEngine } from '../nav/useNavEngine';
import { stickerIdFromScan } from '../router';

type Phase = 'starting' | 'tap-floor' | 'face' | 'nav' | 'stairs' | 'need-scan' | 'arrived' | 'survey' | 'failed';

export interface SurveyResult {
  stickerId: string;
  floorId: string;
  points: SurveyPoint[]; // campus meters
  trace: Point[];
  drift: ArDrift[];
}

interface Props {
  session: XRSessionLike;
  campus: Campus;
  theme: Theme;
  reducedMotion: boolean;
  anchor: QrRecord; // the sticker you're standing at
  nav?: { track: RouteTrack; engine: NavEngine };
  destinationName?: string;
  pill?: boolean; // the next-turn pill shows
  tiltMap?: boolean; // pointing the phone at the floor shows the mini map
  survey?: { onDone: (result: SurveyResult) => void };
  onScan: () => void; // leave AR and scan a sticker
  arAllowedOn?: (floorId: string) => boolean; // AR turned on for this floor (guidance settings)
  onArUnavailable?: () => void; // the route reached a floor where AR is off
  onTrackingLost?: (lost: boolean, headingDeg: number | null, withMap: boolean) => void; // hand over to the Camera guide and back
}

interface Ui {
  phase: Phase;
  sticker: QrRecord;
  hasFloor: boolean;
  tracking: boolean;
  lost: boolean;
  offRoute: boolean;
  mapShown: boolean; // the tilt-down mini map
  pointer: EdgePointer | null; // the arrow at the screen's edge
  distance: number;
  marks: number;
  note: string | null;
  error: string | null;
}

const REALIGN_WITHIN_M = 8; // "Line up again" offers the sticker nearest to you within this distance
const NEXT_STICKER_WITHIN_M = 20; // after stairs: a sticker this near the route on the new floor
const ARRIVED_WITHIN_M = 1.5;
const UI_EVERY_S = 0.2;
const LOST_AFTER_S = 2; // tracking this long without a steady floor → Camera guide until it's back

export default function ArExperience({ session, campus, theme, reducedMotion, anchor, nav, destinationName = '', tiltMap = false, pill: showPill = true, survey, onScan, arAllowedOn, onArUnavailable, onTrackingLost }: Props) {
  const [ui, setUi] = useState<Ui>({ phase: 'starting', sticker: anchor, hasFloor: false, tracking: false, lost: false, offRoute: false, mapShown: false, pointer: null, distance: nav?.engine.state.distance ?? 0, marks: 0, note: null, error: null });
  const [label, setLabel] = useState('');
  const runnerRef = useRef<ArRunner | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const ticks = useRef(new Set<(nowMs: number) => void>()); // the mini map draws on the AR session's frames
  const frames = useMemo(
    () => (tick: (nowMs: number) => void) => {
      ticks.current.add(tick);
      return () => void ticks.current.delete(tick);
    },
    [],
  );
  const detector = useRef<TiltMapDetector | null>(null);
  useEffect(() => {
    detector.current = tiltMap && nav ? new TiltMapDetector(theme.tiltMap, detector.current?.shown ?? false) : null;
  }, [theme, tiltMap, !!nav]); // eslint-disable-line react-hooks/exhaustive-deps
  // Everything the per-frame code needs, without re-rendering React every frame.
  const live = useRef({
    phase: 'starting' as Phase,
    sticker: anchor,
    floorTap: null as { x: number; y: number; z: number } | null,
    hit: null as ArFrame['floorHit'],
    pose: null as ArPose | null,
    alignment: null as ArAlignment | null,
    realigning: false,
    follower: nav ? new ArFollower(nav.track, nav.engine.state.distance) : null,
    gate: new ArTrackingGate(),
    badSince: null as number | null,
    lost: false,
    headingDeg: null as number | null, // the camera's facing on the map (for the Camera guide's compass)
    itemsAt: NaN,
    shown: true,
    offRoute: false,
    walkedM: 0,
    lastMap: null as Point | null,
    lastUi: -Infinity,
    qrLogged: new Map<string, number>(),
    points: [] as SurveyPoint[],
    trace: [] as Point[],
    drift: [] as ArDrift[],
    t0: performance.now(),
  });

  const sceneOptions = useMemo(
    () => ({ aheadM: theme.ar.aheadM, spacingM: theme.ar.arrowSpacingM, startGapM: 1, fadeShare: theme.ar.fadeShare }),
    [theme],
  );

  /** The mini map only while following the route (lining up at a sticker also means pointing at the floor). */
  const mapUp = () => !!detector.current?.shown && (live.current.phase === 'nav' || live.current.phase === 'arrived') && !live.current.lost;

  const sync = (patch: Partial<Ui> = {}) => {
    const s = live.current;
    const pointerFor = (last: EdgePointer | null) => (nav && s.follower && s.phase === 'nav' && s.headingDeg !== null && !s.lost ? edgePointer(nav.track, s.follower.distance, s.headingDeg, last) : null);
    setUi((u) => ({ ...u, phase: s.phase, sticker: s.sticker, hasFloor: !!s.hit, tracking: s.gate.good, lost: s.lost, offRoute: s.offRoute, mapShown: mapUp(), pointer: pointerFor(u.pointer), distance: s.follower?.distance ?? u.distance, marks: s.points.length, ...patch }));
  };

  const setPhase = (phase: Phase, patch: Partial<Ui> = {}) => {
    live.current.phase = phase;
    runnerRef.current?.showReticle(phase === 'tap-floor');
    sync(patch);
  };

  /** Shows the arrows for where you are now (only when you've moved a bit, or forced). */
  const placeItems = (force = false) => {
    const s = live.current;
    const r = runnerRef.current;
    if (!r || !nav || !s.alignment || !s.follower) return;
    const d = s.follower.distance;
    if (!force && Math.abs(d - s.itemsAt) < 0.1) return;
    s.itemsAt = d;
    r.setItems(arSceneItems(nav.track, d, s.alignment.floorId, sceneOptions));
  };

  const setAlignment = (al: ArAlignment | null) => {
    live.current.alignment = al;
    runnerRef.current?.setAlignment(al, al ? (campus.floors.get(al.floorId) ?? null) : null);
    placeItems(true);
  };

  // The main button: what it does depends on the step you're at (a tap on the screen does the same).
  const primary = () => {
    const s = live.current;
    if (s.phase === 'tap-floor') {
      if (!s.hit) return sync({ note: 'Point the phone at the floor until the ring appears.' });
      s.floorTap = { ...s.hit };
      return setPhase('face', { note: null });
    }
    if (s.phase === 'face') {
      if (!s.pose || !s.floorTap) return;
      const fresh = alignToSticker(s.sticker, { floorTap: s.floorTap, cameraForward: s.pose.forward, cameraAt: { x: s.pose.at.x, z: s.pose.at.z } });
      const old = s.alignment;
      if (old && s.realigning && old.floorId === fresh.floorId) {
        const drift = alignmentDrift(old, fresh);
        s.drift.push(drift);
        logArDrift({ ...drift, at: new Date().toISOString(), walkedM: Math.round(s.walkedM * 10) / 10, source: 'sticker' });
        s.walkedM = 0;
        sync({ note: `Lined up again · it was ${drift.positionM.toFixed(1)} m off` });
      } else sync({ note: null });
      s.realigning = false;
      s.gate = new ArTrackingGate();
      setAlignment(fresh);
      setPhase(survey ? 'survey' : 'nav');
    }
  };

  // Start: three.js renderer on the session, then line up at the sticker you're standing at.
  useEffect(() => {
    const runner = new ArRunner(session as unknown as XRSession, theme, reducedMotion);
    runnerRef.current = runner;
    let alive = true;
    runner.onFrame = (f) => onFrame(f);
    runner.onQr = (q) => onQr(q);
    runner
      .start()
      .then(() => alive && setPhase('tap-floor'))
      .catch((e: unknown) => {
        if (!alive) return;
        setPhase('failed', { error: e instanceof Error ? e.message : String(e) });
      });
    // A tap on the camera picture does the main action (also when the phone has no DOM overlay).
    const onSelect = () => primary();
    (session as unknown as XRSession).addEventListener('select', onSelect);
    if (import.meta.env.DEV) (window as unknown as { __ar: unknown }).__ar = { runner, live: live.current, primary, onQr: (q: ArQrSighting) => onQr(q), mapToXr, xrToMap, mapBearingToXr, pointAtDistance };
    return () => {
      alive = false;
      (session as unknown as XRSession).removeEventListener('select', onSelect);
      runner.stop();
      runnerRef.current = null;
    };
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  function onFrame(f: ArFrame) {
    const s = live.current;
    s.hit = f.floorHit;
    s.pose = f.pose;
    if (f.pose && detector.current?.update(f.timeS * 1000, f.pose.pitchDeg)) sync();
    const good = s.gate.update(f.timeS, f.pose ? { x: f.pose.at.x, z: f.pose.at.z } : null, f.pose?.emulated ?? true);
    if (good !== s.shown) {
      s.shown = good;
      runnerRef.current?.setArrowsShown(good);
    }
    const al = s.alignment;
    if (al && f.pose && good) s.headingDeg = xrBearingToMap(al, xrBearingDeg(f.pose.facing));
    // Lost for a while while following the route → the Camera guide takes over; back on the same step.
    if (nav && s.follower && s.phase === 'nav') {
      if (good) {
        s.badSince = null;
        if (s.lost) {
          s.lost = false;
          s.follower.setDistance(nav.engine.state.distance); // the Camera guide moved on meanwhile
          s.lastMap = null;
          onTrackingLost?.(false, null, false);
          sync({ note: 'AR found the floor again' });
        }
      } else {
        s.badSince ??= f.timeS;
        if (!s.lost && f.timeS - s.badSince >= LOST_AFTER_S) {
          const withMap = mapUp();
          s.lost = true;
          onTrackingLost?.(true, s.headingDeg, withMap);
          sync();
        }
      }
    }
    if (al && f.pose && good) {
      const here = xrToMap(al, { x: f.pose.at.x, z: f.pose.at.z });
      if (s.lastMap) s.walkedM += distance(s.lastMap, here);
      s.lastMap = here;
      if (s.phase === 'survey') s.trace = extendTrace(s.trace, here);
      // At stairs the position waits for your tap (climbing would drag it about on the old floor's line-up).
      if (nav && s.follower && (s.phase === 'nav' || s.phase === 'arrived' || (s.realigning && (s.phase === 'tap-floor' || s.phase === 'face')))) {
        const r = s.follower.update(f.timeS, here, al.floorId);
        s.offRoute = r.offRoute;
        nav.engine.state.setDistance(r.distance);
        placeItems();
        if (s.phase === 'nav' && r.atStop) setPhase('stairs');
        else if (s.phase === 'nav' && nav.track.length - r.distance <= ARRIVED_WITHIN_M && floorAtDistance(nav.track, nav.track.length) === al.floorId) setPhase('arrived');
        else if (s.phase === 'arrived' && nav.track.length - r.distance > ARRIVED_WITHIN_M * 2) setPhase('nav');
      }
    }
    if (f.timeS - s.lastUi >= UI_EVERY_S) {
      s.lastUi = f.timeS;
      sync();
    }
    for (const tick of ticks.current) tick(f.timeS * 1000);
  }

  /** Raw camera access only: the camera read a sticker's code — fine-tune from its printed size. */
  function onQr(q: ArQrSighting) {
    const s = live.current;
    const al = s.alignment;
    if (!al || (s.phase !== 'nav' && s.phase !== 'survey')) return;
    const id = stickerIdFromScan(q.text);
    const sticker = id ? findSticker(campus, id) : null;
    if (!sticker || sticker.floorId !== al.floorId || s.lost) return;
    const now = performance.now();
    const logDrift = (positionM: number, headingDeg: number) => {
      if ((s.qrLogged.get(sticker.shortId) ?? -Infinity) >= now - 10_000) return;
      s.qrLogged.set(sticker.shortId, now);
      const drift: ArDrift = { stickerId: sticker.shortId, positionM: Math.round(positionM * 100) / 100, headingDeg: Math.round(headingDeg * 10) / 10 };
      s.drift.push(drift);
      logArDrift({ ...drift, at: new Date().toISOString(), walkedM: Math.round(s.walkedM * 10) / 10, source: 'qr' });
      s.walkedM = 0;
    };
    // The whole pose from the code's corners: where the sticker is and which way it faces.
    const pose = stickerPoseFromCorners(q.corners, q.intrinsics, sticker.sizeMm);
    if (pose && fixQuality(pose).ok) {
      const r = reanchorFromSticker(al, sticker, stickerInXr(pose, q.cameraMatrix));
      if (r.accepted) {
        logDrift(r.positionM, r.headingDeg);
        setAlignment(r.alignment);
        if (r.positionM > 0.5 || Math.abs(r.headingDeg) > 5) sync({ note: `Position checked at sticker ${sticker.label}` });
      }
      return;
    }
    const cam = qrCameraPosition(q.corners, q.intrinsics, sticker.sizeMm);
    if (!cam) return;
    const w = applyMatrix(q.cameraMatrix, cam);
    const measured = { x: w.x, z: w.z };
    const offM = distance(xrToMap(al, measured), sticker);
    if (offM > 5) return; // misread, or a different sticker with the same code nearby
    logDrift(offM, 0);
    setAlignment(refineWithSticker(al, sticker, measured, 0.5));
  }

  // --- actions ---
  const end = () => void session.end().catch(() => {});

  const realign = () => {
    const s = live.current;
    const al = s.alignment;
    const floor = al ? campus.floors.get(al.floorId) : null;
    const near = floor && s.lastMap ? nearestSticker(floor, s.lastMap, REALIGN_WITHIN_M) : null;
    if (!near) return sync({ note: `No sticker within ${REALIGN_WITHIN_M} m on the map. Walk to one, or scan one.` });
    s.sticker = near;
    s.realigning = true;
    setPhase('tap-floor', { note: null });
  };

  const confirmFloor = () => {
    const s = live.current;
    if (!nav || !s.follower) return;
    const t = nav.track;
    const i = stepAtDistance(t, s.follower.distance);
    const after = t.stepEnds[i];
    s.follower.setDistance(after);
    nav.engine.state.setDistance(after);
    const floorId = floorAtDistance(t, after);
    if (arAllowedOn && !arAllowedOn(floorId)) return onArUnavailable?.();
    const floor = campus.floors.get(floorId);
    const at = pointAtDistance(t, after);
    const next = floor ? nearestSticker(floor, at, NEXT_STICKER_WITHIN_M) : null;
    setAlignment(null); // a new floor: the old line-up means nothing here
    s.realigning = false;
    s.offRoute = false;
    if (next) {
      s.sticker = next;
      setPhase('tap-floor', { note: null });
    } else setPhase('need-scan');
  };

  const mark = () => {
    const s = live.current;
    if (!s.alignment || !s.pose || !s.gate.good) return sync({ note: 'Hold on — the position isn’t steady yet.' });
    const p = xrToMap(s.alignment, { x: s.pose.at.x, z: s.pose.at.z });
    s.points.push({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, label: label.trim() || `Point ${s.points.length + 1}`, t: Math.round(performance.now() - s.t0) });
    runnerRef.current?.setMarks(s.points);
    setLabel('');
    sync({ note: `Marked ${s.points[s.points.length - 1].label}` });
  };

  const finishSurvey = () => {
    const s = live.current;
    survey?.onDone({ stickerId: anchor.shortId, floorId: anchor.floorId, points: s.points, trace: s.trace, drift: s.drift });
    end();
  };

  // --- what the overlay says ---
  const track = nav?.track;
  const stepIndex = track ? stepAtDistance(track, ui.distance) : 0;
  const step = track?.steps[stepIndex];
  const pill = track ? nextTurnPill(track, ui.distance) : null;
  const following = !!track && ui.phase === 'nav'; // the pill instead of the big card
  const card =
    ui.phase === 'tap-floor'
      ? {
          title: ui.hasFloor ? `Point at the floor right below the sticker, then tap` : 'Move the phone slowly to find the floor',
          text: `Sticker: ${ui.sticker.label}`,
        }
      : ui.phase === 'face'
        ? { title: 'Now stand in front of the sticker and face it', text: 'Hold the phone up, looking at the sticker, then tap Done.' }
        : ui.phase === 'stairs' && step?.change
          ? { title: changeText(step.change), text: 'Arrows pause here. Tap when you get there, then line up at a sticker.' }
          : ui.phase === 'need-scan'
            ? { title: 'Line up again on this floor', text: 'There’s no sticker near the route here on the map. Scan any sticker you can see.' }
            : ui.phase === 'arrived'
              ? { title: 'You have arrived', text: step?.text ?? '' }
              : ui.phase === 'survey'
                ? { title: 'Survey', text: `Walk and mark spots. ${ui.marks} marked.` }
                : ui.phase === 'failed'
                  ? { title: 'AR couldn’t start', text: ui.error ?? '' }
                  : ui.phase === 'starting'
                    ? { title: 'Starting the camera…', text: '' }
                    : step
                      ? { title: step.text, text: '' }
                      : { title: '', text: '' };

  const btn = 'min-h-12 rounded-full px-5 text-base font-semibold shadow-[var(--ui-shadow)]';
  const primaryBtn = `${btn} bg-[var(--ui-primary)] text-[var(--ui-primary-text)]`;
  const secondaryBtn = `${btn} bg-[var(--ui-sheet)] text-[var(--ui-text)]`;
  const status = ui.lost ? 'Camera guide until AR finds the floor again — keep the phone up and move it slowly' : (ui.phase === 'nav' || ui.phase === 'survey') && !ui.tracking ? 'Move the phone slowly so it can see the floor — arrows are paused' : ui.phase === 'nav' && ui.offRoute ? 'You seem to be off the route. Line up at a sticker to check.' : null;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-[3000] flex flex-col justify-between p-3 font-[family-name:var(--ui-font)]"
      data-testid="ar-view"
      data-phase={ui.phase}
      // taps on our buttons must not also count as taps on the camera picture
      ref={(el) => {
        rootRef.current = el;
        if (el && !el.dataset.xrselect) {
          el.dataset.xrselect = '1';
          el.addEventListener('beforexrselect', (e) => {
            if ((e.target as HTMLElement).closest('button, input')) e.preventDefault();
          });
        }
      }}
    >
      {track && nav && (
        <>
          <EdgeArrow pointer={ui.pointer} theme={theme} />
          <TiltMap
            track={track}
            engine={nav.engine}
            campus={campus}
            theme={theme}
            heading={() => live.current.headingDeg}
            shown={ui.mapShown}
            cut={ui.lost}
            reducedMotion={reducedMotion}
            caption={ui.phase === 'arrived' ? 'You have arrived' : (pill?.text ?? '')}
            destinationName={destinationName}
            frames={frames}
            onFrame={(path, sink) => {
              runnerRef.current?.setPath(path, sink);
              rootRef.current?.style.setProperty('--path', String(path));
              rootRef.current?.style.setProperty('--sink', String(sink));
            }}
          />
        </>
      )}

      {following && pill && !ui.lost && (
        <div className="relative grid justify-items-center gap-2">
          {showPill && <TurnPill icon={pill.icon} text={pill.text} theme={theme} />}
          {ui.note && <p className="rounded-full bg-[var(--ui-success)] px-3 py-1.5 text-center text-xs font-semibold text-[var(--ui-primary-text)]" data-testid="ar-note">{ui.note}</p>}
        </div>
      )}
      <div className={following ? 'sr-only' : 'pointer-events-auto relative rounded-[var(--ui-radius)] bg-[var(--ui-sheet)] p-4 text-[var(--ui-text)] shadow-[var(--ui-shadow)]'} role="status" aria-live="polite">
        <p className="font-bold" style={{ fontSize: 'var(--ui-instruction-size)' }} data-testid="ar-title">
          {card.title}
        </p>
        {card.text && <p className="mt-1 text-sm text-[var(--ui-muted)]">{card.text}</p>}
        {ui.note && !following && <p className="mt-2 text-sm font-semibold text-[var(--ui-primary)]" data-testid="ar-note">{ui.note}</p>}
      </div>

      {(ui.phase === 'tap-floor' || ui.phase === 'face') && <div className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white/90" aria-hidden />}

      <div className="pointer-events-auto relative mt-auto grid gap-2">
        {status && (
          <p role="alert" className="rounded-[var(--ui-button-radius)] bg-[var(--ui-warning)] px-4 py-2 text-sm text-[var(--ui-warning-text)]" data-testid="ar-status">
            {status}
          </p>
        )}
        {ui.phase === 'survey' && (
          <div className="flex gap-2">
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (corner, door 214…)" aria-label="Label for the next mark" className="min-h-12 flex-1 rounded-full bg-[var(--ui-sheet)] px-4 text-[var(--ui-text)]" />
            <button type="button" onClick={mark} className={primaryBtn} data-testid="ar-mark">
              Mark here
            </button>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {(ui.phase === 'nav' || ui.phase === 'survey' || ui.phase === 'arrived') && (
            <button type="button" onClick={realign} className={secondaryBtn} data-testid="ar-realign">
              Line up again
            </button>
          )}
          {(ui.phase === 'stairs' || ui.phase === 'need-scan' || ui.phase === 'tap-floor' || ui.phase === 'nav') && nav && (
            <button type="button" onClick={() => (onScan(), end())} className={secondaryBtn} data-testid="ar-scan">
              Scan
            </button>
          )}
          {ui.phase === 'survey' && (
            <button type="button" onClick={finishSurvey} className={primaryBtn} data-testid="ar-finish">
              Finish
            </button>
          )}
          <button type="button" onClick={end} className={secondaryBtn} aria-label={following || ui.phase === 'arrived' ? 'Full map (leaves AR)' : undefined} data-testid="ar-exit">
            {following || ui.phase === 'arrived' ? 'Map' : 'Exit AR'}
          </button>
          {ui.phase === 'tap-floor' && (
            <button type="button" onClick={primary} disabled={!ui.hasFloor} className={`${primaryBtn} disabled:opacity-50`} data-testid="ar-primary">
              Set floor point
            </button>
          )}
          {ui.phase === 'face' && (
            <button type="button" onClick={primary} className={primaryBtn} data-testid="ar-primary">
              Done
            </button>
          )}
          {ui.phase === 'stairs' && step?.change && (
            <button type="button" onClick={confirmFloor} className={primaryBtn} data-testid="ar-floor-done">
              {arrivedAtText(step)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
