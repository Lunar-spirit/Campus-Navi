import { describe, it, expect } from 'vitest';
import { FloorSchema, CampusManifestSchema, QrRecordSchema } from './schema';

// A tiny valid floor: one corridor, one room with one door.
function validFloor() {
  return {
    campusId: 'test-campus',
    buildingId: 'B1',
    id: 'B1-F1',
    rooms: [
      {
        id: 'B1-F1-R001',
        label: '101',
        type: 'classroom',
        polygon: [
          { x: 0, y: 2 },
          { x: 4, y: 2 },
          { x: 4, y: 6 },
          { x: 0, y: 6 },
        ],
        doorNodes: ['B1-F1-N002'],
      },
    ],
    nodes: [
      { id: 'B1-F1-N001', x: 0, y: 1, kind: 'corridor' },
      { id: 'B1-F1-N002', x: 2, y: 1, kind: 'door' },
    ],
    edges: [{ id: 'B1-F1-E001', from: 'B1-F1-N001', to: 'B1-F1-N002' }],
  };
}

function validQr() {
  return {
    shortId: 'a3f9',
    campusId: 'test-campus',
    nodeId: 'B1-F1-N001',
    floorId: 'B1-F1',
    x: 0,
    y: 0.5,
    heightM: 1.4,
    bearing: 0,
    sizeMm: 60,
    label: 'Block 1, Floor 1, corridor start',
  };
}

function validManifest() {
  return {
    schemaVersion: 1,
    mapVersion: 1,
    campusId: 'test-campus',
    name: 'Test Campus',
    buildings: [
      {
        id: 'B1',
        name: 'Main Block',
        placement: { offset: { x: 0, y: 0 }, rotationDeg: 0 },
        floors: [{ id: 'B1-F1', label: 'Floor 1', file: 'B1-F1.json', elevationM: 0 }],
      },
    ],
  };
}

describe('FloorSchema', () => {
  it('accepts a small valid floor', () => {
    expect(FloorSchema.safeParse(validFloor()).success).toBe(true);
  });

  it('fills in defaults (hidden, aliases, edge flags, empty lists)', () => {
    const floor = FloorSchema.parse(validFloor());
    expect(floor.rooms[0].hidden).toBe(false);
    expect(floor.rooms[0].aliases).toEqual([]);
    expect(floor.edges[0]).toMatchObject({ stepFree: true, closed: false, oneWay: false });
    expect(floor.walls).toEqual([]);
    expect(floor.landmarks).toEqual([]);
    expect(floor.qrRecords).toEqual([]);
  });

  it('rejects a room with no doorNodes', () => {
    const floor = validFloor();
    floor.rooms[0].doorNodes = [];
    expect(FloorSchema.safeParse(floor).success).toBe(false);
  });

  it('rejects coordinates given as a [y, x] array', () => {
    const floor = validFloor() as any;
    floor.rooms[0].polygon[0] = [2, 0]; // Leaflet-style array instead of { x, y }
    expect(FloorSchema.safeParse(floor).success).toBe(false);
  });

  it('rejects a floor without campusId', () => {
    const { campusId: _removed, ...floor } = validFloor();
    expect(FloorSchema.safeParse(floor).success).toBe(false);
  });

  it('rejects an unknown node kind', () => {
    const floor = validFloor() as any;
    floor.nodes[0].kind = 'teleporter';
    expect(FloorSchema.safeParse(floor).success).toBe(false);
  });
});

describe('QrRecordSchema', () => {
  it('accepts a valid sticker', () => {
    expect(QrRecordSchema.safeParse(validQr()).success).toBe(true);
  });

  it('rejects bearing 360 (must be 0 up to, not including, 360)', () => {
    expect(QrRecordSchema.safeParse({ ...validQr(), bearing: 360 }).success).toBe(false);
  });

  it('rejects a negative printed size', () => {
    expect(QrRecordSchema.safeParse({ ...validQr(), sizeMm: -5 }).success).toBe(false);
  });

  it('rejects a shortId with capitals or symbols', () => {
    expect(QrRecordSchema.safeParse({ ...validQr(), shortId: 'A3-F9' }).success).toBe(false);
  });
});

describe('CampusManifestSchema', () => {
  it('accepts a valid manifest', () => {
    expect(CampusManifestSchema.safeParse(validManifest()).success).toBe(true);
  });

  it('rejects GPS with only 2 control points', () => {
    const point = { map: { x: 0, y: 0 }, lat: 12.97, lng: 77.59 };
    const manifest = { ...validManifest(), gps: { controlPoints: [point, point] } };
    expect(CampusManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it('rejects an unknown schemaVersion', () => {
    expect(CampusManifestSchema.safeParse({ ...validManifest(), schemaVersion: 2 }).success).toBe(
      false,
    );
  });
});
