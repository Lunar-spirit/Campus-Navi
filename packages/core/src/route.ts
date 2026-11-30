// route.ts — finds the shortest walk between two nodes using the A* ("A-star") algorithm.
//
// The idea of A*, in plain words:
//   - Keep a list of "places I could explore next" (the open list).
//   - For each place, add up:
//       g = how far I've actually walked to get there, plus
//       h = a guess of how far is left (straight-line distance to the goal, "as the crow flies").
//     f = g + h is the best possible total if I go through that place.
//   - Always explore the place with the smallest f first.
//   - Stop as soon as the place I pick is the goal.
// Because the straight line is never longer than the real walk, the first time we pick
// the goal we know we've found the shortest route.

import { distance, type Graph } from './graph'; // the graph type and our distance helper

/** A found route: the node IDs in walking order, and the total length in meters. */
export interface Route {
  nodeIds: string[]; // e.g. ['B1-F2-N004', 'B1-F2-N003', ..., 'B1-F2-N017']
  length: number; // total walking distance in meters
}

/**
 * Finds the shortest route from one node to another.
 * Returns null when there is no route (e.g. the only corridor is closed).
 * Throws an error if either ID isn't a node at all (that's a typo, not "no route").
 */
export function findRoute(graph: Graph, fromNodeId: string, toNodeId: string): Route | null {
  const start = graph.nodes.get(fromNodeId); // look up the starting node
  const goal = graph.nodes.get(toNodeId); // look up the destination node
  if (!start) throw new Error(`Unknown start node: ${fromNodeId}`); // typo in the start ID
  if (!goal) throw new Error(`Unknown destination node: ${toNodeId}`); // typo in the goal ID

  const open = new Set<string>([start.id]); // places to explore next; we begin at the start
  const cameFrom = new Map<string, string>(); // for each node: which node we reached it from
  const g = new Map<string, number>([[start.id, 0]]); // real distance walked so far; start = 0 m
  const f = new Map<string, number>([[start.id, distance(start, goal)]]); // g + straight-line guess

  while (open.size > 0) {
    // keep going while there's somewhere left to explore

    // Pick the open node with the smallest f (best possible total).
    // (Checking every node is simple and fine for one floor; a "priority queue" is faster for huge maps.)
    let current = ''; // the node we'll explore this round
    let bestF = Infinity; // smallest f seen so far; start with "infinitely big"
    for (const id of open) {
      // look at each open node
      const fid = f.get(id) ?? Infinity; // its f value (Infinity if somehow missing)
      if (fid < bestF) {
        // is it better than the best so far?
        bestF = fid; // remember the new best f
        current = id; // and which node it was
      }
    }

    if (current === goal.id) {
      // we picked the goal: the shortest route is found
      return { nodeIds: rebuildPath(cameFrom, current), length: g.get(current)! }; // trace it back
    }

    open.delete(current); // we're exploring it now, so take it off the "to explore" list

    for (const step of graph.adjacency.get(current) ?? []) {
      // look at every neighbour we can walk to from here
      const tentativeG = g.get(current)! + step.length; // distance to the neighbour if we go via current
      if (tentativeG < (g.get(step.to) ?? Infinity)) {
        // is this a shorter way to that neighbour than any we knew?
        cameFrom.set(step.to, current); // remember: the best way to the neighbour is from current
        g.set(step.to, tentativeG); // save the new, shorter walked distance
        const neighbour = graph.nodes.get(step.to)!; // get the neighbour's coordinates
        f.set(step.to, tentativeG + distance(neighbour, goal)); // new f = walked + straight-line guess
        open.add(step.to); // make sure the neighbour is on the "to explore" list
      }
    }
  }

  return null; // explored everything reachable and never hit the goal: no route
}

/** Walks the cameFrom links backwards from the goal to the start, then flips the list. */
function rebuildPath(cameFrom: Map<string, string>, goalId: string): string[] {
  const path = [goalId]; // begin at the goal
  let id = goalId; // the node we're currently stepping back from
  while (cameFrom.has(id)) {
    // as long as we know where this node was reached from...
    id = cameFrom.get(id)!; // ...step back to that node
    path.push(id); // and add it to the list
  }
  return path.reverse(); // the list is goal → start, so flip it to start → goal
}
