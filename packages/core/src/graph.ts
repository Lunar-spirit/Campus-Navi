// graph.ts — turns a floor's nodes and edges into a "graph" that routing can walk.
//
// An "adjacency list" is just: for every node, a list of the nodes you can walk to
// directly from it, and how far each one is. Like a list of neighbours per house.

import type { Floor, Node, Point } from './schema'; // the data types from our schema

/** One way out of a node: which node it leads to, and how long the walk is. */
export interface GraphEdge {
  to: string; // the ID of the neighbouring node
  length: number; // walking distance in meters (calculated, never typed by hand)
  edgeId: string; // which edge in the floor file this came from (handy for debugging)
}

/** The finished graph that findRoute() uses. */
export interface Graph {
  nodes: Map<string, Node>; // look up any node by its ID, e.g. nodes.get('B1-F2-N004')
  adjacency: Map<string, GraphEdge[]>; // for each node ID: the list of ways out of it
}

/** Extra choices when building the graph. */
export interface BuildGraphOptions {
  stepFreeOnly?: boolean; // true = leave out any edge with steps (for wheelchairs, prams, trolleys)
}

/** Straight-line distance between two points, in meters (Pythagoras: √(dx² + dy²)). */
export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y); // Math.hypot does the square root of the sum of squares
}

/** Builds the adjacency list for one floor. */
export function buildGraph(floor: Floor, options: BuildGraphOptions = {}): Graph {
  const nodes = new Map<string, Node>(); // empty "ID → node" lookup table
  const adjacency = new Map<string, GraphEdge[]>(); // empty "ID → ways out" table

  for (const node of floor.nodes) {
    // go through every node on the floor
    nodes.set(node.id, node); // remember it by its ID
    adjacency.set(node.id, []); // start it with no ways out (even if it ends up alone)
  }

  for (const edge of floor.edges) {
    // go through every edge on the floor
    if (edge.closed) continue; // closed corridor: skip it, as if it isn't there
    if (options.stepFreeOnly && !edge.stepFree) continue; // has steps and we asked for step-free: skip

    const from = nodes.get(edge.from); // find the node at one end
    const to = nodes.get(edge.to); // find the node at the other end
    if (!from || !to) {
      // one of the IDs doesn't match any node: the data has a typo
      throw new Error(`Edge ${edge.id} points at a node that doesn't exist`); // stop loudly so it gets fixed
    }

    const length = distance(from, to); // work out how long this edge is from the coordinates

    adjacency.get(from.id)!.push({ to: to.id, length, edgeId: edge.id }); // you can walk from → to
    if (!edge.oneWay) {
      // most edges work in both directions...
      adjacency.get(to.id)!.push({ to: from.id, length, edgeId: edge.id }); // ...so also add to → from
    }
  }

  return { nodes, adjacency }; // hand back the finished graph
}
