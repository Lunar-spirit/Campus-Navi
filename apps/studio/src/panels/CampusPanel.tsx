// CampusPanel.tsx — the whole campus in the Studio: the floors bar (buildings, floors, outside), and
// the Campus tab (this floor's height, the building's place on the site, stairs / lift / entrance
// links, GPS points and stickers). All changes go through the core project functions.
import { useMemo, useState } from 'react';
import GpsPoints from './gpsPoints';
import PrintStickers from './PrintStickers';
import { stickerPrintState } from '../print/stickerLinks';
import { ShaftsPart } from './ShaftsPanel';
import GuidancePanel from './GuidancePanel';
import {
  addBuilding,
  addConnection,
  addFloor,
  autoLinkConnections,
  brokenConnections,
  deleteFloor,
  deleteSticker,
  linkCandidates,
  openOutdoor,
  projectFloorName,
  projectFloors,
  projectOf,
  removeConnection,
  setFloorDetails,
  setPlacement,
  suggestStickerSpots,
  switchFloor,
  updateConnection,
  updateSticker,
  OUTDOOR_ID,
  SHAFT_LINK_PREFIX,
  type ReadinessIssue,
  type StudioDoc,
} from '@campus-nav/core';

const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40';
const small = 'rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-40';
const field = 'mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm';

// ── Floors bar (above the map) ───────────────────────────

export function FloorBar({ doc, onEdit, ghost, onGhost, locks = [] }: { doc: StudioDoc; onEdit: (d: StudioDoc) => void; ghost: boolean; onGhost: (on: boolean) => void; locks?: Array<{ floorId: string; email: string; mine: boolean }> }) {
  /** Who is editing a floor right now, as a small mark on its button. */
  const lockMark = (floorId: string) => {
    const l = locks.find((x) => x.floorId === floorId);
    return l && <span title={l.mine ? 'You are editing this floor' : `${l.email} is editing this floor`} aria-label={l.mine ? '(you are editing)' : `(${l.email} is editing)`}>{l.mine ? ' ✎' : ' 🔒'}</span>;
  };
  const floors = projectFloors(doc);
  const buildings = projectOf(doc).buildings;
  const [naming, setNaming] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-200 bg-white px-3 py-1.5 text-sm" role="toolbar" aria-label="Floors">
      {buildings.map((b) => (
        <div key={b.id} className="flex items-center gap-1" role="group" aria-label={b.name}>
          <span className="mr-1 font-semibold text-slate-600">{b.name}</span>
          {floors
            .filter((f) => f.buildingId === b.id)
            .map((f) => (
              <button
                key={f.floor.id}
                aria-pressed={f.active}
                data-floor={f.floor.id}
                onClick={() => onEdit(switchFloor(doc, f.floor.id))}
                className={`rounded px-2 py-0.5 ${f.active ? 'bg-indigo-600 text-white' : 'bg-slate-100 hover:bg-slate-200'}`}
                title={`${f.floorLabel} (${f.elevationM} m)`}
              >
                {f.floorLabel}
                {lockMark(f.floor.id)}
              </button>
            ))}
          <button className="rounded px-1.5 py-0.5 text-indigo-700 hover:bg-indigo-50" onClick={() => onEdit(addFloor(doc, b.id))} title={`Add a floor above the top floor of ${b.name}`} aria-label={`Add floor to ${b.name}`}>
            + Floor
          </button>
        </div>
      ))}
      <button
        aria-pressed={doc.floor.id === OUTDOOR_ID}
        data-floor={OUTDOOR_ID}
        onClick={() => onEdit(openOutdoor(doc))}
        className={`rounded px-2 py-0.5 ${doc.floor.id === OUTDOOR_ID ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'}`}
        title="The site around the buildings: outdoor paths, entrances, building positions and GPS"
      >
        Outside
        {lockMark(OUTDOOR_ID)}
      </button>
      {naming === null ? (
        <button className="rounded px-1.5 py-0.5 text-indigo-700 hover:bg-indigo-50" onClick={() => setNaming('')}>
          + Building
        </button>
      ) : (
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            onEdit(addBuilding(doc, naming));
            setNaming(null);
          }}
        >
          <input autoFocus aria-label="New building name" className="w-40 rounded border border-slate-300 px-2 py-0.5" placeholder="Building name" value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setNaming(null)} />
          <button className={small}>Add</button>
        </form>
      )}
      {doc.floor.id !== OUTDOOR_ID && (
        <label className="ml-auto flex items-center gap-1.5 text-slate-600" title="Show the floor below (or above) faintly, to line up stairs and lifts">
          <input type="checkbox" checked={ghost} onChange={(e) => onGhost(e.target.checked)} />
          Onion skin
        </label>
      )}
    </div>
  );
}

// ── Campus tab ──────────────────────────────────────────

interface CampusProps {
  doc: StudioDoc;
  onEdit: (d: StudioDoc) => void;
  selectedNodeId: string | null;
  showSpots: boolean;
  onShowSpots: (on: boolean) => void;
  onPickGps: (index: number) => void;
  onStickerTool: () => void;
  onShowSticker: (shortId: string) => void;
  onShowRoom: (floorId: string, roomId: string) => void;
  /** Guidance modes: why this person can't change them (null = they can), and where a readiness issue is. */
  guidanceLocked: string | null;
  onShowIssue: (issue: ReadinessIssue) => void;
}

export function CampusPanel(p: CampusProps) {
  const { doc, onEdit } = p;
  const outdoor = doc.floor.id === OUTDOOR_ID;
  return (
    <div className="grid gap-5">
      <ShaftsPart doc={doc} onEdit={onEdit} onShowRoom={p.onShowRoom} />
      {!outdoor && <FloorPart doc={doc} onEdit={onEdit} />}
      <LinksPart {...p} />
      {outdoor ? <SitePart {...p} /> : null}
      <StickersPart {...p} />
      <GuidancePanel doc={doc} onEdit={onEdit} locked={p.guidanceLocked} onShowIssue={p.onShowIssue} />
    </div>
  );
}

function FloorPart({ doc, onEdit }: { doc: StudioDoc; onEdit: (d: StudioDoc) => void }) {
  const others = projectFloors(doc).filter((f) => !f.active && f.buildingId === doc.floor.buildingId);
  return (
    <section className="grid gap-2" aria-label="This floor">
      <h2 className="font-semibold">{projectFloorName(doc, doc.floor.id)}</h2>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-sm font-medium">
          Floor name
          <input className={field} value={doc.floorLabel} onChange={(e) => onEdit(setFloorDetails(doc, doc.floor.id, { label: e.target.value }))} />
        </label>
        <label className="text-sm font-medium">
          Height (m)
          <input type="number" step="0.1" className={field} value={doc.elevationM} onChange={(e) => onEdit(setFloorDetails(doc, doc.floor.id, { elevationM: Number(e.target.value) || 0 }))} />
        </label>
      </div>
      {others.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-600">Other floors of this building</summary>
          <ul className="mt-1 grid gap-1">
            {others.map((f) => (
              <li key={f.floor.id} className="flex items-center justify-between gap-2">
                <span>
                  {f.floorLabel} · {f.elevationM} m · {f.floor.rooms.length} rooms
                </span>
                <button
                  className={`${small} text-red-700`}
                  onClick={() => window.confirm(`Delete ${f.floorLabel} and everything drawn on it? (Undo brings it back.)`) && onEdit(deleteFloor(doc, f.floor.id))}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function LinksPart({ doc, onEdit, selectedNodeId }: CampusProps) {
  const [message, setMessage] = useState('');
  const here = doc.floor.id;
  const links = projectOf(doc).connections.filter((c) => !c.id.startsWith(SHAFT_LINK_PREFIX) && (c.from.floorId === here || c.to.floorId === here)); // named stairs / lifts are listed above
  const broken = new Set(brokenConnections(doc).map((c) => c.id));
  const node = selectedNodeId ? doc.floor.nodes.find((n) => n.id === selectedNodeId) : undefined;
  const candidates = useMemo(() => (node ? linkCandidates(doc, node.id).slice(0, 6) : []), [doc, node]);
  const otherEnd = (c: (typeof links)[number]) => (c.from.floorId === here ? c.to : c.from);
  const thisEnd = (c: (typeof links)[number]) => (c.from.floorId === here ? c.from : c.to);
  const kindName = { stairs: 'Stairs', elevator: 'Lift', entrance: 'Entrance' } as const;
  return (
    <section className="grid gap-2" aria-label="Links">
      <h2 className="font-semibold">Entrances and other links</h2>
      <p className="text-xs text-slate-500">Entrances join a building to the outside. Mark a path point as Entrance (select it in Edit), then link it. Stairs and lifts link by name (above); links made by hand show here too.</p>
      <button
        className={btn}
        onClick={() => {
          const r = autoLinkConnections(doc);
          onEdit(r.doc);
          setMessage(r.added ? `Linked ${r.added} stairs / lifts / entrances.` : 'Nothing new to link. Stairs and lifts must be within 3 m of each other on neighbouring floors; entrances within 6 m of an outdoor entrance point.');
        }}
      >
        Link entrances and marked points automatically
      </button>
      {message && (
        <p className="text-xs text-slate-600" role="status">
          {message}
        </p>
      )}
      {node && ['stairs', 'elevator', 'entrance'].includes(node.kind) && (
        <div className="rounded border border-indigo-200 bg-indigo-50 p-2 text-sm">
          <p className="font-medium">Link the selected {kindName[node.kind as keyof typeof kindName].toLowerCase()} to…</p>
          {candidates.length === 0 && <p className="text-xs text-slate-600">No matching point on another floor yet.</p>}
          <ul className="mt-1 grid gap-1">
            {candidates.map((c) => (
              <li key={c.floorId + c.nodeId} className="flex items-center justify-between gap-2">
                <span className="text-xs">
                  {c.label} <span className="text-slate-500">({c.distanceM.toFixed(1)} m)</span>
                </span>
                <button
                  className={small}
                  onClick={() =>
                    onEdit(addConnection(doc, { kind: node.kind as 'stairs' | 'elevator' | 'entrance', from: { floorId: here, nodeId: node.id }, to: { floorId: c.floorId, nodeId: c.nodeId }, stepFree: node.kind !== 'stairs' }))
                  }
                >
                  Link
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {links.length > 0 && (
        <ul className="grid gap-1.5" aria-label="Links on this floor">
          {links.map((c) => (
            <li key={c.id} className={`rounded border p-2 text-xs ${broken.has(c.id) ? 'border-red-200 bg-red-50' : 'border-slate-200'}`}>
              <div className="flex items-center justify-between gap-2">
                <span>
                  <strong>{kindName[c.kind]}</strong> {thisEnd(c).nodeId.split('-').pop()} → {projectFloorName(doc, otherEnd(c).floorId)}
                  {broken.has(c.id) && <span className="text-red-700"> (a point was deleted)</span>}
                </span>
                <button className={`${small} text-red-700`} onClick={() => onEdit(removeConnection(doc, c.id))} aria-label={`Remove link ${c.id}`}>
                  Remove
                </button>
              </div>
              <div className="mt-1 flex items-center gap-3">
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={c.stepFree} onChange={(e) => onEdit(updateConnection(doc, c.id, { stepFree: e.target.checked }))} />
                  Step-free
                </label>
                <label className="flex items-center gap-1">
                  Time
                  <input
                    type="number"
                    min={1}
                    className="w-14 rounded border border-slate-300 px-1 py-0.5"
                    placeholder="auto"
                    value={c.timeS ?? ''}
                    onChange={(e) => onEdit(updateConnection(doc, c.id, { timeS: Number(e.target.value) > 0 ? Number(e.target.value) : undefined }))}
                  />
                  s
                </label>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SitePart({ doc, onEdit, onPickGps }: CampusProps) {
  const p = projectOf(doc);
  const num = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return (
    <>
      <section className="grid gap-2" aria-label="Buildings on the site">
        <h2 className="font-semibold">Buildings on the site</h2>
        <p className="text-xs text-slate-500">Move and turn each building so it sits on the site plan (meters; turn is clockwise).</p>
        {p.buildings.map((b) => (
          <div key={b.id} className="grid grid-cols-[1fr_4rem_4rem_4rem] items-end gap-1.5 text-xs">
            <span className="pb-1.5 font-medium">{b.name}</span>
            {(['x', 'y'] as const).map((k) => (
              <label key={k}>
                {k.toUpperCase()}
                <input
                  type="number"
                  step="0.5"
                  aria-label={`${b.name} ${k}`}
                  className="w-full rounded border border-slate-300 px-1 py-1"
                  value={b.placement.offset[k]}
                  onChange={(e) => onEdit(setPlacement(doc, b.id, { ...b.placement, offset: { ...b.placement.offset, [k]: num(e.target.value) } }))}
                />
              </label>
            ))}
            <label>
              Turn °
              <input
                type="number"
                step="1"
                aria-label={`${b.name} turn`}
                className="w-full rounded border border-slate-300 px-1 py-1"
                value={b.placement.rotationDeg}
                onChange={(e) => onEdit(setPlacement(doc, b.id, { ...b.placement, rotationDeg: num(e.target.value) }))}
              />
            </label>
          </div>
        ))}
      </section>
      <GpsPoints doc={doc} onEdit={onEdit} onPickGps={onPickGps} />
    </>
  );
}

function StickersPart({ doc, onEdit, showSpots, onShowSpots, onStickerTool, onShowSticker }: CampusProps) {
  const spots = useMemo(() => suggestStickerSpots(doc.floor), [doc.floor]);
  return (
    <section className="grid gap-2" aria-label="Stickers">
      <h2 className="font-semibold">QR stickers on this floor</h2>
      <p className="text-xs text-slate-500">
        Use the Sticker tool and click a wall next to a corridor: it faces the corridor automatically. Suggested spots: junctions, stairs, lifts, entrances and every 15–20 m.
      </p>
      <div className="flex flex-wrap gap-2">
        <button className={btn} onClick={onStickerTool}>
          Place stickers
        </button>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={showSpots} onChange={(e) => onShowSpots(e.target.checked)} />
          Show {spots.length} suggested spot{spots.length === 1 ? '' : 's'}
        </label>
      </div>
      <PrintStickers doc={doc} onEdit={onEdit} />
      <ul className="grid gap-1.5" aria-label="Stickers on this floor">
        {doc.floor.qrRecords.map((q) => (
          <li key={q.shortId} className="rounded border border-slate-200 p-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <button className="font-mono font-semibold text-indigo-700 underline" onClick={() => onShowSticker(q.shortId)}>
                {q.shortId}
              </button>
              <span className="text-slate-500">faces {Math.round(q.bearing)}°</span>
              <PrintBadge doc={doc} q={q} />
              <button className={`${small} text-red-700`} onClick={() => onEdit(deleteSticker(doc, q.shortId))}>
                Delete
              </button>
            </div>
            <input aria-label={`Sticker ${q.shortId} label`} className="mt-1 w-full rounded border border-slate-300 px-1.5 py-0.5" value={q.label} onChange={(e) => onEdit(updateSticker(doc, q.shortId, { label: e.target.value || q.label }))} />
            <div className="mt-1 flex gap-3">
              <label className="flex items-center gap-1">
                Height
                <input type="number" step="0.1" min={0.3} className="w-14 rounded border border-slate-300 px-1 py-0.5" value={q.heightM} onChange={(e) => Number(e.target.value) > 0 && onEdit(updateSticker(doc, q.shortId, { heightM: Number(e.target.value) }))} />
                m
              </label>
              <label className="flex items-center gap-1">
                Size
                <input type="number" step="10" min={30} className="w-16 rounded border border-slate-300 px-1 py-0.5" value={q.sizeMm} onChange={(e) => Number(e.target.value) > 0 && onEdit(updateSticker(doc, q.shortId, { sizeMm: Number(e.target.value) }))} />
                mm
              </label>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PrintBadge({ doc, q }: { doc: StudioDoc; q: StudioDoc['floor']['qrRecords'][number] }) {
  const state = stickerPrintState(doc, q);
  if (state === 'printed') return <span className="text-emerald-700" title="Printed, and unchanged since">printed</span>;
  return <span className={`rounded px-1 font-semibold ${state === 'new' ? 'bg-sky-100 text-sky-900' : 'bg-amber-100 text-amber-900'}`} title={state === 'new' ? 'Not printed yet' : 'Changed since it was printed: print it again'}>{state === 'new' ? 'to print' : 'reprint'}</span>;
}
