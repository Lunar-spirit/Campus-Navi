// links.ts — checks the stairs / lift links after floors are reordered, moved or deleted, and repairs
// them. Links point at floor IDs, so reordering never breaks them silently: a link that no longer joins
// neighbouring floors is reported with a Fix. (Staircases linked by name are kept right by syncShafts.)
import { distance } from '../graph';
import { OUTDOOR_ID } from '../campus';
import type { Connection } from '../schema';
import type { LintFix, LintIssue } from './lint';
import type { StudioDoc } from './doc';
import { addRoom } from './ops';
import { AUTO_LINK_M, addConnection, projectFloors, projectOf, removeConnection } from './project';
import { SHAFT_LINK_PREFIX, onFloor, syncShafts } from './shafts';

const kindName = (c: Connection) => ({ stairs: 'stairs', elevator: 'lift', entrance: 'entrance' })[c.kind];

export function lintLinks(doc: StudioDoc): LintIssue[] {
  const issues: LintIssue[] = [];
  const floors = projectFloors(doc);
  const by = new Map(floors.map((f) => [f.floor.id, f]));
  const nodes = new Map(floors.map((f) => [f.floor.id, new Map(f.floor.nodes.map((n) => [n.id, n]))]));
  for (const c of projectOf(doc).connections) {
    const [fa, fb] = [by.get(c.from.floorId), by.get(c.to.floorId)];
    const [a, b] = [nodes.get(c.from.floorId)?.get(c.from.nodeId), nodes.get(c.to.floorId)?.get(c.to.nodeId)];
    const end = a ? { node: a, floorId: c.from.floorId } : b ? { node: b, floorId: c.to.floorId } : null;
    const where = { target: { kind: 'node' as const, id: end?.node.id ?? '' }, at: end ? { x: end.node.x, y: end.node.y } : { x: 0, y: 0 }, floorId: end?.floorId ?? doc.floor.id };
    const unlink: LintFix = { do: 'unlink', connectionId: c.id, label: 'Remove this link' };
    if (!fa || !fb || !a || !b) {
      issues.push({ id: `link-broken-${c.id}`, severity: 'warning', message: `A ${kindName(c)} link points at a point or floor that was deleted, so nobody can use it.`, fix: unlink, ...where });
      continue;
    }
    if (c.kind === 'entrance' || c.id.startsWith(SHAFT_LINK_PREFIX)) continue;
    if (fa.buildingId !== fb.buildingId) {
      issues.push({ id: `link-building-${c.id}`, severity: 'warning', message: `A ${kindName(c)} link joins ${fa.buildingName}, ${fa.floorLabel} to ${fb.buildingName}, ${fb.floorLabel}: two different buildings.`, fix: unlink, ...where });
      continue;
    }
    if (fa.buildingId === OUTDOOR_ID) continue;
    const same = floors.filter((f) => f.buildingId === fa.buildingId);
    const [lo, hi] = [same.indexOf(fa), same.indexOf(fb)].sort((x, y) => x - y);
    if (hi - lo > 1)
      issues.push({
        id: `link-order-${c.id}`,
        severity: 'warning',
        message: `The ${kindName(c)} link between ${same[lo].floorLabel} and ${same[hi].floorLabel} of ${fa.buildingName} skips ${same
          .slice(lo + 1, hi)
          .map((f) => f.floorLabel)
          .join(', ')}: these floors are no longer neighbours.`,
        fix: { do: 'relink', connectionId: c.id, label: 'Link floor by floor' },
        ...where,
      });
  }
  return issues;
}

/** Repairs one problem. The note says what was done. */
export function fixIssue(doc: StudioDoc, fix: LintFix): { doc: StudioDoc; note: string } {
  if (fix.do === 'unlink') return { doc: removeConnection(doc, fix.connectionId), note: 'Link removed.' };
  if (fix.do === 'copy-shaft') {
    const room = projectFloors(doc)
      .find((f) => f.floor.id === fix.fromFloorId)
      ?.floor.rooms.find((r) => r.id === fix.roomId);
    if (!room) return { doc, note: 'That room no longer exists.' };
    const d = onFloor(doc, fix.floorId, (x) => addRoom(x, room.polygon, { label: room.label, name: room.name, type: room.type, aliases: room.aliases, hidden: room.hidden }).doc);
    return { doc: syncShafts(d), note: `“${room.name ?? room.label}” drawn there too. It links by itself where a path runs past its door.` };
  }
  return relink(doc, fix.connectionId);
}

/** One link over several floors → one link per pair of neighbours, through the same stairs / lift in between. */
function relink(doc: StudioDoc, connectionId: string): { doc: StudioDoc; note: string } {
  const c = projectOf(doc).connections.find((x) => x.id === connectionId);
  const all = projectFloors(doc);
  const [fa, fb] = [all.find((f) => f.floor.id === c?.from.floorId), all.find((f) => f.floor.id === c?.to.floorId)];
  if (!c || !fa || !fb) return { doc, note: 'That link no longer exists.' };
  const same = all.filter((f) => f.buildingId === fa.buildingId);
  const up = same.indexOf(fa) < same.indexOf(fb);
  const [low, high] = up ? [c.from, c.to] : [c.to, c.from];
  const between = same.slice(same.findIndex((f) => f.floor.id === low.floorId), same.findIndex((f) => f.floor.id === high.floorId) + 1);
  let d = removeConnection(doc, connectionId);
  let below = { ...low, at: between[0].floor.nodes.find((n) => n.id === low.nodeId), index: 0 };
  const missing: string[] = [];
  const linked: string[] = [];
  for (let i = 1; i < between.length; i++) {
    const f = between[i];
    const last = i === between.length - 1;
    const found = last
      ? f.floor.nodes.find((n) => n.id === high.nodeId)
      : f.floor.nodes.filter((n) => n.kind === c.kind && below.at && distance(n, below.at) <= AUTO_LINK_M).sort((x, y) => distance(x, below.at!) - distance(y, below.at!))[0];
    if (!found) {
      missing.push(f.floorLabel);
      continue;
    }
    if (i - below.index === 1) {
      const { id: _id, from: _from, to: _to, ...rest } = c;
      d = addConnection(d, { ...rest, from: { floorId: below.floorId, nodeId: below.nodeId }, to: { floorId: f.floor.id, nodeId: found.id } });
      linked.push(`${between[i - 1].floorLabel} – ${f.floorLabel}`);
    }
    below = { floorId: f.floor.id, nodeId: found.id, at: found, index: i };
  }
  const what = kindName(c);
  return {
    doc: d,
    note: [
      linked.length ? `Linked ${linked.join(', ')}.` : 'The link was removed.',
      ...(missing.length ? [`${missing.join(', ')} has no ${what} within ${AUTO_LINK_M} m of that spot: draw ${what === 'lift' ? 'it' : 'them'} there to join these floors.`] : []),
    ].join(' '),
  };
}
