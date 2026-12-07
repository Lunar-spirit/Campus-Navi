// imports.ts — CSV imports for the Studio: room names / aliases / kinds (applied to the drawn rooms
// on every floor), and exam seating (checked here, sent to the locked database table by a function).
import type { Room } from '../schema';
import type { StudioDoc } from '../editor/doc';
import { projectFloors } from '../editor/project';
import { RoomTypeIdSchema } from '../schema';
import { defaultTheme } from '../theme';
import { csvRecords, type CsvImport, type RowError } from './csv';
import { roomMatcher } from './timetable';

// ─────────────────────────────────────────────────────────────
// Rooms and aliases
// ─────────────────────────────────────────────────────────────

export interface RoomChange {
  line: number;
  floorId: string;
  roomId: string;
  label: string;
  before: { name?: string; aliases: string[]; type: string };
  after: { name?: string; aliases: string[]; type: string };
}

const splitAliases = (s: string) => [...new Set(s.split(/[;|]/).map((a) => a.trim()).filter(Boolean))];

/**
 * Rooms CSV: room (its id or label), floor (optional, a floor id, for labels used on several floors),
 * name, aliases (separated by ; or |), type. An empty cell leaves that detail as it is; "-" clears
 * a name or the aliases. Only rooms already drawn can be changed (shapes come from the map).
 */
export function importRoomsCsv(text: string, doc: StudioDoc): CsvImport<RoomChange> {
  const { records, fatal } = csvRecords(text, {
    room: { names: ['room', 'room_id', 'label', 'number', 'room_no'], required: true },
    floor: { names: ['floor', 'floor_id'] },
    name: { names: ['name', 'room_name'] },
    aliases: { names: ['aliases', 'alias', 'also_called', 'other_names'] },
    type: { names: ['type', 'kind'] },
  });
  if (fatal) return { rows: [], errors: [], warnings: [], fatal };
  const floors = projectFloors(doc);
  const all: Array<Room & { floorId: string }> = floors.flatMap((f) => f.floor.rooms.map((r) => ({ ...r, floorId: f.floor.id })));
  const find = roomMatcher(all);
  const knownTypes = new Set(Object.keys((doc.theme ?? defaultTheme).rooms.types));
  const rows: RoomChange[] = [];
  const errors: RowError[] = [];
  const warnings: RowError[] = [];
  const seen = new Map<string, number>();
  for (const r of records) {
    const floor = r.get('floor');
    let matches = find(r.get('room')) as Array<Room & { floorId: string }>;
    if (floor) matches = matches.filter((m) => m.floorId.toLowerCase() === floor.toLowerCase());
    if (!matches.length) {
      errors.push({ line: r.line, message: `no room "${r.get('room')}"${floor ? ` on floor ${floor}` : ''} on the map (draw it first)` });
      continue;
    }
    if (matches.length > 1) {
      errors.push({ line: r.line, message: `"${r.get('room')}" is on ${matches.length} floors (${matches.map((m) => m.floorId).join(', ')}): add a floor column` });
      continue;
    }
    const room = matches[0];
    if (seen.has(room.id)) warnings.push({ line: r.line, message: `room ${room.label} was already on line ${seen.get(room.id)}; this line wins` });
    seen.set(room.id, r.line);
    const name = r.get('name');
    const aliases = r.get('aliases');
    const type = r.get('type').toLowerCase();
    if (type && !RoomTypeIdSchema.safeParse(type).success) {
      errors.push({ line: r.line, message: `kind "${r.get('type')}" must be one word like "lab" or "prayer-room"` });
      continue;
    }
    if (type && !knownTypes.has(type)) warnings.push({ line: r.line, message: `kind "${type}" isn’t defined in the Design tab yet; it will look like "other"` });
    const before = { ...(room.name ? { name: room.name } : {}), aliases: room.aliases, type: room.type };
    const after = {
      ...(name === '-' ? {} : name ? { name } : room.name ? { name: room.name } : {}),
      aliases: aliases === '-' ? [] : aliases ? splitAliases(aliases) : room.aliases,
      type: type || room.type,
    };
    if (JSON.stringify(before) === JSON.stringify(after)) continue; // nothing changes
    rows.push({ line: r.line, floorId: room.floorId, roomId: room.id, label: room.label, before, after });
  }
  // Later lines win: keep only the last change per room.
  const last = new Map(rows.map((c) => [c.roomId, c]));
  return { rows: [...last.values()], errors, warnings };
}

/** Applies room changes to every floor of the document (one undo step). */
export function applyRoomChanges(doc: StudioDoc, changes: RoomChange[]): StudioDoc {
  const byId = new Map(changes.map((c) => [c.roomId, c.after]));
  const fix = (rooms: Room[]) =>
    rooms.map((r) => {
      const a = byId.get(r.id);
      if (!a) return r;
      const { name: _old, ...rest } = r;
      return { ...rest, ...(a.name ? { name: a.name } : {}), aliases: a.aliases, type: a.type };
    });
  return {
    ...doc,
    floor: { ...doc.floor, rooms: fix(doc.floor.rooms) },
    ...(doc.project ? { project: { ...doc.project, floors: doc.project.floors.map((f) => ({ ...f, floor: { ...f.floor, rooms: fix(f.floor.rooms) } })) } } : {}),
  };
}

// ─────────────────────────────────────────────────────────────
// Exam seating
// ─────────────────────────────────────────────────────────────

export interface ExamSeat {
  usn: string;
  pin: string;
  hall: string;
  seat: string;
  exam: string;
}

export const USN_PATTERN = /^[A-Z0-9/-]{3,20}$/; // same check as the database
export const normalUsn = (s: string) => s.toUpperCase().replace(/\s+/g, '');
/** "48••••" — never show whole PINs in the preview. */
export const maskPin = (pin: string) => pin.slice(0, Math.min(2, pin.length - 2)) + '•'.repeat(Math.max(2, pin.length - 2));

/**
 * Exam seating CSV: usn, pin (a college-issued PIN, 4+ characters), hall, seat, exam (optional).
 * No names or dates of birth: they aren't needed and must not be uploaded.
 */
export function importExamCsv(text: string): CsvImport<ExamSeat> {
  const { records, fatal } = csvRecords(text, {
    usn: { names: ['usn', 'roll_no', 'roll_number', 'register_no', 'reg_no', 'student_id'], required: true },
    pin: { names: ['pin', 'code', 'secret'], required: true },
    hall: { names: ['hall', 'room', 'exam_hall', 'venue'], required: true },
    seat: { names: ['seat', 'seat_no', 'bench'], required: true },
    exam: { names: ['exam', 'subject', 'paper', 'session'] },
    dob: { names: ['dob', 'date_of_birth', 'birth_date', 'name', 'student_name'] },
  });
  if (fatal) return { rows: [], errors: [], warnings: [], fatal };
  const rows: ExamSeat[] = [];
  const errors: RowError[] = [];
  const warnings: RowError[] = [];
  const lineOf = new Map<string, number>();
  if (records.some((r) => r.get('dob'))) warnings.push({ line: 1, message: 'Names and dates of birth are never uploaded: those columns are ignored.' });
  for (const r of records) {
    const usn = normalUsn(r.get('usn'));
    const pin = r.get('pin');
    const hall = r.get('hall');
    const seat = r.get('seat');
    const exam = r.get('exam');
    const problems: string[] = [];
    if (!USN_PATTERN.test(usn)) problems.push(`USN "${r.get('usn')}" should be 3–20 letters and digits`);
    if (pin.length < 4 || pin.length > 64) problems.push('PIN must be 4–64 characters');
    if (!hall || hall.length > 40) problems.push('hall is missing or longer than 40 characters');
    if (!seat || seat.length > 20) problems.push('seat is missing or longer than 20 characters');
    if (exam.length > 80) problems.push('exam name longer than 80 characters');
    if (!problems.length && lineOf.has(usn)) problems.push(`USN ${usn} is already on line ${lineOf.get(usn)}`);
    if (problems.length) {
      errors.push({ line: r.line, message: problems.join('; ') });
      continue;
    }
    lineOf.set(usn, r.line);
    rows.push({ usn, pin, hall, seat, exam });
  }
  const short = rows.filter((r) => r.pin.length < 6).length;
  if (short) warnings.push({ line: 1, message: `${short} PIN${short === 1 ? ' is' : 's are'} shorter than 6 characters: easier to guess. Prefer 6+ digit PINs.` });
  return { rows, errors, warnings };
}

/** Splits rows into batches for the upload function (it takes at most 500 at a time). */
export function batches<T>(rows: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}
