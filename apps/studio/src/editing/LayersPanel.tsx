// LayersPanel.tsx — show, hide and lock kinds of things while drawing. Nothing here reaches the phones.
import { arrangeOf, clearMarks, gridOf, gridReady, itemName, layersOf, markItems, allItems, setGrid, setLayer, type Item, type LayerId, type StudioDoc } from '@campus-nav/core';

const LAYERS: Array<{ id: LayerId; label: string; lock: boolean }> = [
  { id: 'rooms', label: 'Rooms', lock: true },
  { id: 'paths', label: 'Paths and doors', lock: true },
  { id: 'walls', label: 'Walls', lock: true },
  { id: 'decor', label: 'Decoration', lock: true },
  { id: 'stickers', label: 'Stickers', lock: true },
  { id: 'places', label: 'Landmarks and exits', lock: true },
  { id: 'labels', label: 'Labels', lock: false },
];
const LISTED = 8;

export default function LayersPanel({ doc, onEdit, onClose }: { doc: StudioDoc; onEdit: (d: StudioDoc, mergeKey?: string) => void; onClose: () => void }) {
  const { hidden, locked } = layersOf(doc);
  const row = 'flex items-center gap-2 rounded px-1 py-0.5 hover:bg-slate-50';
  const eye = (label: string, on: boolean, set: (on: boolean) => void, off = false) => (
    <label className="flex flex-1 items-center gap-2">
      <input type="checkbox" checked={on} disabled={off} onChange={(e) => set(e.target.checked)} aria-label={`Show ${label}`} />
      {label}
    </label>
  );
  const marks = (key: 'locked' | 'hidden', title: string, one: string, all: string) => {
    const ids = new Set(arrangeOf(doc)[key]);
    const items: Item[] = ids.size ? allItems(doc.floor).filter((i) => ids.has(i.id)) : [];
    if (!items.length) return null;
    return (
      <section className="mt-2 border-t border-slate-200 pt-2" aria-label={title}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">
            {title} ({items.length})
          </h3>
          <button className="text-xs text-indigo-700 underline" onClick={() => onEdit(clearMarks(doc, key))}>
            {all}
          </button>
        </div>
        <ul>
          {items.slice(0, LISTED).map((i) => (
            <li key={i.kind + i.id} className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate">{itemName(doc.floor, i)}</span>
              <button className="text-indigo-700 underline" onClick={() => onEdit(markItems(doc, [i], key, false))}>
                {one}
              </button>
            </li>
          ))}
          {items.length > LISTED && <li className="text-xs text-slate-500">and {items.length - LISTED} more</li>}
        </ul>
      </section>
    );
  };
  return (
    <div role="dialog" aria-label="Layers" className="absolute bottom-14 left-3 z-[1000] max-h-[calc(100%-5rem)] w-64 overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-lg">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="font-semibold">Layers</h2>
        <button className="px-1 text-slate-500" aria-label="Close layers" onClick={onClose}>
          ✕
        </button>
      </div>
      <p className="mb-1 text-xs text-slate-500">Only while you draw; phones always show the whole map.</p>
      <ul>
        {LAYERS.map((l) => (
          <li key={l.id} className={row}>
            {eye(l.label, !hidden.includes(l.id), (on) => onEdit(setLayer(doc, l.id, 'hidden', !on)))}
            {l.lock && (
              <button aria-pressed={locked.includes(l.id)} aria-label={`Lock ${l.label}`} title={locked.includes(l.id) ? 'Locked: can’t be selected or moved. Click to unlock.' : 'Lock: can’t be selected or moved by accident'} onClick={() => onEdit(setLayer(doc, l.id, 'locked', !locked.includes(l.id)))} className={`rounded px-1.5 text-xs ${locked.includes(l.id) ? 'bg-amber-100 font-semibold text-amber-900' : 'text-slate-500 hover:bg-slate-100'}`}>
                {locked.includes(l.id) ? '🔒 Locked' : 'Lock'}
              </button>
            )}
          </li>
        ))}
        <li className={row}>{eye('Background plan', doc.plan.visible, (on) => onEdit({ ...doc, plan: { ...doc.plan, visible: on } }))}</li>
        <li className={row}>{eye('Grid', gridOf(doc).visible && gridReady(doc), (on) => onEdit(setGrid(doc, { visible: on })), !gridReady(doc))}</li>
      </ul>
      {marks('locked', 'Locked things', 'Unlock', 'Unlock all')}
      {marks('hidden', 'Hidden things', 'Show', 'Show all')}
    </div>
  );
}
