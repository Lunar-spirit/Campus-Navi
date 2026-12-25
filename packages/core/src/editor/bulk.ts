// bulk.ts — changing many selected things at once: only the fields they share, one edit (one undo step).
import type { Decor, Edge, Node, QrRecord, Room } from '../schema';
import type { StudioDoc } from './doc';
import { renumberRoom } from './clipboard';
import { itemKey, type Item } from './selection';

export interface BulkPatch {
  rooms?: Partial<Pick<Room, 'type' | 'hidden'>>;
  nodes?: Partial<Pick<Node, 'kind'>>; // doors keep being doors
  edges?: Partial<Pick<Edge, 'stepFree' | 'closed' | 'oneWay'>>;
  decor?: Partial<Omit<Decor, 'id' | 'shape'>>; // undefined = back to the preset's own
  stickers?: Partial<Pick<QrRecord, 'heightM' | 'sizeMm'>>;
}

const patchAll = <T extends object>(list: T[], key: (x: T) => string, picked: Set<string>, patch: Partial<NoInfer<T>> | undefined, skip?: (x: T) => boolean): T[] =>
  !patch ? list : list.map((x) => (picked.has(key(x)) && !skip?.(x) ? (Object.fromEntries(Object.entries({ ...x, ...patch }).filter(([, v]) => v !== undefined)) as T) : x));

export function bulkUpdate(doc: StudioDoc, items: Item[], patch: BulkPatch): StudioDoc {
  if (!items.length) return doc;
  const picked = new Set(items.map(itemKey));
  const doors = new Set(doc.floor.rooms.flatMap((r) => r.doorNodes));
  const f = doc.floor;
  return {
    ...doc,
    floor: {
      ...f,
      rooms: patchAll(f.rooms, (r) => `room:${r.id}`, picked, patch.rooms),
      nodes: patchAll(f.nodes, (n) => `node:${n.id}`, picked, patch.nodes, (n) => n.kind === 'door' || doors.has(n.id)),
      edges: patchAll(f.edges, (e) => `edge:${e.id}`, picked, patch.edges),
      decor: patchAll(f.decor, (d) => `decor:${d.id}`, picked, patch.decor),
      qrRecords: patchAll(f.qrRecords, (q) => `sticker:${q.shortId}`, picked, patch.stickers),
    },
  };
}

/** The value all of them have, or undefined when they differ (shown as "mixed"). */
export function shared<T, V>(list: T[], get: (x: T) => V): V | undefined {
  if (!list.length) return undefined;
  const first = get(list[0]);
  return list.every((x) => get(x) === first) ? first : undefined;
}

/** The letters all these labels start with, before any digit: "A-101", "A-102" → "A-". */
export function commonPrefix(labels: string[]): string {
  if (!labels.length) return '';
  const lead = (s: string) => /^\D*/.exec(s)![0];
  let p = lead(labels[0]);
  for (const l of labels) while (p && !lead(l).startsWith(p)) p = p.slice(0, -1);
  return labels.some((l) => l === p) ? '' : p; // never the whole label
}

const pickedRooms = (items: Item[]) => new Set(items.filter((i) => i.kind === 'room').map((i) => i.id));

/** Replaces the shared start of the selected rooms' labels ("" removes it). Null when two rooms would end up the same. */
export function setLabelPrefix(doc: StudioDoc, items: Item[], prefix: string): StudioDoc | null {
  const ids = pickedRooms(items);
  const old = commonPrefix(doc.floor.rooms.filter((r) => ids.has(r.id)).map((r) => r.label));
  return relabel(doc, ids, (r) => ({ ...r, label: `${prefix}${r.label.slice(old.length)}`.trim() }));
}

/** Adds to the selected rooms' numbers (also in names and aliases). Null when two rooms would end up the same. */
export const renumberRooms = (doc: StudioDoc, items: Item[], add: number): StudioDoc | null => relabel(doc, pickedRooms(items), (r) => renumberRoom(r, add));

function relabel(doc: StudioDoc, ids: Set<string>, change: (r: Room) => Room): StudioDoc | null {
  const before = new Set<string>();
  const taken = new Set<string>();
  const key = (r: Room) => r.label.trim().toLowerCase();
  const rooms = doc.floor.rooms.map((r) => (ids.has(r.id) ? change(r) : r));
  if (rooms.some((r) => !r.label)) return null;
  for (const r of doc.floor.rooms) before.add(key(r));
  const had = doc.floor.rooms.length - before.size; // labels that were double already
  for (const r of rooms) taken.add(key(r));
  return rooms.length - taken.size > had ? null : { ...doc, floor: { ...doc.floor, rooms } };
}
