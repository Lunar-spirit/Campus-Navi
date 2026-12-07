// timetable.ts — section timetables: the published file, today's classes for a section, which class
// is on now or next, and the CSV import (one row per class).
import { z } from 'zod';
import { IdSchema, type Room } from '../schema';
import { csvRecords, type CsvImport, type RowError } from './csv';

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const DaySchema = z.enum(DAYS);
export type Day = z.infer<typeof DaySchema>;
const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour time like 09:30');

export const ClassSchema = z.object({
  day: DaySchema,
  start: TimeSchema, // "09:00"
  end: TimeSchema, // "09:55"
  subject: z.string().min(1),
  roomId: IdSchema.optional(), // stable room id when the room is on the map (Navigate)
  room: z.string().optional(), // the room as written in the timetable ("214", "Seminar Hall")
  teacher: z.string().optional(),
});
export type Class = z.infer<typeof ClassSchema>;

export const SectionSchema = z.object({
  id: z.string().min(1), // "cse-3a"
  name: z.string().min(1), // "CSE 3A"
  classes: z.array(ClassSchema),
});
export type Section = z.infer<typeof SectionSchema>;

export const TimetableSchema = z.object({
  schemaVersion: z.literal(1),
  campusId: IdSchema,
  sections: z.array(SectionSchema),
});
export type Timetable = z.infer<typeof TimetableSchema>;

export const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Day of the week on the phone's clock. */
export const dayOf = (d: Date): Day => DAYS[(d.getDay() + 6) % 7];
export const sectionId = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A section's classes on that date, in time order. */
export function todaysClasses(tt: Timetable, section: string, date: Date): Class[] {
  const day = dayOf(date);
  const s = tt.sections.find((x) => x.id === section);
  return (s?.classes ?? []).filter((c) => c.day === day).sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
}

/** The class to highlight: the one on now, else the next one today (index into `classes`, or -1). */
export function highlightedClass(classes: Class[], now: Date): { index: number; kind: 'now' | 'next' | null } {
  const m = now.getHours() * 60 + now.getMinutes();
  const on = classes.findIndex((c) => minutesOf(c.start) <= m && m < minutesOf(c.end));
  if (on >= 0) return { index: on, kind: 'now' };
  const next = classes.findIndex((c) => minutesOf(c.start) > m);
  return next >= 0 ? { index: next, kind: 'next' } : { index: -1, kind: null };
}

// ─────────────────────────────────────────────────────────────
// CSV import
// ─────────────────────────────────────────────────────────────

const DAY_NAMES: Record<string, Day> = {};
['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].forEach((n, i) => {
  DAY_NAMES[n] = DAYS[i];
  DAY_NAMES[n.slice(0, 3)] = DAYS[i];
  DAY_NAMES[String(i + 1)] = DAYS[i];
});
DAY_NAMES.tues = 'tue';
DAY_NAMES.thur = 'thu';
DAY_NAMES.thurs = 'thu';

/** "9:00", "09.00", "9:00 AM", "2 pm", "14:00" → "14:00" (or null). */
export function normalTime(raw: string): string | null {
  const m = raw.trim().toLowerCase().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? '0');
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === 'pm' ? 12 : 0);
  } else if (!m[2]) return null; // a bare "9" is too unclear
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Finds a room by what a spreadsheet calls it: its id, its label ("214"), its name or an alias. */
export function roomMatcher(rooms: Room[]): (text: string) => Room[] {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  return (text: string) => {
    const t = norm(text);
    if (!t) return [];
    const byId = rooms.filter((r) => norm(r.id) === t);
    if (byId.length) return byId;
    const byLabel = rooms.filter((r) => norm(r.label) === t);
    if (byLabel.length) return byLabel;
    return rooms.filter((r) => (r.name && norm(r.name) === t) || r.aliases.some((a) => norm(a) === t));
  };
}

/**
 * Timetable CSV: section, day, start, end, subject, room, teacher (optional). Rows with an unknown
 * day or time are left out (errors); a room not on the map is kept without Navigate (warning).
 */
export function importTimetableCsv(text: string, campusId: string, rooms: Room[]): CsvImport<Class & { section: string }> & { timetable: Timetable } {
  const { records, fatal } = csvRecords(text, {
    section: { names: ['section', 'class', 'batch', 'group'], required: true },
    day: { names: ['day', 'weekday'], required: true },
    start: { names: ['start', 'from', 'start_time', 'begins'], required: true },
    end: { names: ['end', 'to', 'end_time', 'ends'], required: true },
    subject: { names: ['subject', 'course', 'title'], required: true },
    room: { names: ['room', 'room_no', 'room_number', 'venue', 'location'] },
    teacher: { names: ['teacher', 'faculty', 'staff', 'lecturer'] },
  });
  const empty: Timetable = { schemaVersion: 1, campusId, sections: [] };
  if (fatal) return { rows: [], errors: [], warnings: [], fatal, timetable: empty };
  const find = roomMatcher(rooms);
  const errors: RowError[] = [];
  const warnings: RowError[] = [];
  const rows: Array<Class & { section: string }> = [];
  for (const r of records) {
    const problems: string[] = [];
    const section = r.get('section');
    if (!section || !sectionId(section)) problems.push('no section');
    const day = DAY_NAMES[r.get('day').trim().toLowerCase().replace(/\.$/, '')];
    if (!day) problems.push(`unknown day "${r.get('day')}" (use Mon…Sun)`);
    const start = normalTime(r.get('start'));
    const end = normalTime(r.get('end'));
    if (!start) problems.push(`unclear start time "${r.get('start')}" (use 09:30 or 9:30 AM)`);
    if (!end) problems.push(`unclear end time "${r.get('end')}" (use 10:25 or 10:25 AM)`);
    if (start && end && minutesOf(end) <= minutesOf(start)) problems.push(`ends (${end}) before it starts (${start})`);
    const subject = r.get('subject');
    if (!subject) problems.push('no subject');
    if (problems.length) {
      errors.push({ line: r.line, message: problems.join('; ') });
      continue;
    }
    const roomText = r.get('room');
    const matches = roomText ? find(roomText) : [];
    if (roomText && matches.length === 0) warnings.push({ line: r.line, message: `room "${roomText}" isn’t on the map: shown without Navigate` });
    if (matches.length > 1) warnings.push({ line: r.line, message: `"${roomText}" matches ${matches.length} rooms; using ${matches[0].id}. Use the room id to be exact.` });
    const teacher = r.get('teacher');
    rows.push({
      section: section.trim(),
      day: day!,
      start: start!,
      end: end!,
      subject,
      ...(matches[0] ? { roomId: matches[0].id } : {}),
      ...(roomText ? { room: roomText } : {}),
      ...(teacher ? { teacher } : {}),
    });
  }
  const sections = new Map<string, Section>();
  for (const { section, ...c } of rows) {
    const id = sectionId(section);
    if (!sections.has(id)) sections.set(id, { id, name: section, classes: [] });
    sections.get(id)!.classes.push(c);
  }
  const list = [...sections.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const s of list) s.classes.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || minutesOf(a.start) - minutesOf(b.start));
  return { rows, errors, warnings, timetable: TimetableSchema.parse({ schemaVersion: 1, campusId, sections: list }) };
}
