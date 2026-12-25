// useEditing.ts — what is selected, the clipboard (shared by all Studio tabs of this browser), and every
// edit that works on the selection. The logic is in core; this holds the state and says what happened.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  boxCenter,
  clipNote,
  copyItems,
  deleteItems,
  describeSelection,
  gridOf,
  groupOf,
  itemKey,
  linkableShafts,
  moveItems,
  nudgeStep,
  pasteItems,
  pick,
  pivotOf,
  projectFloorName,
  pruneItems,
  renumberLabel,
  selectRegion,
  selectionBox,
  suggestRenumber,
  switchFloor,
  transformItems,
  withGroups,
  type Clip,
  type Item,
  type PasteOptions,
  type Point,
  type StudioDoc,
  type Transform,
} from '@campus-nav/core';
import { loadClip, saveClip } from '../state/storage';
import type { CopyAsk } from './CopyOptions';

type Edit = (next: StudioDoc, mergeKey?: string) => boolean;
const NOTES_MS = 12000; // long enough to read, then out of the way
const PASTE_STEP_M = 1; // copies on the same floor land this far apart, or one grid step

export function useEditing(doc: StudioDoc, edit: Edit, onStatus: (text: string) => void, onPasted: () => void) {
  const [picked, setPicked] = useState<Item[]>([]);
  const [inside, setInside] = useState<string | null>(null); // the group being edited inside
  const [notes, setNotes] = useState<string[]>([]);
  const [copyAsk, setCopyAsk] = useState<CopyAsk | null>(null);
  const [scaleAsk, setScaleAsk] = useState<{ factor: number; center: Point } | null>(null);
  useEffect(() => {
    if (!notes.length) return;
    const t = window.setTimeout(() => setNotes([]), NOTES_MS);
    return () => window.clearTimeout(t);
  }, [notes]);
  const cursor = useRef<Point | null>(null); // where the mouse is on the map
  const pastes = useRef({ clip: '', floorId: '', count: 0 }); // copies already put next to the original
  // Only things that still exist here and can be picked: after undo, a floor change or a lock.
  const selected = useMemo(() => pruneItems(doc, picked), [doc.floor, doc.arrange, doc.layers, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const selection = selected.length === 1 ? selected[0] : null;
  useEffect(() => {
    if (!selected.length) setInside(null);
  }, [selected.length]);

  const setSelection = useCallback((s: Item | null) => setPicked(s ? [s] : []), []);
  const resolvePick = useCallback((i: Item) => withGroups(doc, [i], inside), [doc, inside]);
  const select = (s: Item | null, toggle = false) => {
    if (!s) return toggle ? undefined : setPicked([]);
    const stillInside = inside && groupOf(doc, s.id)?.id === inside ? inside : null;
    if (stillInside !== inside) setInside(stillInside);
    setPicked(pick(doc, selected, [s], { toggle, inside: stillInside }));
  };
  const selectMany = (items: Item[], add = false) => {
    const next = pick(doc, selected, items, { add, inside });
    setPicked(next);
    onStatus(next.length ? `Selected ${describeSelection(doc.floor, next)}.` : 'Nothing selected.');
  };
  const region = (ring: Point[], mode: 'inside' | 'touch', add: boolean) => selectMany(selectRegion(doc, ring, mode), add);
  const enterGroup = (i: Item) => {
    const g = groupOf(doc, i.id);
    if (!g || g.id === inside) return;
    setInside(g.id);
    setPicked([i]);
    onStatus('Editing inside the group. Esc goes back to the whole group.');
  };
  const escape = () => {
    if (inside && selected[0]) {
      setInside(null);
      setPicked(withGroups(doc, selected));
    } else setPicked([]);
  };

  // ── Move, turn, delete ──
  const transform = (t: (center: Point) => Transform) => {
    const center = pivotOf(doc, selected);
    if (center) edit(transformItems(doc, selected, t(center)));
  };
  const askScale = (factor = 1) => {
    const center = pivotOf(doc, selected);
    if (center) setScaleAsk({ factor, center });
  };
  const nudge = (x: number, y: number, big: boolean) => {
    const step = nudgeStep(doc, big);
    edit(moveItems(doc, selected, x * step, y * step), `nudge:${itemKey(selected[0])}:${selected.length}`);
  };
  const remove = () => {
    if (!selected.length) return;
    const what = describeSelection(doc.floor, selected);
    if (edit(deleteItems(doc, selected))) onStatus(`Deleted ${what}. Ctrl+Z brings it back.`);
    setPicked([]);
  };

  // ── Copy and paste ──
  const copy = (): Clip | null => {
    const clip = copyItems(doc, selected);
    if (!clip) return null;
    if (!saveClip(clip)) onStatus('Could not copy: this browser’s storage is full or blocked.');
    else onStatus(`Copied ${describeSelection(doc.floor, selected)}. Ctrl+V pastes at the mouse, Ctrl+Shift+V at the same position (also on another floor).`);
    pastes.current = { clip: '', floorId: '', count: 0 };
    const note = clipNote(clip);
    setNotes(note ? [note] : []);
    return clip;
  };
  const cut = () => {
    if (copy()) remove();
  };
  const finish = (target: StudioDoc, clip: Clip, o: PasteOptions) => {
    const r = pasteItems(target, clip, o);
    if (!r.items.length || !edit(r.doc)) return;
    setInside(null);
    setPicked(r.items);
    setNotes(r.notes);
    onStatus(`Pasted ${describeSelection(r.doc.floor, r.items)} on ${projectFloorName(r.doc, r.doc.floor.id)}.`);
    onPasted();
  };
  /** Pastes on the open floor, or on another one (which opens). Asks about room numbers and stairs when they matter. */
  const paste = (clip: Clip, where: PasteOptions, floorId = doc.floor.id) => {
    const target = floorId === doc.floor.id ? doc : switchFloor(doc, floorId);
    if (clip.from.floorId === target.floor.id && clip.from.campusId === target.floor.campusId) return finish(target, clip, where);
    const example = clip.rooms.find((r) => renumberLabel(r.label, 100) !== r.label)?.label;
    const stairs = linkableShafts(target, clip);
    if (!example && !stairs.length) return finish(target, clip, where);
    setCopyAsk({
      title: `Paste on ${projectFloorName(target, target.floor.id)}`,
      numbers: example ? { example, suggest: suggestRenumber(target, clip), preview: (add) => renumberLabel(example, add) } : null,
      stairs: stairs.length ? stairs : null,
      yes: 'Paste',
      run: (o) => finish(target, clip, { ...where, ...o }),
    });
  };
  /** Next to the original (and the copies already made of it). */
  const beside = (clip: Clip): PasteOptions => {
    const id = `${clip.from.floorId}:${clip.center.x}:${clip.center.y}:${clip.nodes.length}:${clip.rooms.length}:${clip.decor.length}`;
    const p = pastes.current;
    pastes.current = { clip: id, floorId: doc.floor.id, count: p.clip === id && p.floorId === doc.floor.id ? p.count + 1 : 1 };
    const step = Math.max(PASTE_STEP_M, gridOf(doc).spacingM) * pastes.current.count;
    return { move: { x: step, y: -step } };
  };
  const needClip = (): Clip | null => {
    const clip = loadClip();
    if (!clip) onStatus('Nothing to paste yet: select something and press Ctrl+C.');
    return clip;
  };
  const pasteAtCursor = () => {
    const clip = needClip();
    if (!clip) return;
    const here = clip.from.floorId === doc.floor.id && clip.from.campusId === doc.floor.campusId;
    const at = cursor.current;
    // With the mouse still on the original, a copy exactly on top of it would only confuse.
    const onOriginal = here && at && selected.length > 0 && contains(clip, at);
    if (at && !onOriginal) paste(clip, { at: toGrid(doc, clip, at) });
    else paste(clip, here ? beside(clip) : {});
  };
  const pasteSamePlace = (floorId?: string) => {
    const clip = needClip();
    if (clip) paste(clip, {}, floorId);
  };
  const duplicate = () => {
    const clip = copyItems(doc, selected);
    if (clip) finish(doc, clip, beside(clip));
  };
  /** "Paste to floor…": what is selected (else what was copied), at the same position. */
  const pasteToFloor = (floorId: string) => {
    const clip = (selected.length && copyItems(doc, selected)) || needClip();
    if (clip) paste(clip, floorId === doc.floor.id && clip.from.floorId === floorId ? beside(clip) : {}, floorId);
  };

  return {
    selected, selection, setSelection, setPicked, resolvePick, select, selectMany, region, enterGroup, escape, inside,
    transform, askScale, nudge, remove, copy, cut, pasteAtCursor, pasteSamePlace, pasteToFloor, duplicate,
    cursor, notes, setNotes, copyAsk, setCopyAsk, scaleAsk, setScaleAsk,
  };
}
export type Editing = ReturnType<typeof useEditing>;

/** Is a spot on the things that were copied? */
function contains(clip: Clip, at: Point): boolean {
  const floor = { rooms: clip.rooms, nodes: clip.nodes, edges: clip.edges, walls: clip.walls, landmarks: [], decor: clip.decor, exits: clip.exits, qrRecords: clip.stickers } as unknown as StudioDoc['floor'];
  const of = (kind: Item['kind'], list: Array<{ id: string }>) => list.map((x) => ({ kind, id: x.id }));
  const box = selectionBox(floor, [...of('room', clip.rooms), ...of('node', clip.nodes), ...of('wall', clip.walls), ...of('decor', clip.decor), ...of('exit', clip.exits), ...clip.stickers.map((q) => ({ kind: 'sticker' as const, id: q.shortId }))]);
  if (!box) return false;
  const c = boxCenter(box);
  const reach = 0.5; // a single point has no size
  return Math.abs(at.x - c.x) <= Math.max(reach, (box.max.x - box.min.x) / 2) && Math.abs(at.y - c.y) <= Math.max(reach, (box.max.y - box.min.y) / 2);
}

/** The cursor, moved so that the copy shifts by whole grid steps when the grid snaps. */
function toGrid(doc: StudioDoc, clip: Clip, at: Point): Point {
  const g = gridOf(doc);
  if (!g.snap || g.rotationDeg) return at;
  const snap = (v: number, from: number) => from + Math.round((v - from) / g.spacingM) * g.spacingM;
  return { x: snap(at.x, clip.center.x), y: snap(at.y, clip.center.y) };
}
