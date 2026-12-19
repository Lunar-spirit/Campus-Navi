// Dashboard.tsx — what phones did, from anonymous daily counts: scans per sticker (health), searches that
// found nothing (one click turns a term into a room alias, as an undoable edit), routes started and
// finished per destination, "I'm lost" by floor. The Online tab shows a summary; the full view opens
// over the map. All counting is pure in core (stats/dashboard.ts); the one call is in state/storage.ts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { addRoomAlias, buildDashboard, eventDay, projectFloorName, projectFloors, projectRooms, type Dashboard as Data, type Room, type StickerStatus, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { btn, can, input, primary, type Run } from './ui';

const RANGES = [7, 30, 90] as const;
const addDays = (day: string, d: number) => new Date(Date.parse(`${day}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}%`);
const roomTitle = (r: Room | undefined, id: string) => (r ? (r.name ? `${r.label} · ${r.name}` : `Room ${r.label}`) : id);
const BADGE: Record<StickerStatus, [string, string]> = {
  quiet: ['Gone quiet', 'bg-red-600 text-white'],
  never: ['Never scanned', 'bg-amber-200 text-amber-950'],
  drift: ['AR off', 'bg-violet-200 text-violet-950'],
  ok: ['Working', 'bg-emerald-100 text-emerald-900'],
};

interface Props {
  doc: StudioDoc;
  campus: cloud.CloudCampus;
  run: Run;
  /** Apply an edit (a new alias), as one undo step. */
  onEdit: (doc: StudioDoc) => void;
}

function useDashboard(doc: StudioDoc, campusId: string, days: number) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof cloud.eventSummary>> | null>(null);
  const [error, setError] = useState('');
  const today = eventDay();
  const from = addDays(today, -(days - 1));
  const load = useCallback(() => {
    setError('');
    cloud.eventSummary(campusId, from, today).then(setRows, (e: Error) => setError(/event_summary/.test(e.message) ? 'The dashboard needs the database update for step 11 (docs/SUPABASE.md).' : e.message));
  }, [campusId, from, today]);
  useEffect(load, [load]);
  const rooms = useMemo(() => projectRooms(doc), [doc]);
  const stickers = useMemo(() => projectFloors(doc).flatMap((f) => f.floor.qrRecords), [doc]);
  const data = useMemo(() => (rows ? buildDashboard(rows, stickers, rooms, from, today) : null), [rows, stickers, rooms, from, today]);
  return { data, error, load, rooms };
}

/** The Online tab's page: a summary, the switch for the owner, and the button to the full dashboard. */
export default function DashboardPage({ doc, campus, run, onEdit }: Props) {
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null | undefined>(undefined);
  const { data, error, load, rooms } = useDashboard(doc, campus.id, 30);
  useEffect(() => void cloud.analyticsEnabled(campus.id).then(setEnabled), [campus.id]);
  const problems = data ? data.stickers.filter((s) => s.status === 'quiet' || s.status === 'drift').length : 0;
  const open_ = data ? data.failedSearches.filter((f) => !f.nowFound).length : 0;
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Dashboard summary">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Last 30 days on phones</h3>
        <button className="text-xs underline" onClick={load}>
          Refresh
        </button>
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
      {data && (
        <dl className="grid grid-cols-3 gap-1.5 text-center">
          <Stat label="Scans" value={data.totals.scans} />
          <Stat label="Searches" value={data.totals.searches + data.totals.failed} />
          <Stat label="Arrived" value={pct(data.totals.completion)} />
        </dl>
      )}
      {data && (
        <p className="text-xs text-slate-600">
          {problems ? `${problems} sticker${problems === 1 ? '' : 's'} need a look. ` : ''}
          {open_ ? `${open_} search${open_ === 1 ? '' : 'es'} found nothing.` : 'Every search found something.'}
        </p>
      )}
      <button className={primary} onClick={() => setOpen(true)}>
        Open the dashboard
      </button>
      {campus.role === 'owner' && enabled !== undefined && (
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            disabled={enabled === null}
            checked={!!enabled}
            onChange={(e) => {
              const on = e.target.checked;
              void run(async () => (await cloud.setCampusFlags(campus.id, { analytics: on }), setEnabled(on), on ? 'Phones count anonymous usage again.' : 'Phones stop counting usage for this campus.'));
            }}
          />
          Count anonymous usage on phones (no names, no times of day)
        </label>
      )}
      {open && <DashboardDialog doc={doc} campus={campus} onEdit={onEdit} rooms={rooms} onClose={() => setOpen(false)} />}
    </section>
  );
}

function Stat({ label, value, warn }: { label: string; value: number | string; warn?: boolean }) {
  return (
    <div className={`rounded px-1 py-1.5 ${warn ? 'bg-red-50' : 'bg-slate-50'}`}>
      <dt className="text-[11px] text-slate-600">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Card({ title, children, label }: { title: string; children: React.ReactNode; label?: string }) {
  return (
    <section className="grid content-start gap-2 rounded-lg border border-slate-200 bg-white p-3" aria-label={label ?? title}>
      <h3 className="font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function DashboardDialog({ doc, campus, onEdit, rooms, onClose }: Omit<Props, 'run'> & { rooms: Room[]; onClose: () => void }) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const { data, error, load } = useDashboard(doc, campus.id, days);
  const byId = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[3500] overflow-y-auto bg-slate-100" role="dialog" aria-modal="true" aria-label="Dashboard">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-5 py-3">
        <h2 className="text-lg font-semibold">Dashboard · {campus.name}</h2>
        <label className="flex items-center gap-1 text-sm">
          Last
          <select aria-label="Days" className="rounded border border-slate-300 px-1 py-0.5" value={days} onChange={(e) => setDays(Number(e.target.value) as (typeof RANGES)[number])}>
            {RANGES.map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </label>
        <button className="text-sm underline" onClick={load}>
          Refresh
        </button>
        <span className="flex-1" />
        <p className="text-xs text-slate-500">Anonymous daily counts from phones: no names, devices or times of day.</p>
        <button className={btn} onClick={onClose}>
          Close
        </button>
      </header>
      {error && <p className="m-5 rounded bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      {!data && !error && <p className="m-5 text-sm text-slate-600">Loading…</p>}
      {data && (
        <div className="grid gap-4 p-5">
          <section aria-label="Totals">
          <dl className="grid grid-cols-6 gap-2 text-center">
            <Stat label="Sticker scans" value={data.totals.scans} />
            <Stat label="Searches that found a room" value={data.totals.searches} />
            <Stat label="Searches that found nothing" value={data.totals.failed} warn={data.totals.failed > 0} />
            <Stat label="Routes started" value={data.totals.starts} />
            <Stat label="Arrived" value={`${data.totals.arrivals} (${pct(data.totals.completion)})`} />
            <Stat label="“I’m lost”" value={data.totals.lost} warn={data.totals.lost > 0} />
          </dl>
          </section>
          <Daily data={data} />
          <div className="grid grid-cols-2 gap-4">
            <StickerHealth data={data} doc={doc} />
            <FailedSearches data={data} doc={doc} rooms={rooms} byId={byId} canEdit={can(campus, 'editor')} onEdit={onEdit} />
            <Routes data={data} byId={byId} />
            <Card title="“I’m lost” by floor">
              {data.lostByFloor.length ? (
                <ul className="grid gap-1 text-sm">
                  {data.lostByFloor.map((l) => (
                    <li key={l.floor} className="flex justify-between">
                      <span>{projectFloorName(doc, l.floor)}</span>
                      <span className="tabular-nums">{l.count}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-600">Nobody pressed “I’m lost”.</p>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

/** One bar pair per day: scans, and searches that found nothing. */
function Daily({ data }: { data: Data }) {
  const max = Math.max(1, ...data.days.map((d) => Math.max(d.scans, d.failed + d.searches)));
  return (
    <Card title="Day by day">
      <div className="flex h-28 items-end gap-px" role="img" aria-label={`Scans and searches per day, ${data.from} to ${data.to}`}>
        {data.days.map((d) => (
          <div key={d.day} className="flex h-full flex-1 items-end gap-px" title={`${d.day}: ${d.scans} scans, ${d.searches} searches found a room, ${d.failed} found nothing, ${d.starts} routes, ${d.arrivals} arrived`}>
            <div className="flex-1 rounded-t-sm bg-indigo-500" style={{ height: `${(d.scans / max) * 100}%` }} />
            <div className="flex flex-1 flex-col justify-end" style={{ height: `${((d.searches + d.failed) / max) * 100}%` }}>
              <div className="bg-amber-500" style={{ height: `${d.searches + d.failed ? (d.failed / (d.searches + d.failed)) * 100 : 0}%` }} />
              <div className="flex-1 rounded-t-sm bg-teal-500" />
            </div>
          </div>
        ))}
      </div>
      <p className="flex gap-4 text-xs text-slate-600">
        <span>
          <i className="mr-1 inline-block h-2 w-2 bg-indigo-500" />
          scans
        </span>
        <span>
          <i className="mr-1 inline-block h-2 w-2 bg-teal-500" />
          searches that found a room
        </span>
        <span>
          <i className="mr-1 inline-block h-2 w-2 bg-amber-500" />
          found nothing
        </span>
        <span className="flex-1 text-right">
          {data.from} – {data.to}
        </span>
      </p>
    </Card>
  );
}

function StickerHealth({ data, doc }: { data: Data; doc: StudioDoc }) {
  return (
    <Card title="Sticker health" label="Sticker health">
      {!data.stickers.length && <p className="text-sm text-slate-600">No stickers on the map yet.</p>}
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="py-1 font-normal">Sticker</th>
            <th className="font-normal">Scans</th>
            <th className="font-normal">Last</th>
            <th className="font-normal">State</th>
          </tr>
        </thead>
        <tbody>
          {data.stickers.map((s) => (
            <tr key={s.shortId} className="border-t border-slate-100 align-top" title={s.advice} aria-label={`Sticker ${s.shortId}`}>
              <td className="py-1">
                <span className="font-mono font-semibold">{s.shortId}</span>
                <span className="block text-xs text-slate-500">
                  {s.label} · {projectFloorName(doc, s.floorId)}
                </span>
                {s.status !== 'ok' && <span className="block text-xs text-slate-700">{s.advice}</span>}
              </td>
              <td className="tabular-nums">{s.scans}</td>
              <td className="text-xs">{s.lastScan ?? '–'}</td>
              <td>
                <span className={`whitespace-nowrap rounded px-1.5 py-px text-xs font-semibold ${BADGE[s.status][1]}`}>{BADGE[s.status][0]}</span>
                {s.driftM !== null && <span className="block text-xs text-slate-500">AR {s.driftM} m</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.unknownStickers.length > 0 && (
        <div className="rounded bg-amber-50 p-2 text-xs text-amber-950">
          <b>Scanned, but not on the map:</b> {data.unknownStickers.map((u) => `${u.shortId} (${u.scans}×, last ${u.lastDay})`).join(', ')}. An old sticker may still be on a wall: take it down or put it back on the map.
        </div>
      )}
    </Card>
  );
}

function FailedSearches({ data, rooms, byId, canEdit, onEdit, doc }: { data: Data; doc: StudioDoc; rooms: Room[]; byId: Map<string, Room>; canEdit: boolean; onEdit: (d: StudioDoc) => void }) {
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [said, setSaid] = useState('');
  const sorted = useMemo(() => [...rooms].filter((r) => !r.hidden).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })), [rooms]);
  return (
    <Card title="Searches that found nothing" label="Failed searches">
      {said && (
        <p role="status" className="rounded bg-emerald-50 px-2 py-1 text-sm text-emerald-900">
          {said}
        </p>
      )}
      {!data.failedSearches.length && <p className="text-sm text-slate-600">Every search found a room.</p>}
      <ul className="grid gap-1.5">
        {data.failedSearches.map((f) => {
          const pick = choice[f.term] ?? f.suggestions[0] ?? '';
          return (
            <li key={f.term} className={`grid gap-1 rounded px-2 py-1.5 ${f.nowFound ? 'bg-emerald-50' : 'bg-slate-50'}`} aria-label={`Failed search “${f.term}”`}>
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">“{f.term}”</span>
                <span className="text-xs text-slate-600">
                  {f.count}× · last {f.lastDay}
                </span>
              </span>
              {f.nowFound ? (
                <span className="text-xs text-emerald-800">Found now: the map answers this search.</span>
              ) : (
                canEdit && (
                  <span className="flex items-center gap-1.5">
                    <select aria-label={`Room for “${f.term}”`} className={`${input} py-1`} value={pick} onChange={(e) => setChoice({ ...choice, [f.term]: e.target.value })}>
                      <option value="">Choose the room they meant…</option>
                      {f.suggestions.length > 0 && (
                        <optgroup label="Likely">
                          {f.suggestions.map((id) => (
                            <option key={id} value={id}>
                              {roomTitle(byId.get(id), id)}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="All rooms">
                        {sorted.map((r) => (
                          <option key={r.id} value={r.id}>
                            {roomTitle(r, r.id)}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    <button
                      className={`${primary} whitespace-nowrap py-1`}
                      disabled={!pick}
                      onClick={() => {
                        const r = addRoomAlias(doc, pick, f.term);
                        if (r.added) onEdit(r.doc);
                        setSaid(r.added ? `Added “${f.term}” as another name of ${roomTitle(byId.get(pick), pick)}. Save the draft and publish so phones find it.` : `${roomTitle(byId.get(pick), pick)} already answers to “${f.term}”.`);
                      }}
                    >
                      Add as alias
                    </button>
                  </span>
                )
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Routes({ data, byId }: { data: Data; byId: Map<string, Room> }) {
  return (
    <Card title="Route completion by destination" label="Routes">
      {!data.routes.length && <p className="text-sm text-slate-600">No routes yet.</p>}
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            <th className="py-1 font-normal">Destination</th>
            <th className="font-normal">Started</th>
            <th className="font-normal">Arrived</th>
            <th className="w-1/3 font-normal">Completion</th>
          </tr>
        </thead>
        <tbody>
          {data.routes.slice(0, 15).map((r) => (
            <tr key={r.room} className="border-t border-slate-100">
              <td className="py-1">{roomTitle(byId.get(r.room), r.room)}</td>
              <td className="tabular-nums">{r.starts}</td>
              <td className="tabular-nums">{r.arrivals}</td>
              <td>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 flex-1 rounded bg-slate-100">
                    <span className={`block h-2 rounded ${r.rate !== null && r.rate < 0.5 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: pct(r.rate === null ? 0 : r.rate) }} />
                  </span>
                  <span className="w-9 text-right text-xs tabular-nums">{pct(r.rate)}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-slate-500">Arrived = the phone reached the end of the route. Low completion can mean a confusing route, or people who found the room before the end.</p>
    </Card>
  );
}
