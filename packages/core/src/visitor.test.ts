import { describe, it, expect } from 'vitest';
import { CampusManifestSchema, FloorSchema, PresetSchema } from './schema';
import { buildGraph } from './graph';
import { findRoute } from './route';
import { makeSteps } from './steps';
import { headingFacingSticker } from './heading';
import { editDistance, normalizeQuery, searchRooms } from './search';
import { defaultPresets, nearestRoom, presetRooms } from './presets';
import sampleFloorJson from '../samples/sample-floor.json';
import sampleCampusJson from '../samples/sample-campus.json';

const floor = FloorSchema.parse(sampleFloorJson);
const campus = CampusManifestSchema.parse(sampleCampusJson);
const graph = buildGraph(floor);
const ids = (results: { room: { id: string } }[]) => results.map((r) => r.room.id);

describe('searchRooms', () => {
  it('finds a room by number, with or without "room"', () => {
    expect(ids(searchRooms(floor.rooms, '214'))[0]).toBe('B1-F2-R214');
    expect(ids(searchRooms(floor.rooms, 'Room 214'))[0]).toBe('B1-F2-R214');
    expect(ids(searchRooms(floor.rooms, 'rm. 214'))[0]).toBe('B1-F2-R214');
  });

  it('finds by name and by alias', () => {
    expect(ids(searchRooms(floor.rooms, 'physics lab'))[0]).toBe('B1-F2-R214');
    expect(ids(searchRooms(floor.rooms, 'chem lab'))[0]).toBe('B1-F2-R205');
    expect(ids(searchRooms(floor.rooms, 'staff room'))[0]).toBe('B1-F2-R204');
    expect(ids(searchRooms(floor.rooms, 'cafeteria'))[0]).toBe('B1-F2-RCN1');
  });

  it('tolerates typos', () => {
    expect(ids(searchRooms(floor.rooms, 'phisics'))[0]).toBe('B1-F2-R214');
    expect(ids(searchRooms(floor.rooms, 'cantene'))[0]).toBe('B1-F2-RCN1');
    expect(ids(searchRooms(floor.rooms, 'admisions'))[0]).toBe('B1-F2-R210');
    expect(ids(searchRooms(floor.rooms, 'princpal'))[0]).toBe('B1-F2-R216');
    expect(ids(searchRooms(floor.rooms, 'washrom'))).toEqual(expect.arrayContaining(['B1-F2-RWC1', 'B1-F2-RWC2']));
  });

  it('finds while still typing (prefix)', () => {
    expect(ids(searchRooms(floor.rooms, 'phy'))[0]).toBe('B1-F2-R214');
    expect(ids(searchRooms(floor.rooms, '21'))).toEqual(expect.arrayContaining(['B1-F2-R210', 'B1-F2-R214', 'B1-F2-R216']));
  });

  it('never guesses room numbers from a typo', () => {
    expect(ids(searchRooms(floor.rooms, '215'))).toEqual([]);
  });

  it('never shows hidden rooms', () => {
    expect(searchRooms(floor.rooms, 'electrical')).toEqual([]);
    expect(searchRooms(floor.rooms, 'EL')).toEqual([]);
  });

  it('returns nothing for empty or junk queries', () => {
    expect(searchRooms(floor.rooms, '   ')).toEqual([]);
    expect(searchRooms(floor.rooms, 'zzzzqqq')).toEqual([]);
  });

  it('helpers', () => {
    expect(normalizeQuery("  Room #214, Principal's  ")).toBe('214 principals');
    expect(editDistance('teh', 'the')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(3);
  });
});

describe('presets', () => {
  it('the sample campus has the four visitor presets', () => {
    expect(campus.presets?.map((p) => p.label)).toEqual(['Admissions', 'Principal', 'Restrooms', 'Canteen']);
    expect(defaultPresets.map((p) => p.id)).toEqual(['admissions', 'principal', 'restrooms', 'canteen']);
  });

  it('a preset needs a room type or a word to match', () => {
    expect(PresetSchema.safeParse({ id: 'x', label: 'X' }).success).toBe(false);
  });

  it('finds the rooms behind each preset', () => {
    const find = (id: string) => presetRooms(campus.presets!.find((p) => p.id === id)!, floor.rooms).map((r) => r.id);
    expect(find('admissions')).toEqual(['B1-F2-R210']);
    expect(find('principal')).toEqual(['B1-F2-R216']);
    expect(find('restrooms').sort()).toEqual(['B1-F2-RWC1', 'B1-F2-RWC2']);
    expect(find('canteen')).toEqual(['B1-F2-RCN1']);
  });

  it('picks the nearest restroom from where you are', () => {
    const restrooms = presetRooms(defaultPresets[2], floor.rooms);
    expect(nearestRoom(restrooms, graph, 'B1-F2-N004')?.id).toBe('B1-F2-RWC1'); // from 201
    expect(nearestRoom(restrooms, graph, 'B1-F2-N017')?.id).toBe('B1-F2-RWC2'); // from 214
    expect(nearestRoom(restrooms, graph, null)?.id).toBeDefined(); // start unknown: still one
    expect(nearestRoom([], graph, 'B1-F2-N004')).toBeNull();
  });
});

describe('first instruction relative to a scanned sticker', () => {
  const fromSticker = (shortId: string, roomId: string) => {
    const qr = floor.qrRecords.find((q) => q.shortId === shortId)!;
    const room = floor.rooms.find((r) => r.id === roomId)!;
    const route = findRoute(graph, qr.nodeId, room.doorNodes[0])!;
    return makeSteps(route, floor, { startFacingDeg: headingFacingSticker(qr.bearing) }).map((s) => s.text);
  };

  it('facing the north-wall sticker, a route going east starts with a right turn', () => {
    expect(fromSticker('a3f9', 'B1-F2-R214')[0]).toBe('Turn right, then walk straight 26 m to the water cooler, then turn left');
  });

  it('facing the east-wall sticker at the corner, a route going north starts with a left turn', () => {
    expect(fromSticker('k7m2', 'B1-F2-R214')).toEqual(['Turn left, then walk straight 12 m. Room 214 is on your right.']);
  });

  it('a route going back the way the sticker faces starts by turning around', () => {
    expect(fromSticker('k7m2', 'B1-F2-R201')[0]).toMatch(/^Turn around, so the sticker is behind you, then walk straight/);
  });

  it('facing the west-wall sticker, going south to the canteen is a left turn', () => {
    expect(fromSticker('p4x8', 'B1-F2-RCN1')).toEqual(['Turn left, then walk straight 5 m. Canteen is on your left.']);
  });

  it('without a facing direction the steps are unchanged', () => {
    const route = findRoute(graph, 'B1-F2-N002', 'B1-F2-N017')!;
    expect(makeSteps(route, floor)[0].text).toBe('Walk straight 26 m to the water cooler, then turn left');
  });
});
