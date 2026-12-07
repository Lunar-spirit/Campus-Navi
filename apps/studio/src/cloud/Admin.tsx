// Admin.tsx — the "wrong info" inbox (all members see it, editors close reports) and, for the owner,
// the team and the student features (exam lookup, reports).
import { useCallback, useEffect, useState } from 'react';
import * as cloud from '../state/storage';
import { btn, can, input, primary } from './ui';

export function Inbox({ campus }: { campus: cloud.CloudCampus }) {
  const [reports, setReports] = useState<cloud.Report[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => void cloud.listReports(campus.id).then(setReports).catch((e: Error) => setError(e.message)), [campus.id]);
  useEffect(load, [load]);
  const list = (reports ?? []).filter((r) => showAll || r.status === 'new');
  const fresh = (reports ?? []).filter((r) => r.status === 'new').length;
  const mark = async (id: number, status: cloud.Report['status']) => {
    try {
      await cloud.setReportStatus(id, status);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Inbox">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Wrong-info reports {fresh > 0 && <span className="rounded-full bg-red-600 px-1.5 text-xs text-white">{fresh}</span>}</h3>
        <span className="flex gap-2 text-xs">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> show closed
          </label>
          <button className="underline" onClick={load}>
            Refresh
          </button>
        </span>
      </div>
      {!campus.reports && <p className="text-xs text-slate-600">Reporting is turned off for this campus.</p>}
      {error && <p className="text-xs text-red-700">{error}</p>}
      {reports && !list.length && <p className="text-xs text-slate-600">No {showAll ? '' : 'new '}reports.</p>}
      <ul className="grid gap-1">
        {list.map((r) => (
          <li key={r.id} className="grid gap-1 rounded bg-slate-50 px-2 py-1">
            <span className="text-xs text-slate-600">
              {new Date(r.createdAt).toLocaleString()} {r.roomId ? `· room ${r.roomId}` : r.floorId ? `· ${r.floorId}` : ''} {r.status !== 'new' && `· ${r.status}`}
            </span>
            <span className="whitespace-pre-wrap">{r.message}</span>
            {can(campus, 'editor') && r.status === 'new' && (
              <span className="flex gap-3 text-xs">
                <button className="underline" onClick={() => void mark(r.id, 'done')}>
                  Fixed
                </button>
                <button className="underline" onClick={() => void mark(r.id, 'ignored')}>
                  Ignore
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Team({ campus, onChanged }: { campus: cloud.CloudCampus; onChanged: () => Promise<void> }) {
  const [members, setMembers] = useState<cloud.Member[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<cloud.Role>('editor');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => void cloud.listMembers(campus.id).then(setMembers).catch((e: Error) => setMsg({ ok: false, text: e.message })), [campus.id]);
  useEffect(load, [load]);
  const run = async (f: () => Promise<string>) => {
    setMsg(null);
    try {
      setMsg({ ok: true, text: await f() });
      load();
      await onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Team and features">
      <h3 className="font-semibold">Student features</h3>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={campus.examLookup}
          onChange={(e) => void run(async () => (await cloud.setCampusFlags(campus.id, { examLookup: e.target.checked }), e.target.checked ? 'Exam lookup is on. Publish so phones show the button.' : 'Exam lookup is off (also for phones that still show the button).'))}
        />
        <span>
          Exam hall & seat lookup
          <span className="block text-xs text-slate-600">Only with the college’s written approval. 5 wrong PINs lock a USN for 15 minutes.</span>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={campus.reports} onChange={(e) => void run(async () => (await cloud.setCampusFlags(campus.id, { reports: e.target.checked }), 'Saved. Publish so phones show or hide the button.'))} />
        <span>“Report wrong info” on phones</span>
      </label>

      <h3 className="mt-1 font-semibold">Team</h3>
      <ul className="grid gap-1">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">{m.email}</span>
            <span className="flex items-center gap-2 text-xs">
              {m.role}
              {m.role !== 'owner' && (
                <button className="underline" onClick={() => confirm(`Remove ${m.email}?`) && void run(async () => (await cloud.removeMember(campus.id, m.userId), `Removed ${m.email}.`))}>
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <form
        className="grid grid-cols-[1fr_auto] gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => (await cloud.setMember(campus.id, email, role), (setEmail(''), `${email} is now ${role}.`)));
        }}
      >
        <input className={input} type="email" placeholder="their@email" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="Member email" />
        <select className={btn} value={role} onChange={(e) => setRole(e.target.value as cloud.Role)} aria-label="Role">
          <option value="viewer">viewer</option>
          <option value="editor">editor</option>
          <option value="publisher">publisher</option>
          <option value="owner">owner</option>
        </select>
        <button className={`${primary} col-span-2`}>Add or change</button>
      </form>
      <p className="text-xs text-slate-600">They need a Studio account first: invite them in Supabase (Authentication → Users → Invite user).</p>
      {msg && <p className={`text-xs ${msg.ok ? 'text-emerald-800' : 'text-red-700'}`}>{msg.text}</p>}
    </section>
  );
}
