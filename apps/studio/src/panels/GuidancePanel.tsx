// GuidancePanel.tsx — Campus tab → Guidance modes: whether phones offer AR (phones that support it)
// and the Camera guide (every phone), for the whole campus, with Inherit / On / Off per building and
// floor. Turning a mode on is never blocked, but a readiness list shows what makes it work badly
// (each with "Show me"). Only owners and publishers can change these (the database refuses others);
// changes reach phones with the next Publish.
import { useMemo, useState } from 'react';
import {
  GUIDANCE_LABELS,
  GUIDANCE_MODES,
  OUTDOOR_ID,
  docGuidance,
  docReadiness,
  overrideChoice,
  projectFloors,
  projectOf,
  resolve,
  setDocGuidance,
  type GuidanceMode,
  type GuidanceScope,
  type OverrideChoice,
  type ReadinessIssue,
  type StudioDoc,
} from '@campus-nav/core';

const small = 'rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-40';
const select = 'rounded border border-slate-300 bg-white px-1 py-0.5 text-xs disabled:opacity-50';

interface Props {
  doc: StudioDoc;
  onEdit: (d: StudioDoc) => void;
  /** Why this person can't change them (not an owner or publisher), or null. */
  locked: string | null;
  onShowIssue: (issue: ReadinessIssue) => void;
}

const SHORT: Record<GuidanceMode, string> = { ar: 'AR', camera: 'Camera guide' };

export default function GuidancePanel({ doc, onEdit, locked, onShowIssue }: Props) {
  const g = docGuidance(doc);
  const [checked, setChecked] = useState<GuidanceMode[]>([]); // modes switched on in this session: their readiness shows
  const floors = projectFloors(doc);
  const buildings = [...projectOf(doc).buildings, ...(floors.some((f) => f.buildingId === OUTDOOR_ID) ? [{ id: OUTDOOR_ID, name: 'Outside' }] : [])];
  const issues = useMemo(() => checked.flatMap((m) => docReadiness(doc, m).map((i) => ({ ...i, mode: m }))), [doc, checked]);

  const change = (scope: GuidanceScope, mode: GuidanceMode, choice: OverrideChoice) => {
    onEdit(setDocGuidance(doc, scope, mode, choice));
    if (choice === 'on' && !checked.includes(mode)) setChecked([...checked, mode]);
  };

  const pick = (scope: Exclude<GuidanceScope, { kind: 'campus' }>, mode: GuidanceMode, effective: boolean, name: string) => (
    <label className="flex items-center gap-1" title={`${SHORT[mode]} on ${name}: ${effective ? 'on' : 'off'}`}>
      <span className="sr-only">
        {SHORT[mode]} on {name}
      </span>
      <select
        className={select}
        value={overrideChoice(g, scope, mode)}
        disabled={!!locked}
        onChange={(e) => change(scope, mode, e.target.value as OverrideChoice)}
        data-testid={`guidance-${scope.kind}-${scope.id}-${mode}`}
      >
        <option value="inherit">Inherit</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
      <span aria-hidden className={`w-6 text-center text-[11px] font-semibold ${effective ? 'text-emerald-700' : 'text-slate-400'}`}>
        {effective ? 'on' : 'off'}
      </span>
    </label>
  );

  return (
    <section className="grid gap-2" aria-label="Guidance modes" data-testid="guidance-panel">
      <h2 className="font-semibold">Guidance modes</h2>
      <p className="text-xs text-slate-500">
        Camera guidance on visitors’ phones. <b>AR</b> puts arrows on the real floor (Android phones that support it). The <b>Camera guide</b> draws a soft path over the camera picture on
        every phone. Both work best with stickers placed exactly. Changes reach phones when you publish.
      </p>
      {locked && (
        <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900" role="note" data-testid="guidance-locked">
          {locked}
        </p>
      )}
      <div className="grid gap-1">
        {GUIDANCE_MODES.map((mode) => (
          <label key={mode} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              role="switch"
              checked={g?.[mode] ?? false}
              disabled={!!locked}
              onChange={(e) => change({ kind: 'campus' }, mode, e.target.checked ? 'on' : 'off')}
              data-testid={`guidance-campus-${mode}`}
            />
            {GUIDANCE_LABELS[mode]}
          </label>
        ))}
      </div>
      <details className="text-sm" open={!!g && (Object.keys(g.buildings).length > 0 || Object.keys(g.floors).length > 0)}>
        <summary className="cursor-pointer text-slate-600">Per building and floor</summary>
        <table className="mt-1 w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500">
              <th className="font-normal">Where</th>
              <th className="font-normal">AR</th>
              <th className="font-normal">Camera guide</th>
            </tr>
          </thead>
          <tbody>
            {buildings.map((b) => (
              <BuildingRows key={b.id} b={b} floors={floors.filter((f) => f.buildingId === b.id)} pick={pick} eff={(fId, m) => resolve(g, b.id, fId, m).on} />
            ))}
          </tbody>
        </table>
        <p className="mt-1 text-[11px] text-slate-500">Inherit follows the building (for a floor) or the campus (for a building).</p>
      </details>
      {issues.length > 0 && (
        <div className="grid gap-1 rounded border border-amber-300 bg-amber-50 p-2" role="status" data-testid="guidance-readiness">
          <p className="text-xs font-semibold text-amber-900">
            Ready check: {issues.length} thing{issues.length === 1 ? '' : 's'} will make guidance less accurate (you can still publish)
          </p>
          <ul className="grid max-h-56 gap-1 overflow-y-auto">
            {issues.map((i) => (
              <li key={`${i.mode}:${i.id}`} className="flex items-start gap-2 text-xs text-amber-950" data-testid="guidance-issue" data-kind={i.kind}>
                <span className="flex-1">
                  <span className="font-semibold">{SHORT[i.mode]}:</span> {i.message}
                </span>
                <button className={small} onClick={() => onShowIssue(i)}>
                  Show me
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {checked.length > 0 && issues.length === 0 && (
        <p className="text-xs text-emerald-700" data-testid="guidance-ready">
          Ready check: stickers, walls and floors look good for {checked.map((m) => SHORT[m]).join(' and ')}.
        </p>
      )}
    </section>
  );
}

function BuildingRows({
  b,
  floors,
  pick,
  eff,
}: {
  b: { id: string; name: string };
  floors: Array<{ floor: { id: string }; floorLabel: string }>;
  pick: (scope: Exclude<GuidanceScope, { kind: 'campus' }>, mode: GuidanceMode, effective: boolean, name: string) => React.ReactNode;
  eff: (floorId: string, mode: GuidanceMode) => boolean;
}) {
  // A building's own effective value: what a floor with no override of its own would get.
  const bEff = (m: GuidanceMode) => eff('\u0000no-floor', m);
  return (
    <>
      <tr className="border-t border-slate-200">
        <td className="py-1 pr-1 font-semibold">{b.name}</td>
        {GUIDANCE_MODES.map((m) => (
          <td key={m}>{pick({ kind: 'building', id: b.id }, m, bEff(m), b.name)}</td>
        ))}
      </tr>
      {floors.map((f) => (
        <tr key={f.floor.id}>
          <td className="py-0.5 pl-3 pr-1 text-slate-600">{b.id === OUTDOOR_ID ? 'Paths' : f.floorLabel}</td>
          {GUIDANCE_MODES.map((m) => (
            <td key={m}>{pick({ kind: 'floor', id: f.floor.id }, m, eff(f.floor.id, m), `${b.name} ${f.floorLabel}`)}</td>
          ))}
        </tr>
      ))}
    </>
  );
}
