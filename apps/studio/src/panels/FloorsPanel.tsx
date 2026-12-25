// FloorsPanel.tsx — all buildings and floors: drag into order, insert, rename, heights, duplicate, move to
// another building, delete; and where each building stands on the site.
import { useState } from 'react';
import {
  autoElevations,
  buildingFloors,
  canRemoveBuilding,
  duplicateBuilding,
  duplicateFloor,
  floorContents,
  floorHeight,
  hasRoomNumbers,
  insertFloor,
  isShaftRoom,
  moveFloorTo,
  moveFloorToBuilding,
  projectFloors,
  projectOf,
  removeBuilding,
  removeFloor,
  renameBuilding,
  renumberLabel,
  reorderBuildings,
  setFloorDetails,
  setPlacement,
  switchFloor,
  type FloorCopy,
  type StudioDoc,
} from '@campus-nav/core';
import { ConfirmDialog, type Question } from '../components/Dialog';
import CopyOptions, { type CopyAsk } from '../editing/CopyOptions';

const small = 'rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-40';
const input = 'rounded border border-slate-300 px-1.5 py-1 text-sm';
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

type Dragged = { floorId: string } | { buildingId: string };

export default function FloorsPanel({ doc, onEdit, onCopied, onInserted, onNotes }: { doc: StudioDoc; onEdit: (d: StudioDoc, mergeKey?: string) => boolean; onCopied: (r: FloorCopy) => void; onInserted: (floorId: string) => void; onNotes: (notes: string[]) => void }) {
  const buildings = projectOf(doc).buildings;
  const floors = projectFloors(doc);
  const [open, setOpen] = useState<string | null>(null); // the floor or building whose actions are shown
  const [heights, setHeights] = useState<Record<string, string>>({});
  const [dragged, setDragged] = useState<Dragged | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [ask, setAsk] = useState<Question | null>(null);
  const [copyAsk, setCopyAsk] = useState<CopyAsk | null>(null);

  const insert = (floorId: string, where: 'above' | 'below') => {
    const d = insertFloor(doc, floorId, where);
    if (onEdit(d)) onInserted(d.floor.id);
  };
  const copy = (r: FloorCopy) => {
    if (r.floorId && onEdit(r.doc)) onCopied(r);
  };
  const duplicate = (floorId: string) => {
    const f = floors.find((x) => x.floor.id === floorId)!;
    const example = f.floor.rooms.find((r) => renumberLabel(r.label, 100) !== r.label)?.label;
    const shafts = f.floor.rooms.some(isShaftRoom);
    if (!shafts && !(example && hasRoomNumbers(doc, floorId))) return copy(duplicateFloor(doc, floorId));
    setCopyAsk({
      title: `Duplicate ${f.floorLabel}`,
      numbers: example ? { example, suggest: 100, preview: (add) => renumberLabel(example, add) } : null,
      stairs: shafts ? [] : null,
      yes: 'Duplicate',
      run: (o) => copy(duplicateFloor(doc, floorId, o)),
    });
  };
  const askRemoveFloor = (floorId: string) => {
    const f = floors.find((x) => x.floor.id === floorId)!;
    const c = floorContents(doc, floorId);
    const links = projectOf(doc).connections.filter((l) => l.from.floorId === floorId || l.to.floorId === floorId).length;
    setAsk({
      title: `Delete ${f.floorLabel}?`,
      text: [c.things ? `This deletes everything on it: ${many(c.rooms, 'room')}, ${many(c.stickers, 'sticker')}, ${many(c.things - c.rooms - c.stickers, 'other thing')}.` : 'This floor is empty.', links ? `${many(links, 'link')} to other floors ${links === 1 ? 'goes' : 'go'} too.` : '', c.stickers ? 'Printed stickers of this floor stop working once you publish.' : '', 'Undo brings the floor back.'].filter(Boolean).join('\n'),
      yes: 'Delete floor',
      danger: true,
      run: () => onEdit(removeFloor(doc, floorId)),
    });
  };
  const askRemoveBuilding = (id: string) => {
    const list = buildingFloors(doc, id);
    const rooms = list.reduce((n, f) => n + f.floor.rooms.length, 0);
    const stickers = list.reduce((n, f) => n + f.floor.qrRecords.length, 0);
    setAsk({
      title: `Delete ${buildings.find((b) => b.id === id)!.name}?`,
      text: `This deletes the building with ${many(list.length, 'floor')}, ${many(rooms, 'room')} and ${many(stickers, 'sticker')}, and all its links.${stickers ? '\nIts printed stickers stop working once you publish.' : ''}\nUndo brings it back.`,
      yes: 'Delete building',
      danger: true,
      run: () => onEdit(removeBuilding(doc, id)),
    });
  };

  /** A floor dropped on another one takes its place; on another building it goes on top of it. */
  const drop = (buildingId: string, floorId?: string) => {
    setOver(null);
    setDragged(null);
    if (!dragged) return;
    if ('buildingId' in dragged) {
      const ids = buildings.map((b) => b.id).filter((id) => id !== dragged.buildingId);
      ids.splice(buildings.findIndex((b) => b.id === buildingId), 0, dragged.buildingId);
      return void onEdit(reorderBuildings(doc, ids));
    }
    const from = floors.find((f) => f.floor.id === dragged.floorId)!;
    let d = doc;
    if (from.buildingId !== buildingId) d = moveFloorToBuilding(d, dragged.floorId, buildingId);
    if (floorId && floorId !== dragged.floorId) d = moveFloorTo(d, dragged.floorId, buildingFloors(d, buildingId).findIndex((f) => f.floor.id === floorId));
    if (d !== doc && onEdit(d)) onNotes(['Order changed. Links between floors were kept: “Check” shows any that no longer join neighbouring floors.']);
  };
  const dropTarget = (key: string, buildingId: string, floorId?: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!dragged || ('buildingId' in dragged && floorId)) return;
      e.preventDefault();
      e.stopPropagation();
      if (over !== key) setOver(key);
    },
    onDrop: (e: React.DragEvent) => (e.preventDefault(), e.stopPropagation(), drop(buildingId, floorId)),
  });
  const handle = (what: Dragged, label: string) => (
    <span
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', label);
        setDragged(what);
      }}
      onDragEnd={() => (setDragged(null), setOver(null))}
      className="cursor-grab select-none px-1 text-slate-400"
      title={`Drag to move ${label}`}
      aria-hidden
    >
      ⠿
    </span>
  );
  const more = (id: string, label: string) => (
    <button className={small} aria-expanded={open === id} aria-label={`More for ${label}`} onClick={() => setOpen(open === id ? null : id)}>
      ⋯
    </button>
  );

  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label="Floors and buildings">
      <h2 className="font-semibold">Floors and buildings</h2>
      {buildings.map((b, bi) => {
        const list = buildingFloors(doc, b.id);
        const height = heights[b.id] ?? String(floorHeight(doc, b.id));
        return (
          <div key={b.id} data-building={b.id} className={`rounded-lg border p-2 ${over === b.id ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200'}`} {...dropTarget(b.id, b.id)}>
            <div className="flex items-center gap-1">
              {handle({ buildingId: b.id }, b.name)}
              <input aria-label={`Name of ${b.name}`} className={`${input} min-w-0 flex-1 font-semibold`} value={b.name} onChange={(e) => onEdit(renameBuilding(doc, b.id, e.target.value), `building:${b.id}`)} />
              {more(b.id, b.name)}
            </div>
            {open === b.id && (
              <div className="my-2 grid gap-2 rounded bg-slate-50 p-2">
                <div className="flex flex-wrap gap-1">
                  <button className={small} disabled={bi === 0} onClick={() => onEdit(reorderBuildings(doc, swap(buildings.map((x) => x.id), bi, bi - 1)))}>
                    ↑ Up
                  </button>
                  <button className={small} disabled={bi === buildings.length - 1} onClick={() => onEdit(reorderBuildings(doc, swap(buildings.map((x) => x.id), bi, bi + 1)))}>
                    ↓ Down
                  </button>
                  <button className={small} onClick={() => copy(duplicateBuilding(doc, b.id))}>
                    Duplicate
                  </button>
                  <button className={`${small} text-red-700`} disabled={!canRemoveBuilding(doc, b.id)} onClick={() => askRemoveBuilding(b.id)}>
                    Delete…
                  </button>
                </div>
                <div className="flex items-end gap-2 text-xs">
                  {(['x', 'y'] as const).map((k) => (
                    <label key={k}>
                      {k === 'x' ? 'Site x (m)' : 'Site y (m)'}
                      <input type="number" step="0.5" aria-label={`${b.name} ${k} on the site`} className={`${input} block w-20`} value={b.placement.offset[k]} onChange={(e) => onEdit(setPlacement(doc, b.id, { ...b.placement, offset: { ...b.placement.offset, [k]: Number(e.target.value) || 0 } }), `place:${b.id}`)} />
                    </label>
                  ))}
                  <label>
                    Turn (°)
                    <input type="number" aria-label={`${b.name} turn on the site`} className={`${input} block w-20`} value={b.placement.rotationDeg} onChange={(e) => onEdit(setPlacement(doc, b.id, { ...b.placement, rotationDeg: Number(e.target.value) || 0 }), `place:${b.id}`)} />
                  </label>
                </div>
              </div>
            )}
            <ul className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-0.5" aria-label={`Floors of ${b.name}, top floor first`}>
              {[...list].reverse().map((f) => {
                const i = list.indexOf(f);
                const id = f.floor.id;
                return (
                  <li key={id} data-floor-row={id} className={`rounded ${f.active ? 'bg-indigo-50' : ''} ${over === id ? 'outline outline-2 outline-indigo-500' : ''}`} {...dropTarget(id, b.id, id)}>
                    <div className="flex items-center gap-1 py-0.5">
                      {handle({ floorId: id }, f.floorLabel)}
                      <input aria-label={`Name of ${f.floorLabel}`} className={`${input} min-w-0 flex-1`} value={f.floorLabel} onChange={(e) => onEdit(setFloorDetails(doc, id, { label: e.target.value }), `floor:${id}`)} />
                      <input type="number" step="0.1" aria-label={`Height of ${f.floorLabel} above ground (m)`} title="Height above ground (m)" className={`${input} w-16`} value={f.elevationM} onChange={(e) => onEdit(setFloorDetails(doc, id, { elevationM: Number(e.target.value) || 0 }), `elevation:${id}`)} />
                      <span className="text-xs text-slate-500">m</span>
                      <button className={small} disabled={f.active} aria-label={`Open ${f.floorLabel}`} onClick={() => onEdit(switchFloor(doc, id))}>
                        {f.active ? 'Open' : 'Go'}
                      </button>
                      {more(id, f.floorLabel)}
                    </div>
                    {open === id && (
                      <div className="mb-1 flex flex-wrap gap-1 rounded bg-slate-50 p-2">
                        <button className={small} disabled={i === list.length - 1} onClick={() => onEdit(moveFloorTo(doc, id, i + 1))}>
                          ↑ Up
                        </button>
                        <button className={small} disabled={i === 0} onClick={() => onEdit(moveFloorTo(doc, id, i - 1))}>
                          ↓ Down
                        </button>
                        <button className={small} onClick={() => insert(id, 'above')}>
                          Insert above
                        </button>
                        <button className={small} onClick={() => insert(id, 'below')}>
                          Insert below
                        </button>
                        <button className={small} onClick={() => duplicate(id)}>
                          Duplicate…
                        </button>
                        {buildings.length > 1 && (
                          <select aria-label={`Move ${f.floorLabel} to building`} className={small} value="" onChange={(e) => e.target.value && onEdit(moveFloorToBuilding(doc, id, e.target.value))}>
                            <option value="">Move to building…</option>
                            {buildings.filter((x) => x.id !== b.id).map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button className={`${small} text-red-700`} disabled={floors.length < 2} onClick={() => askRemoveFloor(id)}>
                          Delete…
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
              {!list.length && <li className="px-2 text-xs text-slate-500">No floors: drag one here.</li>}
            </ul>
            {list.length > 1 && (
              <form
                className="mt-2 flex items-center gap-1.5 text-xs text-slate-600"
                onSubmit={(e) => {
                  e.preventDefault();
                  onEdit(autoElevations(doc, b.id, Number(height)));
                }}
              >
                Floor height
                <input type="number" step="0.1" min="0.1" aria-label={`Floor height in ${b.name} (m)`} className={`${input} w-16`} value={height} onChange={(e) => setHeights({ ...heights, [b.id]: e.target.value })} />m
                <button className={small} disabled={!(Number(height) > 0)} title="Sets every floor's height above ground from this one">
                  Auto elevations
                </button>
              </form>
            )}
          </div>
        );
      })}
      {ask && <ConfirmDialog ask={ask} onClose={() => setAsk(null)} />}
      {copyAsk && <CopyOptions ask={copyAsk} onClose={() => setCopyAsk(null)} />}
    </section>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const out = [...list];
  [out[a], out[b]] = [out[b], out[a]];
  return out;
}
