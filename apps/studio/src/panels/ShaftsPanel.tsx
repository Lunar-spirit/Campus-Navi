// ShaftsPanel.tsx — "Stairs & lifts": every staircase and lift with the floors it connects (linked by
// name, see core editor/shafts.ts), its gaps and problems, Show buttons, and its options. Also the
// "Copy to all floors" box shown when a stairs / lift room is selected.
import { useMemo, useState } from 'react';
import { copyRoomToAllFloors, isShaftRoom, listShafts, projectOf, setShaftOptions, shaftKey, shaftName, shortFloorLabel, type Shaft, type StudioDoc } from '@campus-nav/core';

const small = 'rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-40';
const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40';

const kindName = (g: Pick<Shaft, 'kind'>) => (g.kind === 'stairs' ? 'Stairs' : 'Lift');

/** The problems of one staircase / lift, in plain words. */
function shaftWarnings(g: Shaft, floorsInBuilding: number): string[] {
  const out: string[] = [];
  if (g.floors.length === 1 && floorsInBuilding > 1) out.push(`Only on ${g.floors[0].floorLabel}: copy it to the other floors.`);
  for (const gap of g.gaps) out.push(`Missing on ${gap.floorLabel}.`);
  for (const f of g.floors) if (!f.doorNodeId && g.floors.length > 1) out.push(`On ${f.floorLabel} it isn't on a path yet: draw a path past its door.`);
  for (const far of g.farApart) out.push(`On ${far.upper.floorLabel} it is ${far.distanceM.toFixed(1)} m away from ${far.lower.floorLabel}.`);
  for (const dup of g.duplicates) out.push(`${dup.floorLabel} has two called “${g.name}”.`);
  return out;
}

export function ShaftsPart({ doc, onEdit, onShowRoom }: { doc: StudioDoc; onEdit: (d: StudioDoc) => void; onShowRoom: (floorId: string, roomId: string) => void }) {
  const shafts = useMemo(() => listShafts(doc), [doc]);
  const buildings = projectOf(doc).buildings;
  const floorsIn = (b: string) => (doc.floor.buildingId === b ? 1 : 0) + projectOf(doc).floors.filter((f) => f.floor.buildingId === b).length;
  return (
    <section className="grid gap-2" aria-label="Stairs & lifts">
      <h2 className="font-semibold">Stairs &amp; lifts</h2>
      <p className="text-xs text-slate-500">
        Draw a room of type <strong>Stairs</strong> or <strong>Lift</strong> and give it a name, e.g. “Stairs A”. Rooms with the same name on other floors of the building link
        by themselves. Draw it once, select it and click <strong>Copy to all floors</strong>.
      </p>
      {shafts.length === 0 && <p className="rounded bg-slate-50 p-2 text-xs text-slate-600">No stairs or lifts drawn yet.</p>}
      <ul className="grid gap-2" aria-label="Staircases and lifts">
        {shafts.map((g) => {
          const warnings = shaftWarnings(g, floorsIn(g.buildingId));
          const linked = g.connectionIds.length > 0;
          return (
            <li key={g.key} className={`rounded border p-2 text-sm ${warnings.length ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`} data-shaft={g.name}>
              <p className="font-medium">
                {g.name}: {g.floors.map((f) => shortFloorLabel(f.floorLabel)).join(', ')}
                <span className="ml-1 text-xs font-normal text-slate-500">
                  {kindName(g)}
                  {buildings.length > 1 ? ` · ${g.buildingName}` : ''}
                </span>
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <span className="text-xs text-slate-500">Show:</span>
                {g.floors.map((f) => (
                  <button key={f.floorId} className={`${small} ${f.active ? 'bg-indigo-50' : ''}`} onClick={() => onShowRoom(f.floorId, f.roomId)} aria-label={`Show ${g.name} on ${f.floorLabel}`}>
                    {shortFloorLabel(f.floorLabel)}
                  </button>
                ))}
              </div>
              {warnings.length > 0 && (
                <ul className="mt-1 list-disc pl-4 text-xs text-amber-900" aria-label={`Problems with ${g.name}`}>
                  {warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <label className="flex items-center gap-1">
                  Direction
                  <select
                    className="rounded border border-slate-300 px-1 py-0.5"
                    disabled={!linked}
                    value={g.options.oneWay ?? 'both'}
                    aria-label={`${g.name} direction`}
                    onChange={(e) => onEdit(setShaftOptions(doc, g.key, { oneWay: e.target.value === 'both' ? null : (e.target.value as 'up' | 'down') }))}
                  >
                    <option value="both">Both ways</option>
                    <option value="up">Up only</option>
                    <option value="down">Down only</option>
                  </select>
                </label>
                <label className="flex items-center gap-1">
                  <input type="checkbox" disabled={!linked} checked={g.options.closed} onChange={(e) => onEdit(setShaftOptions(doc, g.key, { closed: e.target.checked }))} />
                  Closed
                </label>
                <label className="flex items-center gap-1">
                  <input type="checkbox" disabled={!linked} checked={g.options.stepFree} onChange={(e) => onEdit(setShaftOptions(doc, g.key, { stepFree: e.target.checked }))} />
                  Step-free
                </label>
              </div>
              {!linked && <p className="mt-1 text-xs text-slate-500">Options appear once it is on two floors.</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Shown under a selected stairs / lift room: which floors it links, and "Copy to all floors". */
export function ShaftRoomBox({ doc, roomId, onEdit }: { doc: StudioDoc; roomId: string; onEdit: (d: StudioDoc) => void }) {
  const [message, setMessage] = useState('');
  const room = doc.floor.rooms.find((r) => r.id === roomId);
  if (!room || !isShaftRoom(room)) return null;
  const key = shaftKey(doc.floor.buildingId, room.type, shaftName(room));
  const g = listShafts(doc).find((x) => x.key === key);
  const floorsHere = projectOf(doc).floors.filter((f) => f.floor.buildingId === doc.floor.buildingId).length + 1;
  return (
    <div className="grid gap-2 rounded border border-indigo-200 bg-indigo-50 p-2 text-sm">
      <p>
        <strong>{shaftName(room)}</strong>{' '}
        {g && g.floors.length > 1 ? `links floors ${g.floors.map((f) => shortFloorLabel(f.floorLabel)).join(', ')}.` : 'is only on this floor.'}
      </p>
      <p className="text-xs text-slate-600">Same type and name on another floor of this building = the same {room.type === 'stairs' ? 'stairs' : 'lift'}.</p>
      <button
        className={btn}
        disabled={floorsHere < 2}
        onClick={() => {
          const r = copyRoomToAllFloors(doc, room.id);
          onEdit(r.doc);
          setMessage(r.floors.length ? `Copied to ${r.floors.join(', ')}.` : 'Every floor already has it.');
        }}
      >
        Copy to all floors
      </button>
      {floorsHere < 2 && <p className="text-xs text-slate-500">Add floors first (“+ Floor” above the map).</p>}
      {message && (
        <p className="text-xs text-slate-700" role="status">
          {message}
        </p>
      )}
    </div>
  );
}
