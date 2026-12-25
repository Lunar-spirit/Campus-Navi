// lint.ts — checks a floor and explains every problem in plain English, with where to look.
// Errors block export; warnings don't.
import type { Floor, Point } from '../schema';
import { defaultTheme, type Theme } from '../theme';
import { distance } from '../graph';
import { closestPointOnSegment, polygonArea, polygonCenter, polygonSelfIntersects, segmentInsidePolygon } from '../geometry';
import { decorCenter, decorName, decorPolygon, nearestPathLineM, nearestPathNode } from '../decor';
import { decorColourProblem } from '../design/readability';

export interface LintIssue {
  id: string; // stable key for the list
  severity: 'error' | 'warning';
  message: string;
  target: { kind: 'room' | 'node' | 'edge' | 'wall' | 'landmark' | 'decor'; id: string };
  at: Point; // where "Show me" zooms to
  fix?: LintFix; // the checker can repair it (fixIssue in links.ts)
  floorId?: string; // set when the problem is on a floor other than the one being checked (campus checks)
}

/** A repair offered with a "Fix" button. */
export type LintFix =
  | { do: 'relink'; connectionId: string; label: string } // join the same stairs / lift floor by floor
  | { do: 'unlink'; connectionId: string; label: string }
  | { do: 'copy-shaft'; floorId: string; fromFloorId: string; roomId: string; label: string }; // draw the staircase on a floor that misses it

const SOLID_TOUCH_M = 0.05; // a path only brushing a solid block is fine
const SEARCH_PAST_M = 1; // a path line passing this much nearer than any path point: a point is missing
const SEARCH_FAR_M = 10; // a searchable block further than this from any path point gets a warning

const roomName = (r: { label: string; name?: string }) => (/^\d/.test(r.label) ? `Room ${r.label}` : r.name ? `${r.name} (${r.label})` : `“${r.label}”`);

export function lintFloor(floor: Floor, theme: Theme = defaultTheme): LintIssue[] {
  const issues: LintIssue[] = [];
  const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
  const add = (i: LintIssue) => issues.push(i);

  if (floor.rooms.length === 0) add({ id: 'no-rooms', severity: 'warning', message: 'No rooms yet. Draw rooms over the floor plan with the Room tool.', target: { kind: 'room', id: '' }, at: { x: 0, y: 0 } });

  // Rooms
  const byLabel = new Map<string, string[]>();
  for (const room of floor.rooms) {
    const center = room.polygon.length ? polygonCenter(room.polygon) : { x: 0, y: 0 };
    const where = { kind: 'room' as const, id: room.id };
    if (!theme.rooms.types[room.type]) add({ id: `type-${room.id}`, severity: 'warning', message: `${roomName(room)} is a “${room.type}” room, but the Design tab has no such room kind, so it looks like “other”. Add the kind in Design → Rooms, or pick another type.`, target: where, at: center });
    if (room.polygon.length >= 4 && polygonSelfIntersects(room.polygon)) add({ id: `twisted-${room.id}`, severity: 'error', message: `${roomName(room)}'s outline crosses itself. Move its corners so the edges don't cross.`, target: where, at: center });
    else if (room.polygon.length < 3 || polygonArea(room.polygon) < 0.25) add({ id: `tiny-${room.id}`, severity: 'error', message: `${roomName(room)} is too small to be a room. Redraw it with at least three corners.`, target: where, at: center });
    if (room.doorNodes.length === 0) add({ id: `nodoor-${room.id}`, severity: 'error', message: `${roomName(room)} has no door, so nobody can be guided to it. Add one with the Door tool.`, target: where, at: center });
    for (const doorId of room.doorNodes) {
      const door = nodes.get(doorId);
      if (!door) {
        add({ id: `missingdoor-${room.id}-${doorId}`, severity: 'error', message: `${roomName(room)} lists a door that no longer exists. Add the door again.`, target: where, at: center });
        continue;
      }
      const onWall = Math.min(...room.polygon.map((p, i) => closestPointOnSegment(door, p, room.polygon[(i + 1) % room.polygon.length]).distance));
      if (onWall > 0.5) add({ id: `faraway-${doorId}`, severity: 'warning', message: `${roomName(room)}'s door is ${onWall.toFixed(1)} m away from its walls. Drag it onto the wall.`, target: { kind: 'node', id: doorId }, at: { x: door.x, y: door.y } });
    }
    const label = room.label.trim().toLowerCase();
    byLabel.set(label, [...(byLabel.get(label) ?? []), room.id]);
  }
  for (const [label, ids] of byLabel) {
    if (ids.length < 2) continue;
    for (const id of ids.slice(1)) {
      const room = floor.rooms.find((r) => r.id === id)!;
      add({ id: `dup-${id}`, severity: 'error', message: `Two rooms are labelled “${room.label}”. Give each room its own label so searches find the right one.`, target: { kind: 'room', id }, at: polygonCenter(room.polygon) });
    }
    void label;
  }

  // Edges
  for (const e of floor.edges) {
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    if (!a || !b) {
      add({ id: `badedge-${e.id}`, severity: 'error', message: 'A path line points to a path point that no longer exists. Delete the line and draw it again.', target: { kind: 'edge', id: e.id }, at: a ?? b ?? { x: 0, y: 0 } });
      continue;
    }
    const len = distance(a, b);
    if (len < 0.2) add({ id: `short-${e.id}`, severity: 'warning', message: `Two path points are only ${Math.round(len * 100)} cm apart. Delete one so the path doesn't zig-zag.`, target: { kind: 'edge', id: e.id }, at: { x: a.x, y: a.y } });
  }

  // Connectivity: every point should belong to the main path network.
  const adj = new Map<string, string[]>(floor.nodes.map((n) => [n.id, []]));
  for (const e of floor.edges) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
    adj.get(e.from)!.push(e.to);
    adj.get(e.to)!.push(e.from);
  }
  const groups: string[][] = [];
  const seen = new Set<string>();
  for (const n of floor.nodes) {
    if (seen.has(n.id)) continue;
    const group: string[] = [];
    const stack = [n.id];
    seen.add(n.id);
    while (stack.length) {
      const id = stack.pop()!;
      group.push(id);
      for (const m of adj.get(id)!) if (!seen.has(m)) (seen.add(m), stack.push(m));
    }
    groups.push(group);
  }
  groups.sort((a, b) => b.length - a.length);
  for (const group of groups.slice(1)) {
    const node = nodes.get(group[0])!;
    const first = { id: node.id, kind: node.kind, x: node.x, y: node.y };
    const alone = group.length === 1;
    const isDoor = first.kind === 'door';
    add({
      id: `island-${first.id}`,
      severity: 'error',
      message: alone
        ? isDoor
          ? 'A door is not connected to any path. Join it to the corridor with the Path tool.'
          : 'A path point is floating on its own. Join it to the other paths, or delete it.'
        : `${group.length} path points are cut off from the rest of the paths. Connect them, or routes can't reach them.`,
      target: { kind: 'node', id: first.id },
      at: { x: first.x, y: first.y },
    });
  }

  // Walls
  const doorIds = new Set(floor.rooms.flatMap((r) => r.doorNodes));
  if (floor.walls.length > 0) {
    const opened = new Set(floor.walls.flatMap((w) => w.openings.map((o) => o.doorNodeId)));
    for (const w of floor.walls) {
      for (const o of w.openings) {
        const door = nodes.get(o.doorNodeId);
        const len = distance(w.start, w.end);
        if (door && doorIds.has(o.doorNodeId) && len > 0) {
          const t = (o.startM + o.endM) / 2 / len;
          const gap = { x: w.start.x + (w.end.x - w.start.x) * t, y: w.start.y + (w.end.y - w.start.y) * t };
          if (distance(gap, door) > 0.75)
            add({ id: `moved-${o.doorNodeId}`, severity: 'warning', message: 'A door has moved away from its gap in the wall. Regenerate the walls after moving doors.', target: { kind: 'node', id: o.doorNodeId }, at: { x: door.x, y: door.y } });
        }
        if (!doorIds.has(o.doorNodeId)) add({ id: `opening-${w.id}-${o.doorNodeId}`, severity: 'warning', message: 'A wall has a gap with no door. Regenerate the walls.', target: { kind: 'wall', id: w.id }, at: w.start });
      }
    }
    for (const id of doorIds) {
      const door = nodes.get(id);
      if (door && !opened.has(id)) add({ id: `nogap-${id}`, severity: 'warning', message: 'A door has no gap in the walls. Regenerate the walls after moving doors.', target: { kind: 'node', id }, at: { x: door.x, y: door.y } });
    }
  }

  // Landmarks
  for (const l of floor.landmarks) {
    if (!nodes.has(l.nodeId)) add({ id: `landmark-${l.id}`, severity: 'error', message: `The landmark “${l.name}” is attached to a path point that no longer exists. Place it again.`, target: { kind: 'landmark', id: l.id }, at: { x: 0, y: 0 } });
  }

  // Decoration blocks: never errors (they can't break a route), but a path through a solid one is wrong.
  for (const d of floor.decor) {
    const name = decorName(theme, d);
    const Name = name.charAt(0).toUpperCase() + name.slice(1); // at the start of a sentence
    const ring = decorPolygon(d.shape);
    const at = decorCenter(d.shape);
    const where = { kind: 'decor' as const, id: d.id };
    if (d.shape.kind === 'polygon' && polygonSelfIntersects(d.shape.points)) add({ id: `decor-twisted-${d.id}`, severity: 'warning', message: `${Name}: its outline crosses itself. Move its corners so the edges don't cross.`, target: where, at });
    if (d.solid) {
      for (const e of floor.edges) {
        const a = nodes.get(e.from);
        const b = nodes.get(e.to);
        const hit = a && b ? segmentInsidePolygon(a, b, ring) : null;
        if (hit && hit.lengthM > SOLID_TOUCH_M)
          add({ id: `solid-${d.id}-${e.id}`, severity: 'warning', message: `A path runs through ${name}, which is solid. Move the path around it, or switch off “Solid” if people can walk there.`, target: where, at: hit.middle });
      }
    }
    if (d.searchable && !d.label) add({ id: `decor-nolabel-${d.id}`, severity: 'warning', message: `${Name} is set to show in search but has no label, so nobody can find it. Give it a label.`, target: where, at });
    if (d.searchable && d.label) {
      const near = nearestPathNode(floor, d);
      if (!near) add({ id: `decor-nopath-${d.id}`, severity: 'warning', message: `${Name} is set to show in search, but this floor has no path to guide people along. Draw one with the Path tool.`, target: where, at });
      else if (near.distanceM > nearestPathLineM(floor, ring) + SEARCH_PAST_M) add({ id: `decor-past-${d.id}`, severity: 'warning', message: `A path runs past ${name}, but its nearest path point is ${Math.round(near.distanceM)} m away, so people are guided past it. Click on the path next to it with the Path tool to add a point.`, target: where, at });
      else if (near.distanceM > SEARCH_FAR_M) add({ id: `decor-far-${d.id}`, severity: 'warning', message: `${Name} is ${Math.round(near.distanceM)} m from the nearest path point, so people are only guided that close. Bring a path nearer.`, target: where, at });
    }
    const colour = decorColourProblem(theme, d);
    if (colour) add({ id: `decor-colour-${d.id}`, severity: 'warning', message: colour, target: where, at });
  }

  return issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
}
