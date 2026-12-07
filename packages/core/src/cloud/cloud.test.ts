import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sampleFloors } from '../../samples/sample';
import sampleTimetableJson from '../../samples/sample-timetable.json';
import { createStudioDoc, exportMap, type StudioDoc } from '../editor';
import { CampusManifestSchema, FloorSchema } from '../schema';
import { parseCsv } from './csv';
import { applyRoomChanges, batches, importExamCsv, importRoomsCsv, maskPin } from './imports';
import { buildPublication, manifestFiles, publishedBaseUrl } from './publish';
import { TimetableSchema, highlightedClass, importTimetableCsv, normalTime, todaysClasses } from './timetable';

const csv = (name: string) => readFileSync(join(__dirname, '../../samples/csv', name), 'utf8');
const allRooms = [...sampleFloors.values()].flatMap((f) => f.rooms);

/** A Studio document holding the sample's two Main Block floors (B1-F2 open, B1-F1 parked). */
function sampleDoc(): StudioDoc {
  const base = createStudioDoc({ campusId: 'demo-campus' });
  const f1 = sampleFloors.get('B1-F1')!;
  const f2 = sampleFloors.get('B1-F2')!;
  return {
    ...base,
    floor: f2,
    project: {
      buildings: [{ id: f2.buildingId, name: 'Main Block', placement: { offset: { x: 0, y: 0 }, rotationDeg: 0 } }],
      floors: [{ floor: f1, counters: base.counters, calibration: null, plan: base.plan, floorLabel: 'Floor 1', elevationM: 0 }],
      connections: [],
      gps: [],
      mapVersion: 0,
    },
    floorLabel: 'Floor 2',
    elevationM: 3.5,
  };
}

describe('CSV reading', () => {
  it('handles quotes, commas in quotes, CRLF, a BOM and blank lines', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n3,\n')).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['x, y', 'say "hi"'] },
      { line: 4, cells: ['3', ''] },
    ]);
  });
  it('says which columns are missing', () => {
    expect(importTimetableCsv('section,day\nA,Mon\n', 'c', []).fatal).toMatch(/Missing: start, end, subject/);
    expect(importExamCsv('').fatal).toMatch(/empty/);
  });
});

describe('timetable', () => {
  it('imports the sample CSV into the sample timetable', () => {
    const out = importTimetableCsv(csv('timetable.csv'), 'demo-campus', allRooms);
    expect(out.errors).toEqual([]);
    expect(out.warnings.map((w) => w.message)).toEqual(expect.arrayContaining([expect.stringMatching(/"Main Lab 2" isn’t on the map/)]));
    expect(out.timetable).toEqual(TimetableSchema.parse(sampleTimetableJson));
    expect(out.timetable.sections.map((s) => s.id)).toEqual(['cse-3a', 'ece-5b']);
  });

  it('reports bad rows with their line numbers and keeps the good ones', () => {
    const out = importTimetableCsv(
      ['Section,Day,Start,End,Subject,Room', 'CSE 3A,Funday,9:00,10:00,Maths,201', 'CSE 3A,Tue,10,11,Maths,201', 'CSE 3A,Wed,11:00,10:00,Maths,201', 'CSE 3A,thursday,2 pm,2:55 PM,Physics,214'].join('\n'),
      'demo-campus',
      allRooms,
    );
    expect(out.errors).toEqual([
      { line: 2, message: 'unknown day "Funday" (use Mon…Sun)' },
      { line: 3, message: 'unclear start time "10" (use 09:30 or 9:30 AM); unclear end time "11" (use 10:25 or 10:25 AM)' },
      { line: 4, message: 'ends (10:00) before it starts (11:00)' },
    ]);
    expect(out.rows).toEqual([{ section: 'CSE 3A', day: 'thu', start: '14:00', end: '14:55', subject: 'Physics', room: '214', roomId: 'B1-F2-R214' }]);
  });

  it('times in many spellings', () => {
    expect(['9:05', '09.05', '9:05 am', '12 pm', '12:30 AM', '23:59', '24:00', '9'].map(normalTime)).toEqual(['09:05', '09:05', '09:05', '12:00', '00:30', '23:59', null, null]);
  });

  it("today's classes and the one to highlight", () => {
    const tt = TimetableSchema.parse(sampleTimetableJson);
    const tuesday = new Date(2026, 11, 8, 10, 30); // Tue 8 Dec 2026, 10:30
    const list = todaysClasses(tt, 'cse-3a', tuesday);
    expect(list.map((c) => c.start)).toEqual(['09:00', '10:00', '11:15', '13:00', '14:00']);
    expect(highlightedClass(list, tuesday)).toEqual({ index: 1, kind: 'now' });
    expect(highlightedClass(list, new Date(2026, 11, 8, 10, 58))).toEqual({ index: 2, kind: 'next' }); // in the break
    expect(highlightedClass(list, new Date(2026, 11, 8, 7, 0))).toEqual({ index: 0, kind: 'next' });
    expect(highlightedClass(list, new Date(2026, 11, 8, 18, 0))).toEqual({ index: -1, kind: null });
    expect(todaysClasses(tt, 'cse-3a', new Date(2026, 11, 13, 10, 0))).toEqual([]); // Sunday
    expect(todaysClasses(tt, 'nope', tuesday)).toEqual([]);
  });
});

describe('rooms CSV', () => {
  it('previews changes, flags unknown and ambiguous rooms, and applies to every floor', () => {
    const doc = sampleDoc();
    const out = importRoomsCsv(csv('rooms.csv'), doc);
    expect(out.errors.map((e) => e.line)).toEqual([4, 5]); // S102 isn't in this document; 999 doesn't exist
    expect(out.rows.map((r) => [r.roomId, r.after])).toEqual([
      ['B1-F2-R214', { name: 'Physics Lab', aliases: ['Phy lab', 'Physics practicals'], type: 'lab' }],
      ['B1-F1-R103', { name: 'Central Library', aliases: ['Library', 'Reading room'], type: 'library' }],
    ]);
    const next = applyRoomChanges(doc, out.rows);
    expect(next.floor.rooms.find((r) => r.id === 'B1-F2-R214')!.aliases).toEqual(['Phy lab', 'Physics practicals']);
    expect(next.project!.floors[0].floor.rooms.find((r) => r.id === 'B1-F1-R103')!.name).toBe('Central Library');
    expect(FloorSchema.safeParse(next.project!.floors[0].floor).success).toBe(true);
  });

  it('a label on two floors needs a floor column; "-" clears', () => {
    const doc = sampleDoc();
    const twice = { ...doc, floor: { ...doc.floor, rooms: doc.floor.rooms.map((r) => (r.id === 'B1-F2-R201' ? { ...r, label: '101' } : r)) } };
    expect(importRoomsCsv('room,name\n101,X\n', twice).errors[0].message).toMatch(/on 2 floors \(B1-F1, B1-F2\): add a floor column/);
    const cleared = importRoomsCsv('room,floor,aliases\n101,B1-F1,-\n', { ...twice, floor: { ...twice.floor } });
    expect(cleared.rows).toHaveLength(0); // 101 on Floor 1 had no aliases: nothing changes
    expect(importRoomsCsv('room,type\n214,Big Room\n', doc).errors[0].message).toMatch(/one word/);
  });
});

describe('exam seating CSV', () => {
  it('normalises USNs, rejects short PINs and duplicates, ignores names and DOBs', () => {
    const out = importExamCsv(csv('exam-seats.csv'));
    expect(out.rows.map((r) => r.usn)).toEqual(['1AB21CS001', '1AB21CS002', '1AB21EC010']);
    expect(out.errors).toEqual([{ line: 5, message: 'PIN must be 4–64 characters' }]);
    const dup = importExamCsv('USN,PIN,Hall,Seat,Name\n1ab 21,1234,H1,1,Asha\n1AB21,9999,H1,2,Ravi\n');
    expect(dup.errors).toEqual([{ line: 3, message: 'USN 1AB21 is already on line 2' }]);
    expect(dup.warnings[0].message).toMatch(/never uploaded/);
    expect(JSON.stringify(dup.rows)).not.toContain('Asha');
    expect(maskPin('482913')).toBe('48••••');
    expect(maskPin('1234')).toBe('12••');
    expect(batches([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe('publishing', () => {
  it('versioned files for floors, look and timetable, campus.json last, for the chosen campus', () => {
    const doc = { ...sampleDoc(), theme: undefined };
    const exported = exportMap(doc, 1);
    if (!exported.ok) throw new Error(exported.errors.join('\n'));
    const exportedWithTheme = { ...exported.files, campus: { ...exported.files.campus, theme: { colors: { route: '#ff0000' } } } };
    const tt = TimetableSchema.parse(sampleTimetableJson);
    const { manifest, files } = buildPublication({ exported: exportedWithTheme, version: 7, campusId: 'city-college', timetable: tt, features: { examLookup: true } });
    expect(files.map((f) => f.name)).toEqual(['B1-F1.v7.json', 'B1-F2.v7.json', 'theme.v7.json', 'timetable.v7.json', 'campus.json']);
    expect(files.filter((f) => !f.immutable).map((f) => f.name)).toEqual(['campus.json']);
    expect(manifest).toMatchObject({ campusId: 'city-college', mapVersion: 7, themeFile: 'theme.v7.json', timetableFile: 'timetable.v7.json', features: { examLookup: true, reports: false } });
    expect(manifest).not.toHaveProperty('theme');
    expect(files.every((f) => f.name === 'campus.json' || f.name.startsWith('theme') || f.name.startsWith('timetable') || (f.json as { campusId: string }).campusId === 'city-college')).toBe(true);
    expect((files[3].json as { campusId: string }).campusId).toBe('city-college');
    expect(manifestFiles(manifest).sort()).toEqual(files.filter((f) => f.immutable).map((f) => f.name).sort());
    expect(CampusManifestSchema.parse(files.at(-1)!.json)).toEqual(manifest);
    expect(() => buildPublication({ exported: exported.files, version: 0, campusId: 'x' })).toThrow();
    const plain = buildPublication({ exported: exported.files, version: 2, campusId: 'city-college' });
    expect(plain.manifest.themeFile).toBeUndefined();
    expect(plain.manifest.timetableFile).toBeUndefined();
  });

  it('public folder URL', () => {
    expect(publishedBaseUrl('https://abc.supabase.co/', 'city-college')).toBe('https://abc.supabase.co/storage/v1/object/public/published/city-college/');
  });
});
