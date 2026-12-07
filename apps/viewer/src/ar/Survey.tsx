// Survey.tsx — /survey: walk the building with an AR phone and record where things really are, for
// the Studio. Line up at a sticker (tap the floor below it, face it), then "Mark here" at corners,
// doors and stickers; the path you walk is traced every meter. Lining up again at another sticker
// records the drift. Download the file: positions are in the floor's own meters (as drawn in the Studio).
//
// Loaded only when opened (with three.js), never precached for offline use.
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { allStickers, unplacePoint, type Point, type SurveyFile } from '@campus-nav/core';
import { campus } from '../data/floor';
import { isArSupported } from '../nav/modes';
import { startArSession, type XRSessionLike } from '../nav/ar';
import { useTheme } from '../theme/useTheme';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';
import type { SurveyResult } from './ArExperience';

const btn = 'min-h-12 rounded-xl px-4 text-base font-semibold disabled:opacity-40';

/** Campus meters → the floor's own meters (what the Studio draws in). */
function toFloorMeters(floorId: string, p: Point): Point {
  const b = campus.manifest.buildings.find((x) => x.floors.some((f) => f.id === floorId));
  const q = b ? unplacePoint(p, b.placement) : p;
  return { x: Math.round(q.x * 100) / 100, y: Math.round(q.y * 100) / 100 };
}

export function surveyFile(r: SurveyResult): SurveyFile {
  return {
    kind: 'campus-nav-survey',
    version: 1,
    campusId: campus.manifest.campusId,
    floorId: r.floorId,
    stickerId: r.stickerId,
    points: r.points.map((p) => ({ ...p, ...toFloorMeters(r.floorId, p) })),
    trace: r.trace.map((p) => toFloorMeters(r.floorId, p)),
    drift: r.drift,
  };
}

export default function Survey() {
  const stickers = useMemo(() => allStickers(campus), []);
  const [stickerId, setStickerId] = useState(stickers[0]?.shortId ?? '');
  const [supported, setSupported] = useState<boolean | null>(null);
  const [session, setSession] = useState<XRSessionLike | null>(null);
  const [View, setView] = useState<ComponentType<Parameters<typeof import('./ArExperience').default>[0]> | null>(null);
  const [result, setResult] = useState<SurveyFile | null>(null);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const anchor = stickers.find((s) => s.shortId === stickerId) ?? null;

  useEffect(() => {
    void isArSupported().then(setSupported);
    void import('./ArExperience').then((m) => setView(() => m.default));
  }, []);

  const start = () => {
    const root = rootRef.current;
    if (!root || !anchor) return;
    root.style.display = 'block';
    setError('');
    startArSession(root)
      .then((s) => {
        const onEnd = () => {
          s.removeEventListener('end', onEnd);
          root.style.display = 'none';
          setSession(null);
        };
        s.addEventListener('end', onEnd);
        setSession(s);
      })
      .catch((e: unknown) => {
        root.style.display = 'none';
        setError(`AR couldn’t start: ${e instanceof Error ? e.message : String(e)}`);
      });
  };

  const json = result ? JSON.stringify(result, null, 2) : '';
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = `survey-${result!.floorId}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <main className="mx-auto grid max-w-lg grid-cols-[minmax(0,1fr)] gap-4 overflow-x-hidden p-4 font-[family-name:var(--ui-font)] text-[var(--ui-text)]">
      <h1 className="text-2xl font-bold">Survey with AR</h1>
      <p className="text-sm text-[var(--ui-muted)]">
        Record where corners, doors and stickers really are. Stand at a sticker, start, tap the floor right below the sticker, then face it. Walk and tap “Mark here” at each spot. Line up again at
        other stickers to measure drift. Download the file for the Studio.
      </p>
      {supported === false && (
        <p role="alert" className="rounded-xl bg-[var(--ui-warning)] p-3 text-sm text-[var(--ui-warning-text)]">
          This phone or browser can’t run AR (it needs an ARCore Android phone with Chrome).
        </p>
      )}
      <label className="grid min-w-0 gap-1 text-sm font-semibold">
        Sticker you are standing at
        <select value={stickerId} onChange={(e) => setStickerId(e.target.value)} className="min-h-11 w-full min-w-0 rounded border border-[var(--ui-border)] px-2 font-normal">
          {stickers.map((s) => (
            <option key={s.shortId} value={s.shortId}>
              {s.label} ({s.shortId})
            </option>
          ))}
        </select>
      </label>
      <button type="button" className={`${btn} bg-[var(--ui-primary)] text-[var(--ui-primary-text)]`} onClick={start} disabled={!supported || !anchor || !View} data-testid="survey-start">
        Start survey
      </button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {result && (
        <section className="grid gap-2" data-testid="survey-result">
          <h2 className="text-lg font-bold">
            {result.points.length} marked · {result.trace.length} trace points · {result.drift.length} drift checks
          </h2>
          <button type="button" className={`${btn} bg-[var(--ui-surface)]`} onClick={download}>
            Download JSON
          </button>
          <textarea readOnly value={json} rows={10} className="rounded border border-[var(--ui-border)] p-2 font-mono text-xs" aria-label="Survey file" />
        </section>
      )}
      <div ref={rootRef} style={{ display: 'none' }} className="fixed inset-0 z-[3000]">
        {session && View && anchor && <View session={session} campus={campus} theme={theme} reducedMotion={reducedMotion} anchor={anchor} survey={{ onDone: (r) => setResult(surveyFile(r)) }} onScan={() => {}} />}
      </div>
    </main>
  );
}
