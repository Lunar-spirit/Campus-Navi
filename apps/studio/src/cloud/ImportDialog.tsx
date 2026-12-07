// ImportDialog.tsx — choose a CSV, see what it will do (preview, row errors with line numbers), then
// apply it. Rooms change the drawn map (undo works); timetables are saved for the next publish; exam
// seating goes straight to the locked database table (it can't be read back, only counted).
import { useEffect, useMemo, useState } from 'react';
import { importExamCsv, importRoomsCsv, importTimetableCsv, applyRoomChanges, maskPin, projectFloors, type CsvImport, type RowError, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { btn, primary } from './ui';

export type ImportKind = 'rooms' | 'timetable' | 'exam';

const HELP: Record<ImportKind, { title: string; columns: string; example: string }> = {
  rooms: {
    title: 'Room names & aliases',
    columns: 'room (number or id), floor (optional, e.g. B1-F2), name, aliases (separated by ;), type. An empty cell keeps what’s there; “-” clears it.',
    example: 'room,floor,name,aliases,type\n214,,Physics Lab,Phy lab;Physics practicals,lab',
  },
  timetable: {
    title: 'Section timetables',
    columns: 'section, day (Mon…Sun), start, end (09:30 or 9:30 AM), subject, room (number, name or id), teacher (optional). One row per class.',
    example: 'section,day,start,end,subject,room,teacher\nCSE 3A,Mon,09:00,09:55,Data Structures,201,Prof. Rao',
  },
  exam: {
    title: 'Exam seating',
    columns: 'usn, pin (college-issued, 4+ characters), hall, seat, exam (optional). No names or dates of birth.',
    example: 'usn,pin,hall,seat,exam\n1AB21CS001,731904,Hall 2,B14,Maths III',
  },
};

interface Props {
  kind: ImportKind;
  doc: StudioDoc;
  campus: cloud.CloudCampus;
  onEdit: (d: StudioDoc) => void;
  onClose: () => void;
}

export default function ImportDialog({ kind, doc, campus, onEdit, onClose }: Props) {
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replace, setReplace] = useState(true);
  const [seatCount, setSeatCount] = useState<number | null>(null);
  const help = HELP[kind];

  useEffect(() => {
    if (kind === 'exam') void cloud.examSeatCount(campus.id).then(setSeatCount).catch(() => setSeatCount(null));
  }, [kind, campus.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rooms = useMemo(() => projectFloors(doc).flatMap((f) => f.floor.rooms), [doc]);
  const result = useMemo((): (CsvImport<unknown> & { headers: string[]; cells: (r: unknown) => string[] }) | null => {
    if (text === null) return null;
    if (kind === 'rooms') {
      const r = importRoomsCsv(text, doc);
      return { ...r, headers: ['Room', 'Floor', 'Name', 'Aliases', 'Kind'], cells: (x) => { const c = x as (typeof r.rows)[number]; return [c.label, c.floorId, show(c.before.name, c.after.name), show(c.before.aliases.join('; '), c.after.aliases.join('; ')), show(c.before.type, c.after.type)]; } };
    }
    if (kind === 'timetable') {
      const r = importTimetableCsv(text, campus.id, rooms);
      return { ...r, headers: ['Section', 'Day', 'Time', 'Subject', 'Room'], cells: (x) => { const c = x as (typeof r.rows)[number]; return [c.section, c.day, `${c.start}–${c.end}`, c.subject, c.room ? `${c.room}${c.roomId ? '' : ' (not on map)'}` : '']; } };
    }
    const r = importExamCsv(text);
    return { ...r, headers: ['USN', 'PIN', 'Hall', 'Seat', 'Exam'], cells: (x) => { const c = x as (typeof r.rows)[number]; return [c.usn, maskPin(c.pin), c.hall, c.seat, c.exam]; } };
  }, [text, kind, doc, campus.id, rooms]);

  const apply = async () => {
    if (!result || !text) return;
    setError(null);
    try {
      if (kind === 'rooms') {
        onEdit(applyRoomChanges(doc, importRoomsCsv(text, doc).rows));
        setDone(`Changed ${result.rows.length} room${result.rows.length === 1 ? '' : 's'}. Ctrl+Z undoes it. Save the draft and publish to send it to phones.`);
      } else if (kind === 'timetable') {
        const r = importTimetableCsv(text, campus.id, rooms);
        setBusy('Saving…');
        await cloud.saveTimetable(campus.id, r.timetable);
        setDone(`Saved ${r.timetable.sections.length} section${r.timetable.sections.length === 1 ? '' : 's'} (${r.rows.length} classes). Publish to send them to phones.`);
      } else {
        const rows = importExamCsv(text).rows;
        const n = await cloud.uploadExamSeats(campus.id, rows, replace, (d) => setBusy(`Uploaded ${d} of ${rows.length}…`));
        setSeatCount(await cloud.examSeatCount(campus.id));
        setDone(`Uploaded ${n} seats. Students can look theirs up once the owner turns exam lookup on and you publish.`);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="fixed inset-0 z-[2000] grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={`Import ${help.title}`}>
      <div className="grid max-h-[90vh] w-full max-w-3xl grid-rows-[auto_1fr_auto] gap-3 overflow-hidden rounded-lg bg-white p-4 text-sm shadow-xl">
        <header className="grid gap-1">
          <h2 className="text-base font-semibold">Import {help.title}</h2>
          <p className="text-slate-600">Columns: {help.columns}</p>
          <pre className="overflow-x-auto rounded bg-slate-100 p-2 text-xs">{help.example}</pre>
          {kind === 'exam' && (
            <p className="rounded bg-amber-50 p-2 text-amber-900">
              Only with the college’s written approval. Seats are stored with hashed PINs and nobody can read them back, not even you: students see only their own hall and seat. {seatCount !== null && `Stored now: ${seatCount} seats.`}
            </p>
          )}
          <label className="flex items-center gap-2">
            <span className={btn}>Choose CSV file…</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setFileName(f.name);
                setDone(null);
                setText(await f.text());
              }}
            />
            <span className="text-slate-600">{fileName}</span>
          </label>
        </header>

        <div className="min-h-0 overflow-y-auto">
          {result?.fatal && <p className="rounded bg-red-50 p-2 text-red-800">{result.fatal}</p>}
          {result && !result.fatal && (
            <div className="grid gap-2">
              <p>
                <b>{result.rows.length}</b> row{result.rows.length === 1 ? '' : 's'} ready{kind === 'rooms' ? ' (rooms that change)' : ''}
                {result.errors.length > 0 && <>, <b className="text-red-700">{result.errors.length} with errors</b> (left out)</>}
                {result.warnings.length > 0 && <>, {result.warnings.length} warning{result.warnings.length === 1 ? '' : 's'}</>}.
              </p>
              <Problems title="Errors" list={result.errors} tone="text-red-800 bg-red-50" />
              <Problems title="Warnings" list={result.warnings} tone="text-amber-900 bg-amber-50" />
              {result.rows.length > 0 && (
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr>{result.headers.map((h) => <th key={h} className="border-b border-slate-300 px-1 py-1">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {result.rows.slice(0, 50).map((r, i) => (
                      <tr key={i} className="odd:bg-slate-50">
                        {result.cells(r).map((c, j) => <td key={j} className="px-1 py-0.5">{c}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {result.rows.length > 50 && <p className="text-xs text-slate-600">…and {result.rows.length - 50} more.</p>}
            </div>
          )}
        </div>

        <footer className="flex flex-wrap items-center gap-2">
          {kind === 'exam' && !!seatCount && (
            <button
              className={btn}
              onClick={async () => {
                if (!confirm(`Delete all ${seatCount} stored exam seats? Students can’t look them up afterwards.`)) return;
                try {
                  await cloud.clearExamSeats(campus.id);
                  setSeatCount(await cloud.examSeatCount(campus.id));
                  setDone('All stored exam seats were deleted.');
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Clear stored seats
            </button>
          )}
          {kind === 'exam' && (
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace all stored seats
            </label>
          )}
          <span className="flex-1" />
          {done && <span className="text-emerald-800" role="status">{done}</span>}
          {error && <span className="text-red-700" role="alert">{error}</span>}
          {busy && <span className="text-slate-600">{busy}</span>}
          <button className={btn} onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </button>
          <button className={primary} disabled={!result || !!result.fatal || !result.rows.length || !!busy || !!done} onClick={() => void apply()}>
            {kind === 'rooms' ? 'Apply to the map' : kind === 'timetable' ? 'Save timetables' : 'Upload seats'}
          </button>
        </footer>
      </div>
    </div>
  );
}

const show = (before: string | undefined, after: string | undefined) => (before === after ? (after ?? '') : `${before || '—'} → ${after || '—'}`);

function Problems({ title, list, tone }: { title: string; list: RowError[]; tone: string }) {
  if (!list.length) return null;
  return (
    <details open={list.length <= 8} className={`rounded p-2 ${tone}`}>
      <summary className="cursor-pointer font-semibold">
        {title} ({list.length})
      </summary>
      <ul className="mt-1 grid gap-0.5">
        {list.slice(0, 100).map((e, i) => (
          <li key={i}>
            Line {e.line}: {e.message}
          </li>
        ))}
      </ul>
    </details>
  );
}
