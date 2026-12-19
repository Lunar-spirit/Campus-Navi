// steps.ts — turns a route (a list of node IDs) into the step-by-step instructions
// people read on their phone: "Walk straight 24 m to the water cooler, then turn left".
//
// A step ends only where the walker has something to notice or decide (a "decision point"):
//   - a real turn (30° or more),
//   - a corridor junction (3+ corridors meet),
//   - a landmark (unless it is just before the next turn: "then turn left after the water cooler"),
//   - the destination.
// Everywhere else, straight bits are merged into one longer "walk straight" step.
// (Floor changes — "take the stairs up" — come in step 5.2, when routes can span floors.)

import type { Floor, Node, Point } from './schema'; // data types from the schema
import type { Route } from './route'; // the result of findRoute()
import { distance } from './graph'; // straight-line distance in meters

/** One instruction shown on the phone. */
export interface Step {
  text: string; // the sentence, e.g. "Walk straight 24 m to the water cooler, then turn left"
  distanceM: number; // how far this step walks, in meters
  endNodeId: string; // the node where this step finishes
  nodeIds: string[]; // every node in this step, start to end (used to draw this part of the line)
  endAction: Turn | 'arrive'; // what happens at the end: a turn, going straight on, or arriving
  change?: FloorChange; // set on a floor-change step ("Take the stairs up to Floor 2")
  parts?: StepParts; // the sentence's pieces (voice guidance says them in other languages)
}

/** The pieces a walking step's sentence is made of. */
export interface StepParts {
  firstTurn?: Turn; // facing a sticker: the turn to make before walking
  leave?: string; // the room you start at ("Room 201")
  walkM: number; // whole meters; 0 with `leave` = just step out
  to?: string; // the landmark the step ends at ("water cooler")
  after?: string; // a landmark just before the step's end ("turn left after the water cooler")
  towards?: string; // stairs / lift / entrance the step ends at ("the stairs", "Stairs A")
  then?: Turn; // what to do at the end (missing when arriving or reaching stairs)
  arrive?: { place?: string; side: Turn }; // the destination and which side it is on
}

/** A landmark this close before a turn (or the destination) is mentioned there instead of ending its own step. */
export const LANDMARK_LEAD_M = 15;

/** Going to another floor, into a building or outside. */
export interface FloorChange {
  kind: 'stairs' | 'elevator' | 'entrance';
  toFloorId: string;
  toName: string; // "Floor 2", "Science Block, Floor 2", "Outside"
  up: boolean | null; // null = same level (an entrance)
  name?: string; // the staircase / lift's own name, e.g. "Stairs A"
}

/** What a walker does at a node. */
export type Turn = 'straight' | 'left' | 'right' | 'uturn';

/**
 * How much you turn at `b` when walking a → b → c, in degrees.
 * 0 = straight on, positive = turning LEFT, negative = turning RIGHT, ±180 = going back.
 * (y goes UP in our drawings, so "anticlockwise" is a left turn.)
 */
export function turnAngle(a: Point, b: Point, c: Point): number {
  const inX = b.x - a.x; // direction we arrive in (x part)
  const inY = b.y - a.y; // direction we arrive in (y part)
  const outX = c.x - b.x; // direction we leave in (x part)
  const outY = c.y - b.y; // direction we leave in (y part)
  const cross = inX * outY - inY * outX; // "cross product": positive when the turn is anticlockwise (left)
  const dot = inX * outX + inY * outY; // "dot product": positive when both directions roughly agree
  return (Math.atan2(cross, dot) * 180) / Math.PI; // atan2 turns those two into an angle; convert radians → degrees
}

/** Applies the turn rules: under 30° straight, 30°–150° left/right, over 150° U-turn. */
export function classifyTurn(angleDeg: number): Turn {
  const size = Math.abs(angleDeg); // how big the turn is, ignoring left/right
  if (size < 30) return 'straight'; // small bends don't count as turns
  if (size > 150) return 'uturn'; // almost going back the way you came
  return angleDeg > 0 ? 'left' : 'right'; // positive = left, negative = right (see turnAngle)
}

/** Splits a route into steps that end at decision points. */
export interface MakeStepsOptions {
  /** Which way the walker faces at the start (e.g. facing a scanned sticker), in map degrees. */
  startFacingDeg?: number;
  /** The route ends at stairs / an elevator / an entrance rather than a room: "Walk straight 12 m to the stairs." */
  towards?: string;
  /** The route starts where you just came off stairs / an elevator / through an entrance (no "Leave …"). */
  fromConnection?: boolean;
}

/** Splits a route into steps; with startFacingDeg the first instruction starts with the turn to make from there. */
export function makeSteps(route: Route, floor: Floor, options: MakeStepsOptions = {}): Step[] {
  const steps = makeRouteSteps(route, floor, options);
  if (options.startFacingDeg === undefined || route.nodeIds.length < 2) return steps;
  const nodeById = new Map(floor.nodes.map((n) => [n.id, n]));
  const a = nodeById.get(route.nodeIds[0])!;
  const b = nodeById.get(route.nodeIds[1])!;
  const firstBearing = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI; // clockwise from up
  const clockwise = ((((firstBearing - options.startFacingDeg) % 360) + 540) % 360) - 180; // + = to the right
  const turn = classifyTurn(-clockwise); // classifyTurn: + = left
  const first = steps[0];
  const parts: StepParts = { ...first.parts!, firstTurn: turn };
  return [{ ...first, text: stepSentence(parts), parts }, ...steps.slice(1)];
}

function makeRouteSteps(route: Route, floor: Floor, options: MakeStepsOptions = {}): Step[] {
  const ids = route.nodeIds; // the route's node IDs in walking order
  const nodeById = new Map(floor.nodes.map((n) => [n.id, n])); // quick "ID → node" lookup
  const node = (id: string): Node => nodeById.get(id)!; // small helper to fetch a node by ID
  const last = ids.length - 1; // index of the destination in the route

  // Which room (if any) has a door at the destination / start? Used for "Room 214 is on your right".
  const destRoom = options.towards ? undefined : roomAtDoor(floor, ids[last]); // e.g. "Room 214", or undefined
  const startRoom = options.fromConnection ? undefined : roomAtDoor(floor, ids[0]); // e.g. "Room 201", or undefined

  if (ids.length === 1) {
    // start and destination are the same node: nothing to walk
    const where = destRoom ?? 'your destination'; // name it if we can
    return [{ text: `You are already at ${where}.`, distanceM: 0, endNodeId: ids[0], nodeIds: [...ids], endAction: 'arrive' }];
  }

  // The turn at route position i (needs a node before and after it).
  const turnAt = (i: number): Turn =>
    classifyTurn(turnAngle(node(ids[i - 1]), node(ids[i]), node(ids[i + 1])));

  // Landmark name at a node, e.g. "water cooler" (first one if there are several).
  const landmarkAt = (id: string) => floor.landmarks.find((l) => l.nodeId === id)?.name;

  // A corridor junction = 3+ connections to nodes that are NOT doors.
  // (Doors are side exits into rooms, not corridor choices, so walking past a door isn't a decision.)
  const isJunction = (id: string): boolean => {
    const neighbours = new Set<string>(); // the node's distinct neighbours
    for (const e of floor.edges) {
      // look through every edge on the floor
      if (e.from === id) neighbours.add(e.to); // edge starts here → its other end is a neighbour
      if (e.to === id) neighbours.add(e.from); // edge ends here → its other end is a neighbour
    }
    const corridorNeighbours = [...neighbours].filter((n) => node(n)?.kind !== 'door'); // drop doors
    return corridorNeighbours.length >= 3; // 3 or more corridors meet here
  };

  // 1. Find the decision points (as positions in the route). The start always begins a step.
  const breaks: number[] = [0]; // position 0 = the start
  for (let i = 1; i < last; i++) {
    // every node between start and destination
    const id = ids[i]; // this node's ID
    if (turnAt(i) !== 'straight' || isJunction(id)) breaks.push(i); // a decision point
  }
  breaks.push(last); // the destination always ends the last step
  // Landmarks: just before the next break → "turn left after the water cooler"; otherwise a step of their own.
  const after = new Map<number, string>(); // break position → landmark just before it
  const along = (i: number, j: number) => {
    let m = 0;
    for (let k = i; k < j; k++) m += distance(node(ids[k]), node(ids[k + 1]));
    return m;
  };
  for (let i = 1; i < last; i++) {
    const name = landmarkAt(ids[i]);
    if (!name || breaks.includes(i)) continue;
    const j = breaks.find((b) => b > i)!;
    if (!after.has(j) && !landmarkAt(ids[j]) && along(i, j) <= LANDMARK_LEAD_M) after.set(j, name);
    else breaks.push(i);
  }
  breaks.sort((a, b) => a - b);

  // 2. Which side is the destination door on? Look at the turn into it from the node before.
  const arrivalTurn: Turn = last >= 2 ? turnAt(last - 1) : 'straight'; // no node before → straight ahead
  if (destRoom && breaks.length > 2 && breaks[breaks.length - 2] === last - 1) {
    // The final turn is just the 1-step hop into the door, so don't make it its own step:
    // "Walk straight 12 m. Room 214 is on your right." reads better than "turn right, walk 1 m".
    const hop = breaks.splice(breaks.length - 2, 1)[0]; // remove that break; the last step now ends at the door
    if (after.has(hop) && !after.has(last)) after.set(last, after.get(hop)!);
    else if (landmarkAt(ids[hop]) && !after.has(last)) after.set(last, landmarkAt(ids[hop])!);
  }

  // 3. Build one step for each pair of neighbouring breaks.
  const steps: Step[] = []; // the finished steps
  for (let k = 0; k < breaks.length - 1; k++) {
    // for each step...
    const from = breaks[k]; // route position where this step starts
    const to = breaks[k + 1]; // route position where this step ends
    const stepIds = ids.slice(from, to + 1); // the node IDs in this step (start and end included)

    let meters = 0; // add up the length of each piece of this step
    for (let i = from; i < to; i++) meters += distance(node(ids[i]), node(ids[i + 1]));
    const m = Math.round(meters); // whole meters for the sentence

    const parts: StepParts = { walkM: k === 0 && startRoom && to === 1 ? 0 : m };
    if (k === 0 && startRoom) parts.leave = startRoom; // first step, starting at a room's door
    const lead = after.get(to);
    if (lead) parts.after = lead;
    if (to === last && options.towards) parts.towards = options.towards; // "Walk straight 12 m to the stairs."
    else if (to === last) parts.arrive = { ...(destRoom ? { place: destRoom } : {}), side: arrivalTurn };
    else {
      const landmark = landmarkAt(ids[to]); // is there a landmark here?
      if (landmark) parts.to = landmark;
      parts.then = turnAt(to);
    }

    const endAction = to === last ? (options.towards ? 'straight' : 'arrive') : turnAt(to); // what the walker does at the end of this step
    steps.push({ text: stepSentence(parts), distanceM: meters, endNodeId: ids[to], nodeIds: stepIds, endAction, parts }); // save the step
  }

  return steps; // all done
}

/** The English sentence for a walking step. */
export function stepSentence(p: StepParts): string {
  // The "walking" part: "Leave Room 201" (tiny hop), "Leave Room 201 and walk straight 12 m", "Walk straight 12 m".
  let walk = p.leave ? (p.walkM === 0 ? `Leave ${p.leave}` : `Leave ${p.leave} and walk straight ${p.walkM} m`) : `Walk straight ${p.walkM} m`;
  let text: string;
  if (p.towards) text = `${walk}${p.after ? `, past the ${p.after},` : ''} to ${p.towards}.`;
  else if (p.arrive) {
    const near = p.after ? `, just after the ${p.after}` : '';
    text = p.arrive.place ? `${walk}. ${p.arrive.place} is ${sideText(p.arrive.side)}${near}.` : `${walk}${p.after ? `, past the ${p.after}` : ''}. You have arrived.`;
  } else {
    if (p.to) walk += ` to the ${p.to}`; // "...to the water cooler"
    const joiner = p.leave && p.walkM === 0 ? ' and ' : ', then '; // "Leave Room 201 and turn right"
    const turn = p.then ?? 'straight';
    const landmark = p.after ? (turn === 'straight' ? ` past the ${p.after}` : ` after the ${p.after}`) : '';
    text = `${walk}${joiner}${actionText(turn)}${landmark}`; // "..., then turn left after the water cooler"
  }
  if (p.firstTurn === undefined) return text;
  const lead =
    p.firstTurn === 'left' ? 'Turn left' : p.firstTurn === 'right' ? 'Turn right' : p.firstTurn === 'uturn' ? 'Turn around, so the sticker is behind you' : 'Go straight ahead';
  return `${lead}, then ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

/** What to say at a decision point. */
function actionText(turn: Turn): string {
  if (turn === 'left') return 'turn left';
  if (turn === 'right') return 'turn right';
  if (turn === 'uturn') return 'turn around';
  return 'keep going straight'; // a junction or landmark where you don't turn
}

/** Where the destination is, based on the last turn into its door. */
function sideText(turn: Turn): string {
  if (turn === 'left') return 'on your left';
  if (turn === 'right') return 'on your right';
  if (turn === 'uturn') return 'behind you';
  return 'straight ahead';
}

/** "Room 214" for numbered rooms, otherwise the room's name ("Restroom"). Undefined if no room has this door. */
function roomAtDoor(floor: Floor, nodeId: string): string | undefined {
  const room = floor.rooms.find((r) => r.doorNodes.includes(nodeId)); // the room whose door this is
  if (!room) return undefined; // not a door of any room
  if (/^\d/.test(room.label)) return `Room ${room.label}`; // label starts with a digit → "Room 214"
  return room.name ?? room.label; // otherwise use its name, e.g. "Restroom"
}
