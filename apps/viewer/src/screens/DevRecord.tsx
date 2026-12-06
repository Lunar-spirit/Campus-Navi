// DevRecord.tsx — /dev/record: record a real walk for Auto mode's replay tests. The phone's motion
// sensors are saved as they arrive; you tap "Turn" at every corner and "Sticker" at every sticker you
// pass, and count your steps. Download the file and commit it to packages/core/samples/walks/: the
// core tests then replay it (steps within 5%, every turn found).
import { useEffect, useMemo, useRef, useState } from 'react';
import { StepCounter, TurnDetector, allStickers, deviceYawDeg, nodeKey, planJourney, replayWalk, routeCorners, scoreReplay, type WalkRecording } from '@campus-nav/core';
import { campus, pickableRooms, roomFloor, roomTitle } from '../data/floor';
import { requestMotionPermission } from '../nav/useAutoTracking';

type Phase = 'ready' | 'recording' | 'done';
type Mark = WalkRecording['marks'][number];

const btn = 'min-h-14 rounded-xl px-4 text-lg font-semibold disabled:opacity-40';
const field = 'min-h-11 w-full rounded border border-neutral-300 px-3';

export default function DevRecord() {
  const [phase, setPhase] = useState<Phase>('ready');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [live, setLive] = useState({ seconds: 0, samples: 0, steps: 0, turns: 0, yaw: null as number | null });
  const [marks, setMarks] = useState<Mark[]>([]);
  const [error, setError] = useState('');
  const [counted, setCounted] = useState('');
  const [meters, setMeters] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const data = useRef<{ t0: number; motion: WalkRecording['motion']; orientation: WalkRecording['orientation'] }>({ t0: 0, motion: [], orientation: [] });
  const detectors = useRef({ steps: new StepCounter(), turns: new TurnDetector(), turnCount: 0 });

  // The route being walked (optional): its points go into the file, its corners are shown as a guide.
  const route = useMemo(() => {
    const a = pickableRooms.find((r) => r.id === from);
    const b = pickableRooms.find((r) => r.id === to);
    const start = from.startsWith('qr:') ? allStickers(campus).find((q) => `qr:${q.shortId}` === from) : null;
    const fromKey = start ? nodeKey(start.floorId, start.nodeId) : a ? nodeKey(roomFloor.get(a.id)!, a.doorNodes[0]) : null;
    if (!fromKey || !b) return null;
    const j = planJourney(campus, fromKey, nodeKey(roomFloor.get(b.id)!, b.doorNodes[0]));
    return j ? { track: j.track, corners: routeCorners(j.track) } : null;
  }, [from, to]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const d = data.current;
    const det = detectors.current;
    const now = () => Math.round(performance.now() - d.t0);
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (a?.x == null || a.y == null || a.z == null) return;
      const t = now();
      d.motion.push([t, r2(a.x), r2(a.y), r2(a.z)]);
      det.steps.add(t, Math.hypot(a.x, a.y, a.z));
    };
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return;
      const t = now();
      d.orientation.push([t, r2(e.alpha), r2(e.beta), r2(e.gamma)]);
      const yaw = deviceYawDeg(e.alpha, e.beta, e.gamma);
      if (yaw !== null && det.turns.add(t, yaw)) det.turnCount++;
    };
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('deviceorientation', onOrientation);
    const timer = window.setInterval(
      () =>
        setLive({
          seconds: Math.round(now() / 1000),
          samples: d.motion.length + d.orientation.length,
          steps: det.steps.steps,
          turns: det.turnCount,
          yaw: det.turns.heading === null ? null : Math.round(((det.turns.heading % 360) + 360) % 360),
        }),
      250,
    );
    return () => {
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('deviceorientation', onOrientation);
      window.clearInterval(timer);
    };
  }, [phase]);

  const start = async () => {
    setError('');
    if (!(await requestMotionPermission())) return setError('Motion access was refused. Allow “Motion & Orientation Access” for this site in the browser settings, then try again.');
    data.current = { t0: performance.now(), motion: [], orientation: [] };
    detectors.current = { steps: new StepCounter(), turns: new TurnDetector(), turnCount: 0 };
    setMarks([{ tMs: 0, kind: 'start' }]);
    setPhase('recording');
  };
  const mark = (kind: Mark['kind']) => setMarks((m) => [...m, { tMs: Math.round(performance.now() - data.current.t0), kind }]);
  const stop = () => {
    mark('end');
    setPhase('done');
  };

  const recording = (): WalkRecording => ({
    version: 1,
    name: name.trim() || `walk ${new Date().toISOString().slice(0, 16)}`,
    device: navigator.userAgent,
    recordedAt: new Date().toISOString(),
    ...(note.trim() ? { note: note.trim() } : {}),
    motion: data.current.motion,
    orientation: data.current.orientation,
    marks,
    truth: { steps: Number(counted) || 0, ...(Number(meters) > 0 ? { distanceM: Number(meters) } : {}) },
    ...(route ? { route: route.track.points.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 })) } : {}),
  });
  const score = phase === 'done' && Number(counted) > 0 ? scoreReplay(recording(), replayWalk(recording())) : null;
  const download = () => {
    const rec = recording();
    const blob = new Blob([JSON.stringify(rec) + '\n'], { type: 'application/json' });
    const file = `walk-${rec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.json`;
    const share = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    const f = new File([blob], file, { type: 'application/json' });
    if (share.canShare?.({ files: [f] })) return void navigator.share({ files: [f], title: file }).catch(() => undefined);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const turnsMarked = marks.filter((m) => m.kind === 'turn').length;
  const stickersMarked = marks.filter((m) => m.kind === 'sticker').length;

  return (
    <main className="min-h-dvh bg-white p-4 font-[family-name:var(--ui-font)] text-black">
      <h1 className="text-2xl font-bold">Record a walk</h1>
      <p className="mt-1 text-sm text-neutral-600">
        For testing Auto mode. Hold the phone as you would while navigating. Tap <strong>Turn</strong> as you go round each corner and <strong>Sticker</strong> when you pass a sticker. Count your steps.
      </p>

      {phase === 'ready' && (
        <div className="mt-4 grid gap-3">
          <label className="grid gap-1 text-sm">
            Start (optional)
            <select className={field} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Start">
              <option value="">No route</option>
              {allStickers(campus).map((q) => (
                <option key={q.shortId} value={`qr:${q.shortId}`}>
                  Sticker {q.shortId} · {q.label}
                </option>
              ))}
              {pickableRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {roomTitle(r)}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Destination (optional)
            <select className={field} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Destination">
              <option value="">No route</option>
              {pickableRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {roomTitle(r)}
                </option>
              ))}
            </select>
          </label>
          {route && (
            <p className="rounded bg-neutral-100 p-2 text-sm">
              Route: {Math.round(route.track.length)} m, {route.corners.length} corner{route.corners.length === 1 ? '' : 's'} (
              {route.corners.map((c) => `${c.angleDeg > 0 ? 'right' : 'left'} at ${Math.round(c.distanceM)} m`).join(', ') || 'straight'}).
            </p>
          )}
          <button type="button" className={`${btn} bg-black text-white`} onClick={() => void start()}>
            Start recording
          </button>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
        </div>
      )}

      {phase === 'recording' && (
        <div className="mt-4 grid gap-3">
          <p className="grid grid-cols-2 gap-1 rounded bg-neutral-100 p-3 font-mono text-sm" role="status" aria-label="Recording">
            <span>{live.seconds} s</span>
            <span>{live.samples} samples</span>
            <span>{live.steps} steps (detected)</span>
            <span>{live.turns} turns (detected)</span>
            <span>yaw {live.yaw ?? '–'}°</span>
            <span>
              {turnsMarked} turn / {stickersMarked} sticker taps
            </span>
          </p>
          <button type="button" className={`${btn} min-h-24 bg-indigo-600 text-white`} onClick={() => mark('turn')}>
            Turn
          </button>
          <button type="button" className={`${btn} border border-neutral-400`} onClick={() => mark('sticker')}>
            Sticker
          </button>
          <button type="button" className={`${btn} bg-red-700 text-white`} onClick={stop}>
            Stop (at the door)
          </button>
        </div>
      )}

      {phase === 'done' && (
        <div className="mt-4 grid gap-3">
          <label className="grid gap-1 text-sm">
            Steps you counted
            <input className={field} inputMode="numeric" value={counted} onChange={(e) => setCounted(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="grid gap-1 text-sm">
            Distance walked in meters (optional)
            <input className={field} inputMode="decimal" value={meters} onChange={(e) => setMeters(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Name
            <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. main corridor to library, phone in hand" />
          </label>
          <label className="grid gap-1 text-sm">
            Note (optional)
            <input className={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. busy corridor, walked slowly" />
          </label>
          {score && (
            <p className="rounded bg-neutral-100 p-3 text-sm" role="status" aria-label="Replay">
              Replay: {replayWalk(recording()).steps} steps detected ({score.stepErrorPct.toFixed(1)}% off), turns found {score.turnsFound} of {score.turnsMarked}
              {score.extraTurns ? `, ${score.extraTurns} extra` : ''}.
            </p>
          )}
          <button type="button" className={`${btn} bg-black text-white`} disabled={!counted} onClick={download}>
            Save the recording
          </button>
          <p className="text-xs text-neutral-600">Put the file in packages/core/samples/walks/ and commit it: the tests replay every walk there.</p>
          <button type="button" className={`${btn} border border-neutral-400`} onClick={() => setPhase('ready')}>
            Record another
          </button>
        </div>
      )}
    </main>
  );
}
