// VisitorsPanel.tsx — the Visitors tab: what phones show besides the map itself. Closures with an end
// time (path lines picked on the map, an area, or stairs / lifts), exits and safety equipment (shown only,
// signed off by a safety officer), tours, events, exam days and the voice language. Every change goes
// through the core extras edits, so undo, autosave, export and team merge cover it.
import { useMemo, useState } from 'react';
import {
  addClosure,
  addEvent,
  addTour,
  addTourStop,
  closedEdgesHere,
  deleteExit,
  EXIT_NAMES,
  extrasOf,
  isoToLocalInput,
  localInputToIso,
  moveTourStop,
  projectFloorName,
  projectFloors,
  projectOf,
  removeClosure,
  removeEvent,
  removeTour,
  removeTourStop,
  setExam,
  setExtras,
  toggleClosureConnection,
  updateClosure,
  updateEvent,
  updateExit,
  updateTour,
  updateTourStop,
  OUTDOOR_ID,
  type ExitKind,
  type StudioDoc,
} from '@campus-nav/core';

const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40';
const small = 'rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-40';
const field = 'mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm';
const card = 'grid grid-cols-[minmax(0,1fr)] gap-2 rounded border border-slate-200 p-2';

/** The voices phones can speak besides English (sentences written for these languages). */
const LANGUAGES: Array<[string, string]> = [
  ['', 'English only'],
  ['hi-IN', 'Hindi'],
  ['kn-IN', 'Kannada'],
];

export type ClosureMode = 'lines' | 'area';

interface Props {
  doc: StudioDoc;
  onEdit: (d: StudioDoc) => void;
  activeClosure: string | null; // the closure the Closure tool adds path lines / an area to
  onPickClosure: (id: string, mode: ClosureMode) => void; // choose the Closure tool for this closure
  onExitTool: () => void;
}

/** Today's date as the date box shows it (the computer's own time). */
function today(): string {
  return isoToLocalInput(new Date().toISOString()).slice(0, 10);
}

export default function VisitorsPanel({ doc, onEdit, activeClosure, onPickClosure, onExitTool }: Props) {
  const x = extrasOf(doc);
  const floors = projectFloors(doc);
  const rooms = useMemo(
    () =>
      floors
        .filter((f) => f.floor.id !== OUTDOOR_ID)
        .flatMap((f) => f.floor.rooms.filter((r) => !r.hidden).map((r) => ({ id: r.id, text: `${r.name ? `${r.label} · ${r.name}` : r.label} (${projectFloorName(doc, f.floor.id)})` }))),
    [doc], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const roomText = (id: string) => rooms.find((r) => r.id === id)?.text ?? `${id} (gone)`;
  const roomSelect = (value: string, onChange: (id: string) => void, label: string, placeholder?: string) => (
    <select className={field} aria-label={label} value={value} onChange={(e) => e.target.value && onChange(e.target.value)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {!rooms.some((r) => r.id === value) && value && <option value={value}>{roomText(value)}</option>}
      {rooms.map((r) => (
        <option key={r.id} value={r.id}>
          {r.text}
        </option>
      ))}
    </select>
  );
  const connections = projectOf(doc).connections;

  // New things start with sensible times: a closure until tomorrow at this hour, an event today.
  const newClosure = () => {
    const until = new Date(Date.now() + 24 * 3600 * 1000);
    until.setMinutes(0, 0, 0);
    const r = addClosure(doc, { reason: 'Closed', until: until.toISOString() });
    onEdit(r.doc);
    onPickClosure(r.closureId, 'lines');
  };
  const [tourName, setTourName] = useState('');
  const [eventName, setEventName] = useState('');
  const [examDay, setExamDay] = useState('');
  const [signBy, setSignBy] = useState('');
  const exitsHere = doc.floor.exits;
  const allExits = floors.reduce((n, f) => n + f.floor.exits.length, 0);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 text-sm">
      <p className="text-xs text-slate-500">What phones show besides the map: closures, exits, tours, events and exam days. It goes out with the next publish (or “Send to the phone app”).</p>

      {/* ── Closures ── */}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Closures">
        <h2 className="font-semibold">Closures</h2>
        <p className="text-xs text-slate-500">A corridor, area or staircase closed until a set time. Phones route round it while it lasts and forget it afterwards, with no new publish needed.</p>
        {x.closures.map((c) => {
          const here = c.floorId === doc.floor.id;
          const lines = here ? closedEdgesHere(doc, c).length : c.edgeIds.length;
          const links = connections.filter((k) => k.from.floorId === c.floorId || k.to.floorId === c.floorId);
          return (
            <div key={c.id} className={`${card} ${activeClosure === c.id ? 'border-red-500' : ''}`} data-closure={c.id}>
              <label className="text-xs text-slate-600">
                Reason (phones show it)
                <input className={field} value={c.reason} onChange={(e) => onEdit(updateClosure(doc, c.id, { reason: e.target.value || 'Closed' }))} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-slate-600">
                  From (optional)
                  <input type="datetime-local" className={field} value={isoToLocalInput(c.from)} onChange={(e) => onEdit(updateClosure(doc, c.id, { from: e.target.value ? localInputToIso(e.target.value) : undefined }))} />
                </label>
                <label className="text-xs text-slate-600">
                  Until
                  <input type="datetime-local" className={field} value={isoToLocalInput(c.until)} required onChange={(e) => e.target.value && onEdit(updateClosure(doc, c.id, { until: localInputToIso(e.target.value) }))} />
                </label>
              </div>
              <p className="text-xs text-slate-600">
                {projectFloorName(doc, c.floorId)}: {lines} path line{lines === 1 ? '' : 's'}
                {c.area ? ', an area' : ''}
                {c.connectionIds.length ? `, ${c.connectionIds.length} stairs / lift` : ''}
              </p>
              <div className="flex flex-wrap gap-1">
                {here ? (
                  <>
                    <button className={small} onClick={() => onPickClosure(c.id, 'lines')}>
                      Pick path lines on the map
                    </button>
                    <button className={small} onClick={() => onPickClosure(c.id, 'area')}>
                      {c.area ? 'Draw the area again' : 'Draw an area'}
                    </button>
                    {c.area && (
                      <button className={small} onClick={() => onEdit(updateClosure(doc, c.id, { area: undefined }))}>
                        Remove the area
                      </button>
                    )}
                  </>
                ) : (
                  <span className="text-xs text-slate-500">Open {projectFloorName(doc, c.floorId)} to change its lines.</span>
                )}
                <button className={`${small} text-red-700`} onClick={() => onEdit(removeClosure(doc, c.id))}>
                  Delete
                </button>
              </div>
              {links.length > 0 && (
                <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-1">
                  <legend className="text-xs text-slate-600">Stairs and lifts closed too</legend>
                  {links.map((k) => (
                    <label key={k.id} className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={c.connectionIds.includes(k.id)} onChange={() => onEdit(toggleClosureConnection(doc, c.id, k.id))} />
                      {k.name ?? (k.kind === 'elevator' ? 'Lift' : k.kind === 'stairs' ? 'Stairs' : 'Entrance')}: {projectFloorName(doc, k.from.floorId)} ↔ {projectFloorName(doc, k.to.floorId)}
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
          );
        })}
        <button className={btn} onClick={newClosure} disabled={doc.floor.id === OUTDOOR_ID && !doc.floor.edges.length}>
          + Close something on this floor
        </button>
      </section>

      {/* ── Exits ── */}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Exits and safety equipment">
        <h2 className="font-semibold">Exits and safety equipment</h2>
        <p className="text-xs text-slate-500">
          Shown on phones for information only, under a clear notice, and never routed to. Copy them from the evacuation plan, then ask the safety officer to check and sign them off: phones show none before that.
        </p>
        {exitsHere.map((e) => (
          <div key={e.id} className="flex items-end gap-1" data-exit={e.id}>
            <label className="text-xs text-slate-600">
              Kind
              <select className={field} value={e.kind} onChange={(ev) => onEdit(updateExit(doc, e.id, { kind: ev.target.value as ExitKind }))}>
                {(Object.keys(EXIT_NAMES) as ExitKind[]).map((k) => (
                  <option key={k} value={k}>
                    {EXIT_NAMES[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex-1 text-xs text-slate-600">
              Where (optional)
              <input className={field} value={e.label ?? ''} placeholder="e.g. East stairs" onChange={(ev) => onEdit(updateExit(doc, e.id, { label: ev.target.value }))} />
            </label>
            <button className={`${small} mb-1 text-red-700`} aria-label={`Delete ${EXIT_NAMES[e.kind]}`} onClick={() => onEdit(deleteExit(doc, e.id))}>
              ✕
            </button>
          </div>
        ))}
        <button className={btn} onClick={onExitTool} disabled={doc.floor.id === OUTDOOR_ID}>
          Place exits on this floor
        </button>
        <div className="rounded bg-slate-50 p-2 text-xs" aria-label="Safety sign-off">
          {x.exitsSignOff ? (
            <p>
              Checked by <strong>{x.exitsSignOff.by}</strong> on {x.exitsSignOff.on}.{' '}
              <button className="text-indigo-700 underline" onClick={() => onEdit(setExtras(doc, { exitsSignOff: undefined }))}>
                Withdraw
              </button>
            </p>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
              <p>{allExits ? `${allExits} drawn on all floors. Not signed off: phones show none yet.` : 'Nothing drawn yet.'}</p>
              <label className="text-slate-600">
                Safety officer’s name
                <input className={field} value={signBy} onChange={(e) => setSignBy(e.target.value)} />
              </label>
              <button className={small} disabled={!signBy.trim() || !allExits} onClick={() => onEdit(setExtras(doc, { exitsSignOff: { by: signBy.trim(), on: today() } }))}>
                They checked every floor: sign off today
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ── Tours ── */}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Tours">
        <h2 className="font-semibold">Tours</h2>
        <p className="text-xs text-slate-500">A walk past several places in order, with a short note at each stop. Tours offered by an event show only during it.</p>
        {x.tours.map((t) => (
          <div key={t.id} className={card} data-tour={t.id}>
            <label className="text-xs text-slate-600">
              Name
              <input className={field} value={t.name} onChange={(e) => onEdit(updateTour(doc, t.id, { name: e.target.value || 'Tour' }))} />
            </label>
            <label className="text-xs text-slate-600">
              Description (optional)
              <input className={field} value={t.description ?? ''} onChange={(e) => onEdit(updateTour(doc, t.id, { description: e.target.value || undefined }))} />
            </label>
            <ol className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label={`Stops of ${t.name}`}>
              {t.stops.map((s, i) => (
                <li key={i} className="grid grid-cols-[minmax(0,1fr)] gap-1 border-l-2 border-cyan-700 pl-2">
                  <div className="flex items-center gap-1">
                    <span className="w-5 text-xs font-semibold">{i + 1}.</span>
                    <div className="flex-1">{roomSelect(s.roomId, (id) => onEdit(updateTourStop(doc, t.id, i, { roomId: id })), `Stop ${i + 1} of ${t.name}`)}</div>
                    <button className={small} aria-label={`Move stop ${i + 1} of ${t.name} earlier`} disabled={i === 0} onClick={() => onEdit(moveTourStop(doc, t.id, i, -1))}>
                      ↑
                    </button>
                    <button className={small} aria-label={`Move stop ${i + 1} of ${t.name} later`} disabled={i === t.stops.length - 1} onClick={() => onEdit(moveTourStop(doc, t.id, i, 1))}>
                      ↓
                    </button>
                    <button className={`${small} text-red-700`} aria-label={`Remove stop ${i + 1} of ${t.name}`} onClick={() => onEdit(removeTourStop(doc, t.id, i))}>
                      ✕
                    </button>
                  </div>
                  <input className={`${field} mt-0`} aria-label={`Note at stop ${i + 1} of ${t.name}`} placeholder="Note shown on arrival (optional)" value={s.note ?? ''} onChange={(e) => onEdit(updateTourStop(doc, t.id, i, { note: e.target.value }))} />
                </li>
              ))}
            </ol>
            {roomSelect('', (id) => onEdit(addTourStop(doc, t.id, id)), `Add a stop to ${t.name}`, '+ Add a stop…')}
            {t.stops.length < 2 && <p className="text-xs text-amber-700">A tour needs at least 2 stops before phones show it.</p>}
            <button className={`${small} justify-self-start text-red-700`} onClick={() => onEdit(removeTour(doc, t.id))}>
              Delete tour
            </button>
          </div>
        ))}
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!tourName.trim()) return;
            onEdit(addTour(doc, tourName.trim()).doc);
            setTourName('');
          }}
        >
          <input className={`${field} mt-0 flex-1`} aria-label="New tour name" placeholder="New tour, e.g. Open day tour" value={tourName} onChange={(e) => setTourName(e.target.value)} />
          <button className={btn} disabled={!tourName.trim()}>
            Add
          </button>
        </form>
      </section>

      {/* ── Events ── */}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Events">
        <h2 className="font-semibold">Events</h2>
        <p className="text-xs text-slate-500">A fest, open day or conference: on its days phones show a banner, its places on the map and its tours.</p>
        {x.events.map((ev) => (
          <div key={ev.id} className={card} data-event={ev.id}>
            <label className="text-xs text-slate-600">
              Name
              <input className={field} value={ev.name} onChange={(e) => onEdit(updateEvent(doc, ev.id, { name: e.target.value || 'Event' }))} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-600">
                First day
                <input type="date" className={field} value={ev.from} onChange={(e) => e.target.value && onEdit(updateEvent(doc, ev.id, { from: e.target.value }))} />
              </label>
              <label className="text-xs text-slate-600">
                Last day
                <input type="date" className={field} value={ev.until} onChange={(e) => e.target.value && onEdit(updateEvent(doc, ev.id, { until: e.target.value }))} />
              </label>
            </div>
            <label className="text-xs text-slate-600">
              Description (optional)
              <input className={field} value={ev.description ?? ''} onChange={(e) => onEdit(updateEvent(doc, ev.id, { description: e.target.value || undefined }))} />
            </label>
            <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-1">
              <legend className="text-xs text-slate-600">Places</legend>
              {ev.places.map((p, i) => (
                <div key={i} className="flex items-center gap-1">
                  <span className="min-w-0 flex-1 truncate text-xs">{roomText(p.roomId)}</span>
                  <input
                    className="w-32 rounded border border-slate-300 px-2 py-1 text-xs"
                    aria-label={`What happens in ${roomText(p.roomId)}`}
                    placeholder="e.g. Food stalls"
                    value={p.label ?? ''}
                    onChange={(e) => onEdit(updateEvent(doc, ev.id, { places: ev.places.map((q, j) => (j === i ? { roomId: q.roomId, ...(e.target.value ? { label: e.target.value } : {}) } : q)) }))}
                  />
                  <button className={`${small} text-red-700`} aria-label={`Remove ${roomText(p.roomId)}`} onClick={() => onEdit(updateEvent(doc, ev.id, { places: ev.places.filter((_, j) => j !== i) }))}>
                    ✕
                  </button>
                </div>
              ))}
              {roomSelect('', (id) => onEdit(updateEvent(doc, ev.id, { places: [...ev.places, { roomId: id }] })), `Add a place to ${ev.name}`, '+ Add a place…')}
            </fieldset>
            {x.tours.length > 0 && (
              <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-1">
                <legend className="text-xs text-slate-600">Tours offered only during it</legend>
                {x.tours.map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={ev.tourIds.includes(t.id)}
                      onChange={() => onEdit(updateEvent(doc, ev.id, { tourIds: ev.tourIds.includes(t.id) ? ev.tourIds.filter((id) => id !== t.id) : [...ev.tourIds, t.id] }))}
                    />
                    {t.name}
                  </label>
                ))}
              </fieldset>
            )}
            <button className={`${small} justify-self-start text-red-700`} onClick={() => onEdit(removeEvent(doc, ev.id))}>
              Delete event
            </button>
          </div>
        ))}
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!eventName.trim()) return;
            onEdit(addEvent(doc, { name: eventName.trim(), from: today(), until: today() }).doc);
            setEventName('');
          }}
        >
          <input className={`${field} mt-0 flex-1`} aria-label="New event name" placeholder="New event, e.g. Tech Fest" value={eventName} onChange={(e) => setEventName(e.target.value)} />
          <button className={btn} disabled={!eventName.trim()}>
            Add
          </button>
        </form>
      </section>

      {/* ── Exam days ── */}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Exam days">
        <h2 className="font-semibold">Exam days</h2>
        <p className="text-xs text-slate-500">On these days phones open with the exam halls first (and “Find my seat” when exam seating is turned on).</p>
        <ul className="flex flex-wrap gap-1" aria-label="Exam days">
          {(x.exam?.days ?? []).map((d) => (
            <li key={d} className="flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs">
              {d}
              <button aria-label={`Remove ${d}`} className="text-red-700" onClick={() => onEdit(setExam(doc, { days: (x.exam?.days ?? []).filter((y) => y !== d) }))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!examDay) return;
            onEdit(setExam(doc, { days: [...(x.exam?.days ?? []), examDay] }));
            setExamDay('');
          }}
        >
          <input type="date" className={`${field} mt-0 flex-1`} aria-label="Add an exam day" value={examDay} onChange={(e) => setExamDay(e.target.value)} />
          <button className={btn} disabled={!examDay}>
            Add day
          </button>
        </form>
        <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-1">
          <legend className="text-xs text-slate-600">Exam halls</legend>
          {(x.exam?.hallIds ?? []).map((id) => (
            <div key={id} className="flex items-center gap-1 text-xs">
              <span className="flex-1">{roomText(id)}</span>
              <button className={`${small} text-red-700`} aria-label={`Remove ${roomText(id)}`} onClick={() => onEdit(setExam(doc, { hallIds: (x.exam?.hallIds ?? []).filter((h) => h !== id) }))}>
                ✕
              </button>
            </div>
          ))}
          {roomSelect('', (id) => !(x.exam?.hallIds ?? []).includes(id) && onEdit(setExam(doc, { hallIds: [...(x.exam?.hallIds ?? []), id] })), 'Add an exam hall', '+ Add an exam hall…')}
        </fieldset>
        <label className="text-xs text-slate-600">
          Message on exam days (optional)
          <input className={field} value={x.exam?.message ?? ''} placeholder="e.g. Arrive 30 minutes early with your hall ticket." onChange={(e) => onEdit(setExam(doc, { message: e.target.value }))} />
        </label>
      </section>

      {/* ── Voice ── */}
      <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label="Voice guidance">
        <h2 className="font-semibold">Voice guidance</h2>
        <label className="text-xs text-slate-600">
          Local language (phones that have this voice offer it next to English)
          <select className={field} value={x.language ?? ''} onChange={(e) => onEdit(setExtras(doc, { language: e.target.value || undefined }))}>
            {LANGUAGES.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </section>
    </div>
  );
}
