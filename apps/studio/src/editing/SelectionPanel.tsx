// SelectionPanel.tsx — top of the Edit tab: find things, select by kind; and what is shown while several
// things are selected: how many of each, move / turn / line up, and the settings they share.
import { useMemo, useState } from 'react';
import {
  bulkUpdate,
  commonPrefix,
  countSelection,
  decorLook,
  defaultTheme,
  findItems,
  renumberRooms,
  resolveDecorColor,
  roomTypeChoices,
  setLabelPrefix,
  shared,
  type BulkPatch,
  type Found,
  type Item,
  type SelectAll,
  type StudioDoc,
} from '@campus-nav/core';
import { ColorPick } from '../panels/DecorPanel';
import type { Command } from './commands';

const btn = 'rounded border border-slate-300 px-2 py-1 text-sm hover:bg-slate-50 disabled:opacity-40';
const field = 'mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm';
const FOUND_MAX = 30;

export function FindAndSelect({ doc, hasSelection, onFound, onSelectAll, commands }: { doc: StudioDoc; hasSelection: boolean; onFound: (f: Found, add: boolean) => void; onSelectAll: (what: SelectAll) => void; commands: (id: string) => Command | undefined }) {
  const [query, setQuery] = useState('');
  const found = useMemo(() => findItems(doc, query, FOUND_MAX), [doc, query]);
  const types = useMemo(() => {
    const used = new Set(doc.floor.rooms.map((r) => r.type));
    return roomTypeChoices(doc.theme ?? defaultTheme).filter((t) => used.has(t.id));
  }, [doc.floor.rooms, doc.theme]);
  return (
    <section className="mb-4 grid gap-2 border-b border-slate-200 pb-4" aria-label="Find and select">
      <div className="flex gap-2">
        <input type="search" id="studio-find" aria-label="Find and select" placeholder="Find: room, name, ID…" className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1.5 text-sm" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => (e.key === 'Enter' && found[0] ? onFound(found[0], e.shiftKey) : e.key === 'Escape' && setQuery(''))} />
        <select
          aria-label="Select all…"
          className="w-32 rounded border border-slate-300 px-1 text-sm"
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'same' || v === 'connected') commands(v)?.run();
            else if (v.startsWith('type:')) onSelectAll({ kind: 'room', roomType: v.slice(5) });
            else if (v) onSelectAll({ kind: v } as SelectAll);
          }}
        >
          <option value="">Select all…</option>
          <option value="everything">Everything</option>
          <option value="room">Rooms</option>
          <option value="node">Path points and doors</option>
          <option value="door">Doors</option>
          <option value="path">Paths (points and lines)</option>
          <option value="wall">Walls</option>
          <option value="decor">Decoration</option>
          <option value="sticker">Stickers</option>
          <option value="landmark">Landmarks</option>
          <option value="exit">Exits</option>
          {hasSelection && (
            <optgroup label="From the selection">
              <option value="same">Same as selected</option>
              <option value="connected">Connected path</option>
            </optgroup>
          )}
          {types.length > 0 && (
            <optgroup label="Rooms of a type">
              {types.map((t) => (
                <option key={t.id} value={`type:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
      {query.trim() && (
        <ul aria-label="Found" className="max-h-56 overflow-y-auto rounded border border-slate-200 text-sm">
          {found.map((f) => (
            <li key={`${f.floorId}|${f.item.kind}:${f.item.id}`}>
              <button className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left hover:bg-indigo-50" onClick={(e) => onFound(f, e.shiftKey)} title="Click to show it. Shift + click adds it to the selection.">
                <span className="truncate">{f.text}</span>
                {f.floorId !== doc.floor.id && <span className="shrink-0 text-xs text-slate-500">{f.floorName}</span>}
              </button>
            </li>
          ))}
          {!found.length && <li className="px-2 py-1 text-slate-500">Nothing found.</li>}
        </ul>
      )}
    </section>
  );
}

export function SelectionPanel({ doc, items, onEdit, commands, onStatus }: { doc: StudioDoc; items: Item[]; onEdit: (d: StudioDoc, mergeKey?: string) => void; commands: (id: string) => Command | undefined; onStatus: (text: string) => void }) {
  const counts = countSelection(doc.floor, items);
  const key = items.length > 40 ? `${items.length}:${items[0].id}` : items.map((i) => i.id).join();
  const button = (id: string, icon: string, label?: string) => {
    const c = commands(id);
    return (
      c && (
        <button key={id} className={btn} disabled={c.off} title={`${c.label}${c.keys ? ` (${c.keys[0]})` : ''}`} aria-label={c.label} onClick={c.run}>
          {icon}
          {label && <span className="ml-1">{label}</span>}
        </button>
      )
    );
  };
  return (
    <div className="grid gap-4" data-testid="selection-panel">
      <div>
        <h2 className="font-semibold">{items.length} selected</h2>
        <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Selected, by kind">
          {counts.map((c) => (
            <li key={c.what} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs">
              {c.count} {c.what}
              {c.count === 1 ? '' : 's'}
            </li>
          ))}
        </ul>
      </div>
      <section className="grid gap-2" aria-label="Arrange">
        <div className="flex flex-wrap gap-1">
          {button('rotate-left', '⟲', '90°')}
          {button('rotate-right', '⟳', '90°')}
          {button('flip-h', '⇋', 'Flip')}
          {button('flip-v', '⥮', 'Flip')}
          {button('scale', '⤢', 'Scale…')}
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Line up">
          {button('align-left', '⇤')}
          {button('align-center-x', '↔')}
          {button('align-right', '⇥')}
          {button('align-top', '⤒')}
          {button('align-center-y', '↕')}
          {button('align-bottom', '⤓')}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {button('distribute-x', '⋯', 'Spread across')}
          {button('distribute-y', '⋮', 'Spread down')}
        </div>
        <div className="flex flex-wrap gap-1">
          {button('duplicate', '⧉', 'Duplicate')}
          {button('paste-to', '⇪', 'Copy to floor…')}
          {button('group', '▣', 'Group')}
          {button('ungroup', '▢', 'Ungroup')}
          {button('lock', '🔒', 'Lock')}
          {button('hide', '◌', 'Hide')}
          {button('delete', '✕', 'Delete')}
        </div>
      </section>
      <BulkFields key={key} doc={doc} items={items} onEdit={onEdit} onStatus={onStatus} />
    </div>
  );
}

const MIXED = 'mixed';

function BulkFields({ doc, items, onEdit, onStatus }: { doc: StudioDoc; items: Item[]; onEdit: (d: StudioDoc, mergeKey?: string) => void; onStatus: (text: string) => void }) {
  const theme = doc.theme ?? defaultTheme;
  const of = (kind: Item['kind']) => new Set(items.filter((i) => i.kind === kind).map((i) => i.id));
  const [r, e, d, q] = [of('room'), of('edge'), of('decor'), of('sticker')];
  const rooms = doc.floor.rooms.filter((x) => r.has(x.id));
  const edges = doc.floor.edges.filter((x) => e.has(x.id));
  const blocks = doc.floor.decor.filter((x) => d.has(x.id));
  const stickers = doc.floor.qrRecords.filter((x) => q.has(x.shortId));
  const set = (patch: BulkPatch, what: string) => onEdit(bulkUpdate(doc, items, patch), `bulk:${what}`);
  const [prefix, setPrefix] = useState(() => commonPrefix(rooms.map((x) => x.label)));
  const [add, setAdd] = useState('100');
  const relabel = (next: StudioDoc | null) => (next ? onEdit(next) : onStatus('Not changed: two rooms on this floor would get the same label.'));

  const check = (label: string, value: boolean | undefined, on: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={value ?? false}
        ref={(el) => {
          if (el) el.indeterminate = value === undefined;
        }}
        onChange={() => on(value === undefined ? true : !value)}
      />
      {label}
      {value === undefined && <span className="text-xs text-slate-500">({MIXED})</span>}
    </label>
  );
  const number = (label: string, value: number | undefined, on: (n: number) => void) => (
    <label className="text-sm font-medium">
      {label}
      <input
        key={value ?? MIXED}
        type="number"
        step="any"
        min="0"
        className={field}
        defaultValue={value ?? ''}
        placeholder={value === undefined ? MIXED : undefined}
        onKeyDown={(ev) => ev.key === 'Enter' && ev.currentTarget.blur()}
        onBlur={(ev) => Number(ev.target.value) > 0 && Number(ev.target.value) !== value && on(Number(ev.target.value))}
      />
    </label>
  );
  const box = 'grid gap-2 border-t border-slate-200 pt-3';
  const type = shared(rooms, (x) => x.type);
  return (
    <>
      {rooms.length > 0 && (
        <section className={box} aria-label="Selected rooms">
          <h3 className="text-sm font-semibold">Rooms ({rooms.length})</h3>
          <label className="text-sm font-medium">
            Type
            <select className={field} value={type ?? ''} onChange={(ev) => ev.target.value && set({ rooms: { type: ev.target.value } }, 'type')}>
              {type === undefined && <option value="">{MIXED}</option>}
              {roomTypeChoices(theme).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {check('Hidden from search', shared(rooms, (x) => x.hidden), (hidden) => set({ rooms: { hidden } }, 'hidden'))}
          <form
            className="flex items-end gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              relabel(setLabelPrefix(doc, items, prefix));
            }}
          >
            <label className="flex-1 text-sm font-medium">
              Label prefix
              <input className={field} value={prefix} placeholder="e.g. B-" onChange={(ev) => setPrefix(ev.target.value)} />
            </label>
            <button className={btn}>Set</button>
          </form>
          <form
            className="flex items-end gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              relabel(renumberRooms(doc, items, Math.round(Number(add)) || 0));
            }}
          >
            <label className="flex-1 text-sm font-medium">
              Add to room numbers
              <input type="number" step={100} className={field} value={add} onChange={(ev) => setAdd(ev.target.value)} />
            </label>
            <button className={btn}>Add</button>
          </form>
        </section>
      )}
      {edges.length > 0 && (
        <section className={box} aria-label="Selected path lines">
          <h3 className="text-sm font-semibold">Path lines ({edges.length})</h3>
          {check('Step-free (no stairs or steps)', shared(edges, (x) => x.stepFree), (stepFree) => set({ edges: { stepFree } }, 'stepFree'))}
          {check('Closed for now', shared(edges, (x) => x.closed), (closed) => set({ edges: { closed } }, 'closed'))}
        </section>
      )}
      {blocks.length > 0 && (
        <section className={box} aria-label="Selected decoration">
          <h3 className="text-sm font-semibold">Decoration ({blocks.length})</h3>
          <ColorPick theme={theme} label="Colour" value={shared(blocks, (x) => x.fill)} shown={resolveDecorColor(theme, shared(blocks, (x) => x.fill), decorLook(theme, blocks[0]).fill)} onChange={(fill) => set({ decor: { fill } }, 'fill')} />
          <ColorPick theme={theme} label="Border" value={shared(blocks, (x) => x.outline)} shown={resolveDecorColor(theme, shared(blocks, (x) => x.outline), decorLook(theme, blocks[0]).outline)} onChange={(outline) => set({ decor: { outline } }, 'outline')} />
          {check('Solid (can’t be walked through)', shared(blocks, (x) => x.solid), (solid) => set({ decor: { solid } }, 'solid'))}
        </section>
      )}
      {stickers.length > 0 && (
        <section className={box} aria-label="Selected stickers">
          <h3 className="text-sm font-semibold">Stickers ({stickers.length})</h3>
          <div className="grid grid-cols-2 gap-2">
            {number('Height on the wall (m)', shared(stickers, (x) => x.heightM), (heightM) => set({ stickers: { heightM } }, 'heightM'))}
            {number('Printed size (mm)', shared(stickers, (x) => x.sizeMm), (sizeMm) => set({ stickers: { sizeMm } }, 'sizeMm'))}
          </div>
        </section>
      )}
    </>
  );
}
