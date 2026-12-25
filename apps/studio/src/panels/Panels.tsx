// Panels.tsx — the right-hand side panel: edit the selection / floor, check, route test, files.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteEdge,
  deleteItems,
  itemName,
  deleteLandmark,
  deleteNode,
  deleteRoom,
  exportMap,
  generateWalls,
  importMap,
  fixIssue,
  lintFloor,
  lintLinks,
  lintShafts,
  draftExtrasIssues,
  planJourney,
  projectFloorName,
  projectFloors,
  studioCampus,
  nodeKey,
  renameBuilding,
  setEdgeFlags,
  setFloorDetails,
  OUTDOOR_ID,
  setNodeKind,
  updateRoomDetails,
  type LintIssue,
  type Node,
  type Point,
  type StudioDoc,
} from '@campus-nav/core';
import RoomForm from './RoomForm';
import { ShaftRoomBox } from './ShaftsPanel';
import { DecorForm } from './DecorPanel';
import type { Selection } from '../map/StudioMap';
import { download } from '../state/storage';

const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40';
const primary = 'rounded bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40';

// ── Edit ────────────────────────────────────────────────

export function EditPanel({ doc, selection, onEdit, onSelect, onCopy }: { doc: StudioDoc; selection: Selection | null; onEdit: (d: StudioDoc, mergeKey?: string) => void; onSelect: (s: Selection | null) => void; onCopy: () => void }) {
  if (selection?.kind === 'decor') {
    const decor = doc.floor.decor.find((d) => d.id === selection.id);
    if (decor) return <DecorForm key={decor.id} doc={doc} decor={decor} onEdit={onEdit} onCopy={onCopy} onDeleted={() => onSelect(null)} />;
  }
  if (selection?.kind === 'room') {
    const room = doc.floor.rooms.find((r) => r.id === selection.id);
    if (!room) return null;
    return (
      <div className="grid gap-3">
        <h2 className="font-semibold">Room</h2>
        <p className="text-xs text-slate-500">ID {room.id} · {room.doorNodes.length} door{room.doorNodes.length === 1 ? '' : 's'}</p>
        <RoomForm
          key={room.id}
          initial={{ label: room.label, name: room.name, type: room.type, aliases: room.aliases, hidden: room.hidden }}
          takenLabels={doc.floor.rooms.filter((r) => r.id !== room.id).map((r) => r.label)}
          theme={doc.theme}
          submitLabel="Save room"
          onSubmit={(d) => onEdit(updateRoomDetails(doc, room.id, d))}
        />
        <ShaftRoomBox key={`stairs-${room.id}`} doc={doc} roomId={room.id} onEdit={onEdit} />
        <button
          className={`${btn} text-red-700`}
          onClick={() => {
            onEdit(deleteRoom(doc, room.id));
            onSelect(null);
          }}
        >
          Delete room
        </button>
      </div>
    );
  }
  if (selection?.kind === 'node') {
    const node = doc.floor.nodes.find((n) => n.id === selection.id);
    if (!node) return null;
    const room = doc.floor.rooms.find((r) => r.doorNodes.includes(node.id));
    return (
      <div className="grid gap-3">
        <h2 className="font-semibold">{node.kind === 'door' ? `Door${room ? ` of ${room.label}` : ''}` : 'Path point'}</h2>
        <p className="text-xs text-slate-500">ID {node.id} · drag it on the map to move it</p>
        {node.kind !== 'door' && (
          <label className="text-sm font-medium">
            What is here
            <select className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm" value={node.kind} onChange={(e) => onEdit(setNodeKind(doc, node.id, e.target.value as Node['kind']))}>
              <option value="corridor">Corridor</option>
              <option value="junction">Junction</option>
              <option value="stairs">Stairs</option>
              <option value="elevator">Lift / elevator</option>
              <option value="entrance">Entrance</option>
            </select>
          </label>
        )}
        {node.kind === 'entrance' && <p className="text-xs text-slate-500">Link it to the outdoor entrance in the Campus tab.</p>}
        {(node.kind === 'stairs' || node.kind === 'elevator') && (
          <p className="text-xs text-slate-500">Stairs and lifts link by name: draw them as a room of type Stairs or Lift called e.g. “Stairs A” (Campus tab → Stairs &amp; lifts).</p>
        )}
        <button
          className={`${btn} text-red-700`}
          onClick={() => {
            onEdit(deleteNode(doc, node.id));
            onSelect(null);
          }}
        >
          Delete {node.kind === 'door' ? 'door' : 'point'}
        </button>
      </div>
    );
  }
  if (selection?.kind === 'edge') {
    const edge = doc.floor.edges.find((e) => e.id === selection.id);
    if (!edge) return null;
    const flag = (key: 'stepFree' | 'closed' | 'oneWay', label: string) => (
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={edge[key]} onChange={(e) => onEdit(setEdgeFlags(doc, edge.id, { [key]: e.target.checked }))} />
        {label}
      </label>
    );
    return (
      <div className="grid gap-3">
        <h2 className="font-semibold">Path line</h2>
        {flag('stepFree', 'Step-free (no stairs or steps)')}
        {flag('closed', 'Closed for now')}
        {flag('oneWay', 'One way only (in the drawing direction)')}
        <button
          className={`${btn} text-red-700`}
          onClick={() => {
            onEdit(deleteEdge(doc, edge.id));
            onSelect(null);
          }}
        >
          Delete line
        </button>
      </div>
    );
  }
  if (selection?.kind === 'landmark') {
    const l = doc.floor.landmarks.find((x) => x.id === selection.id);
    if (!l) return null;
    return (
      <div className="grid gap-3">
        <h2 className="font-semibold">Landmark: {l.name}</h2>
        <button
          className={`${btn} text-red-700`}
          onClick={() => {
            onEdit(deleteLandmark(doc, l.id));
            onSelect(null);
          }}
        >
          Delete landmark
        </button>
      </div>
    );
  }
  if (selection?.kind === 'wall' || selection?.kind === 'exit')
    return (
      <div className="grid gap-3">
        <h2 className="font-semibold">{itemName(doc.floor, selection)}</h2>
        <p className="text-xs text-slate-500">{selection.kind === 'wall' ? 'A wall drawn on its own. “Regenerate walls” in Check makes the walls of all rooms.' : 'Its kind, name and sign-off are in the Visitors tab.'}</p>
        <button
          className={`${btn} text-red-700`}
          onClick={() => {
            onEdit(deleteItems(doc, [selection]));
            onSelect(null);
          }}
        >
          Delete {selection.kind}
        </button>
      </div>
    );
  return <FloorSettings doc={doc} onEdit={onEdit} />;
}

function FloorSettings({ doc, onEdit }: { doc: StudioDoc; onEdit: (d: StudioDoc) => void }) {
  const field = 'mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm';
  const set = (patch: Partial<StudioDoc>) => onEdit({ ...doc, ...patch });
  const counts = `${doc.floor.rooms.length} rooms · ${doc.floor.nodes.filter((n) => n.kind !== 'door').length} path points · ${doc.floor.nodes.filter((n) => n.kind === 'door').length} doors · ${doc.floor.landmarks.length} landmarks · ${doc.floor.decor.length} decoration blocks`;
  return (
    <div className="grid gap-3">
      <h2 className="font-semibold">{doc.floor.id === OUTDOOR_ID ? 'Outside' : 'This floor'}</h2>
      <p className="text-xs text-slate-500">{counts}</p>
      <label className="text-sm font-medium">
        Campus name
        <input className={field} value={doc.campusName} onChange={(e) => set({ campusName: e.target.value })} />
      </label>
      {doc.floor.id !== OUTDOOR_ID && (
        <>
          <label className="text-sm font-medium">
            Building name
            <input className={field} value={doc.buildingName} onChange={(e) => onEdit(renameBuilding(doc, doc.floor.buildingId, e.target.value))} />
          </label>
          <label className="text-sm font-medium">
            Floor name
            <input className={field} value={doc.floorLabel} onChange={(e) => onEdit(setFloorDetails(doc, doc.floor.id, { label: e.target.value }))} />
          </label>
          <label className="text-sm font-medium">
            Floor height above ground (m)
            <input type="number" step="0.1" className={field} value={doc.elevationM} onChange={(e) => onEdit(setFloorDetails(doc, doc.floor.id, { elevationM: Number(e.target.value) || 0 }))} />
          </label>
        </>
      )}
      <p className="text-xs text-slate-500">
        IDs: campus <code>{doc.floor.campusId}</code>, building <code>{doc.floor.buildingId}</code>, floor <code>{doc.floor.id}</code>. Select something on the map to edit it. Buildings, links, GPS and stickers are in the Campus tab.
      </p>
    </div>
  );
}

// ── Check ───────────────────────────────────────────────

export function CheckPanel({ doc, onEdit, onShow }: { doc: StudioDoc; onEdit: (d: StudioDoc) => void; onShow: (issue: LintIssue) => void }) {
  const issues = useMemo(() => [...lintFloor(doc.floor, doc.theme), ...lintShafts(doc), ...lintLinks(doc)], [doc]);
  const [note, setNote] = useState('');
  const visitorIssues = useMemo(() => draftExtrasIssues(doc, Date.now()), [doc]);
  const errors = issues.filter((i) => i.severity === 'error').length;
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Check</h2>
        <button className={btn} onClick={() => onEdit(generateWalls(doc))} title="Rebuild walls from room outlines, with gaps at doors">
          Regenerate walls
        </button>
      </div>
      {issues.length === 0 ? (
        <p className="rounded bg-emerald-50 p-3 text-sm text-emerald-800">No problems found. Try a route in “Route test”, then export.</p>
      ) : (
        <p className="text-sm text-slate-600">
          {errors} problem{errors === 1 ? '' : 's'} to fix{issues.length - errors ? `, ${issues.length - errors} warning${issues.length - errors === 1 ? '' : 's'}` : ''}.
        </p>
      )}
      {note && (
        <p className="rounded bg-slate-100 p-2 text-sm" role="status">
          {note}
        </p>
      )}
      <ul className="grid gap-2" aria-label="Problems">
        {issues.map((i) => (
          <li key={i.id} className={`rounded border p-2 text-sm ${i.severity === 'error' ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`}>
            <p>
              <strong className={i.severity === 'error' ? 'text-red-700' : 'text-amber-800'}>{i.severity === 'error' ? 'Problem' : 'Warning'}: </strong>
              {i.message}
            </p>
            {i.target.id && (
              <button className="mt-1 text-xs font-semibold text-indigo-700 underline" onClick={() => onShow(i)}>
                Show me
              </button>
            )}
            {i.fix && (
              <button
                className="ml-3 mt-1 rounded bg-indigo-600 px-2 py-0.5 text-xs font-semibold text-white"
                onClick={() => {
                  const r = fixIssue(doc, i.fix!);
                  onEdit(r.doc);
                  setNote(r.note);
                }}
              >
                Fix: {i.fix.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      {visitorIssues.length > 0 && (
        <ul className="grid gap-2" aria-label="Visitors: closures, exits, tours, events">
          {visitorIssues.map((i, n) => (
            <li key={n} className={`rounded border p-2 text-sm ${i.severity === 'error' ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`}>
              <strong className={i.severity === 'error' ? 'text-red-700' : 'text-amber-800'}>{i.severity === 'error' ? 'Problem' : 'Warning'} (Visitors): </strong>
              {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Route test ──────────────────────────────────────────

interface RouteResult {
  steps: Array<{ text: string; change: boolean }>;
  walkM: number;
  timeS: number;
  legs: Array<{ floorId: string; nodeIds: string[] }>;
}

/** Route test across the whole campus: same routing, links and instructions as the phone app. */
export function RoutePanel({ doc, onRoute }: { doc: StudioDoc; onRoute: (line: Point[] | null) => void }) {
  const floors = projectFloors(doc).filter((f) => f.floor.rooms.length > 0);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [stepFree, setStepFree] = useState(false);
  const [result, setResult] = useState<RouteResult | { error: string } | null>(null);
  const field = 'mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm';
  // The part of the route on the floor being edited is drawn on the map (switch floors to see the rest).
  const legs = result && 'legs' in result ? result.legs : null;
  useEffect(() => {
    if (!legs) return;
    const leg = legs.find((l) => l.floorId === doc.floor.id);
    const nodes = new Map(doc.floor.nodes.map((n) => [n.id, n]));
    const line = leg ? leg.nodeIds.map((id) => nodes.get(id)).filter((n): n is Node => !!n) : [];
    onRoute(line.length > 1 ? line.map((n) => ({ x: n.x, y: n.y })) : null);
  }, [legs, doc.floor.id, doc.floor.nodes, onRoute]);
  const room = (value: string) => {
    const [floorId, roomId] = value.split('|');
    const f = floors.find((x) => x.floor.id === floorId);
    return f ? { floorId, room: f.floor.rooms.find((r) => r.id === roomId) } : null;
  };
  const run = () => {
    const a = room(from);
    const b = room(to);
    if (!a?.room || !b?.room) return;
    const fail = (error: string) => (setResult({ error }), onRoute(null));
    if (!a.room.doorNodes.length || !b.room.doorNodes.length) return fail('Both rooms need a door first (Door tool).');
    try {
      const campus = studioCampus(doc);
      const j = planJourney(campus, nodeKey(a.floorId, a.room.doorNodes[0]), nodeKey(b.floorId, b.room.doorNodes[0]), { stepFreeOnly: stepFree });
      if (!j)
        return fail(
          a.floorId === b.floorId
            ? 'No route: the paths between these rooms are not connected. See “Check”.'
            : `No route between these floors${stepFree ? ' without steps' : ''}. Link them with stairs or a lift of the same name on both floors (Campus tab → Stairs & lifts).`,
        );
      setResult({
        steps: j.steps.map((s) => ({ text: s.text, change: !!s.change })),
        walkM: j.route.walkM,
        timeS: j.route.timeS,
        legs: j.route.legs.map((l) => ({ floorId: l.floorId, nodeIds: l.nodeIds })),
      });
    } catch (e) {
      fail((e as Error).message);
    }
  };
  const roomSelect = (value: string, set: (v: string) => void, label: string) => (
    <select className={field} value={value} onChange={(e) => set(e.target.value)} aria-label={label}>
      <option value="">Choose a room…</option>
      {floors.map((f) => (
        <optgroup key={f.floor.id} label={projectFloorName(doc, f.floor.id)}>
          {[...f.floor.rooms]
            .sort((x, y) => x.label.localeCompare(y.label, undefined, { numeric: true }))
            .map((r) => (
              <option key={r.id} value={`${f.floor.id}|${r.id}`}>
                {r.label}
                {r.name ? ` · ${r.name}` : ''}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
  const floorsOnRoute = legs ? [...new Set(legs.map((l) => l.floorId))] : [];
  return (
    <div className="grid gap-3">
      <h2 className="font-semibold">Route test</h2>
      <p className="text-xs text-slate-500">Uses exactly the same routing, stairs, lifts and instructions as the phone app, across every floor and building.</p>
      <label className="text-sm font-medium">
        From
        {roomSelect(from, setFrom, 'Route from')}
      </label>
      <label className="text-sm font-medium">
        To
        {roomSelect(to, setTo, 'Route to')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={stepFree} onChange={(e) => setStepFree(e.target.checked)} />
        Step-free only (lifts, no stairs)
      </label>
      <div className="flex gap-2">
        <button className={primary} disabled={!from || !to} onClick={run}>
          Show route
        </button>
        <button
          className={btn}
          onClick={() => {
            setResult(null);
            onRoute(null);
          }}
        >
          Clear
        </button>
      </div>
      {result && 'error' in result && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{result.error}</p>}
      {result && 'steps' in result && (
        <div className="rounded bg-slate-50 p-3">
          <p className="text-xs text-slate-500">
            {Math.round(result.walkM)} m walking · about {Math.max(1, Math.round(result.timeS / 60))} min
          </p>
          <ol className="mt-1 list-decimal pl-5 text-sm" aria-label="Route steps">
            {result.steps.map((s, i) => (
              <li key={i} className={s.change ? 'font-semibold text-indigo-800' : ''}>
                {s.text}
              </li>
            ))}
          </ol>
          {floorsOnRoute.length > 1 && (
            <p className="mt-2 text-xs text-slate-500">
              The map shows the part on {projectFloorName(doc, doc.floor.id)}. Open {floorsOnRoute.filter((id) => id !== doc.floor.id).map((id) => projectFloorName(doc, id)).join(' or ')} above the map to see the rest.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Files ───────────────────────────────────────────────

export function FilesPanel({ doc, onLoad, onPlan }: { doc: StudioDoc; onLoad: (d: StudioDoc) => void; onPlan: (file: File) => void }) {
  const [message, setMessage] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const planRef = useRef<HTMLInputElement>(null);
  const result = useMemo(() => exportMap(doc), [doc]);

  const doExport = () => {
    if (!result.ok) return setMessage({ ok: false, lines: ['Fix these first:', ...result.errors] });
    download('campus.json', result.files.campus);
    for (const f of result.files.floors) download(f.file, f.floor);
    setMessage({ ok: true, lines: [`Downloaded campus.json and ${result.files.floors.map((f) => f.file).join(', ')}.`] });
  };
  const publish = async () => {
    if (!result.ok) return setMessage({ ok: false, lines: ['Fix these first:', ...result.errors] });
    try {
      const res = await fetch('/__publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result.files) });
      if (!res.ok) throw new Error(await res.text());
      const sent = (await res.json()) as { version?: number };
      setMessage({ ok: true, lines: [`Sent to the phone app (map version ${sent.version ?? '?'}, ${result.files.floors.length} floor file${result.files.floors.length === 1 ? '' : 's'}). Reload it to see the map; phones that have it offer “New map available”.`] });
    } catch (e) {
      setMessage({ ok: false, lines: ['Could not send to the phone app (only works while running the Studio on this computer).', String((e as Error).message)] });
    }
  };
  const onImport = async (files: FileList | null) => {
    if (!files?.length) return;
    const texts = await Promise.all([...files].map(async (f) => ({ name: f.name, json: JSON.parse(await f.text()) as unknown })));
    // campus.json is recognised by its content, so a renamed copy (e.g. "my-campus.json") works too.
    const isCampus = (j: unknown) => !!j && typeof j === 'object' && 'schemaVersion' in j && 'buildings' in j;
    const campus = texts.find((t) => t.name.toLowerCase() === 'campus.json') ?? texts.find((t) => isCampus(t.json));
    const others = texts.filter((t) => t !== campus);
    if (!others.length) return setMessage({ ok: false, lines: ['Choose the floor files too (select campus.json and all the floor files together).'] });
    const r = importMap(others.length === 1 ? others[0].json : others.map((t) => t.json), campus?.json);
    const names = others.map((t) => t.name).join(', ');
    if (r.ok) {
      onLoad(r.doc);
      setMessage({ ok: true, lines: [`Opened ${names}.`] });
    } else setMessage({ ok: false, lines: [`${names}: not a valid map:`, ...r.errors] });
  };

  return (
    <div className="grid gap-3">
      <h2 className="font-semibold">Files</h2>
      <button className={btn} onClick={() => planRef.current?.click()}>
        {doc.calibration ? 'Replace floor plan image…' : 'Upload floor plan image…'}
      </button>
      <input ref={planRef} type="file" accept="image/*" hidden aria-label="Floor plan image" onChange={(e) => e.target.files?.[0] && onPlan(e.target.files[0])} />
      <hr />
      <button className={primary} onClick={doExport} disabled={!result.ok} title={result.ok ? '' : 'Fix the problems in Check first'}>
        Export for the phone app
      </button>
      {import.meta.env.DEV && (
        <button className={primary} onClick={publish} disabled={!result.ok}>
          Send to the phone app (this computer)
        </button>
      )}
      {!result.ok && <p className="text-xs text-red-700">Export is blocked until the problems in “Check” are fixed.</p>}
      <hr />
      <button className={btn} onClick={() => download(`${doc.floor.id}-studio-project.json`, doc)}>
        Save project file
      </button>
      <button className={btn} onClick={() => importRef.current?.click()}>
        Open project or exported map files…
      </button>
      <input ref={importRef} type="file" accept="application/json,.json" multiple hidden aria-label="Open map files" onChange={(e) => void onImport(e.target.files)} />
      {message && (
        <div role="status" className={`rounded p-2 text-sm ${message.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
          {message.lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </div>
      )}
    </div>
  );
}
