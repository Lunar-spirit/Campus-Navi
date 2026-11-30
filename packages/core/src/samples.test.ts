// Loads the sample JSON files and checks them.
// Part 1: does Zod accept them? (right shape)
// Part 2: do all the IDs point at things that really exist? (Zod doesn't check this,
//         so these tests catch typos in hand-written JSON.)
import { describe, it, expect } from 'vitest';
import { FloorSchema, CampusManifestSchema } from './schema';
import sampleFloorJson from '../samples/sample-floor.json';
import sampleCampusJson from '../samples/sample-campus.json';

describe('sample files pass the Zod schema', () => {
  it('sample-floor.json is a valid Floor', () => {
    const result = FloorSchema.safeParse(sampleFloorJson);
    // If this fails, the message lists exactly which field is wrong.
    expect(result.error?.issues ?? []).toEqual([]);
  });

  it('sample-campus.json is a valid CampusManifest', () => {
    const result = CampusManifestSchema.safeParse(sampleCampusJson);
    expect(result.error?.issues ?? []).toEqual([]);
  });
});

describe('sample files are consistent', () => {
  const floor = FloorSchema.parse(sampleFloorJson);
  const campus = CampusManifestSchema.parse(sampleCampusJson);
  const nodeIds = new Set(floor.nodes.map((n) => n.id));

  it('has no duplicate IDs', () => {
    const allIds = [
      ...floor.rooms.map((r) => r.id),
      ...floor.nodes.map((n) => n.id),
      ...floor.edges.map((e) => e.id),
      ...floor.walls.map((w) => w.id),
      ...floor.landmarks.map((l) => l.id),
    ];
    expect(allIds.length).toBe(new Set(allIds).size);
  });

  it('every room door points at a real "door" or "stairs" node', () => {
    for (const room of floor.rooms) {
      for (const doorId of room.doorNodes) {
        const node = floor.nodes.find((n) => n.id === doorId);
        expect(node, `${room.id} door ${doorId}`).toBeDefined();
        expect(['door', 'stairs', 'elevator', 'entrance']).toContain(node!.kind);
      }
    }
  });

  it('every edge connects two real nodes', () => {
    for (const edge of floor.edges) {
      expect(nodeIds.has(edge.from), `${edge.id} from`).toBe(true);
      expect(nodeIds.has(edge.to), `${edge.id} to`).toBe(true);
    }
  });

  it('every landmark, wall opening and QR sticker points at a real node', () => {
    for (const l of floor.landmarks) expect(nodeIds.has(l.nodeId), l.id).toBe(true);
    for (const w of floor.walls)
      for (const o of w.openings) expect(nodeIds.has(o.doorNodeId), w.id).toBe(true);
    for (const q of floor.qrRecords) expect(nodeIds.has(q.nodeId), q.shortId).toBe(true);
  });

  it('every node is connected to at least one edge (no floating dots)', () => {
    const used = new Set(floor.edges.flatMap((e) => [e.from, e.to]));
    for (const node of floor.nodes) expect(used.has(node.id), node.id).toBe(true);
  });

  it('the floor, its QR stickers and the manifest all use the same campusId', () => {
    expect(floor.campusId).toBe(campus.campusId);
    for (const q of floor.qrRecords) {
      expect(q.campusId).toBe(campus.campusId);
      expect(q.floorId).toBe(floor.id);
    }
  });

  it('the manifest lists this floor in the right building', () => {
    const building = campus.buildings.find((b) => b.id === floor.buildingId);
    expect(building).toBeDefined();
    expect(building!.floors.map((f) => f.id)).toContain(floor.id);
  });

  it('has the rooms the later routing tests will use (201 and 214)', () => {
    const labels = floor.rooms.map((r) => r.label);
    expect(labels).toContain('201');
    expect(labels).toContain('214');
  });
});
