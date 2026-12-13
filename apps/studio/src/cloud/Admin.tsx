// Admin.tsx — the "wrong info" inbox (all members see it, editors close reports); for the owner the team,
// invites and settings; for the platform owner the list of colleges and their student-data permission.
import { useCallback, useEffect, useState } from 'react';
import * as cloud from '../state/storage';
import { refreshAccount, useAccount } from './account';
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

const ROLES: Array<[cloud.Role, string]> = [
  ['viewer', 'looks at drafts and reports'],
  ['editor', 'draws, saves and sends for review'],
  ['publisher', 'also approves and publishes'],
  ['owner', 'also runs the team and the settings'],
];
const roleOptions = ROLES.map(([r]) => (
  <option key={r} value={r}>
    {r}
  </option>
));

type Message = { ok: boolean; text: string } | null;
const Said = ({ msg }: { msg: Message }) =>
  msg && (
    <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-emerald-800' : 'text-red-700'}`}>
      {msg.text}
    </p>
  );

export function Team({ campus }: { campus: cloud.CloudCampus }) {
  const { user } = useAccount();
  const [members, setMembers] = useState<cloud.Member[]>([]);
  const [invites, setInvites] = useState<cloud.Invite[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<cloud.Role>('editor');
  const [tell, setTell] = useState<string | null>(null); // a message to pass on by hand
  const [msg, setMsg] = useState<Message>(null);
  const load = useCallback(
    () =>
      void Promise.all([cloud.listMembers(campus.id), cloud.listInvites(campus.id)])
        .then(([m, i]) => (setMembers(m), setInvites(i)))
        .catch((e: Error) => setMsg({ ok: false, text: e.message })),
    [campus.id],
  );
  useEffect(load, [load]);
  const run = async (f: () => Promise<string>) => {
    setMsg(null);
    try {
      setMsg({ ok: true, text: await f() });
      load();
      await refreshAccount();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  const invite = () =>
    run(async () => {
      const to = email.trim();
      const { mailed } = await cloud.inviteMember(campus.id, to, role);
      setEmail('');
      setTell(`You’re invited to map ${campus.name} as ${role}. Open ${location.origin}${location.pathname}, go to Online, create an account with this address (${to}) or sign in, and accept the invite there.`);
      return mailed ? `Invited ${to}. They got an email with a sign-in link.` : `Invited ${to}, but no email could be sent. Send them the message below yourself.`;
    });
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Team and features">
      <h3 className="font-semibold">Team</h3>
      <ul className="grid gap-1">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate" title={m.email}>
              {m.email}
            </span>
            {m.userId === user?.id ? (
              <span className="shrink-0 text-xs">{m.role} (you)</span>
            ) : (
              <span className="flex items-center gap-2 text-xs">
                <select
                  className="rounded border border-slate-300 px-1 py-0.5"
                  value={m.role}
                  aria-label={`Role of ${m.email}`}
                  onChange={(e) => void run(async () => (await cloud.setMember(campus.id, m.email, e.target.value as cloud.Role), `${m.email} is now ${e.target.value}.`))}
                >
                  {roleOptions}
                </select>
                <button className="underline" onClick={() => confirm(`Remove ${m.email}?`) && void run(async () => (await cloud.removeMember(campus.id, m.userId), `Removed ${m.email}.`))}>
                  Remove
                </button>
              </span>
            )}
          </li>
        ))}
        {invites.map((i) => (
          <li key={i.email} className="flex items-center justify-between gap-2 text-slate-600">
            <span className="min-w-0 truncate" title={i.email}>
              {i.email}
            </span>
            <span className="flex shrink-0 items-center gap-2 text-xs">
              invited as {i.role}
              <button className="underline" onClick={() => void run(async () => (await cloud.cancelInvite(campus.id, i.email), `Cancelled the invite to ${i.email}.`))}>
                Cancel
              </button>
            </span>
          </li>
        ))}
      </ul>
      <form className="grid grid-cols-[1fr_auto] gap-2" onSubmit={(e) => (e.preventDefault(), void invite())}>
        <input className={input} type="email" placeholder="their@email" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="Email to invite" />
        <select className={btn} value={role} onChange={(e) => setRole(e.target.value as cloud.Role)} aria-label="Role">
          {roleOptions}
        </select>
        <button className={`${primary} col-span-2`}>Invite</button>
      </form>
      <p className="text-xs text-slate-600">
        {role}: {ROLES.find(([r]) => r === role)![1]}. Invites run out after 14 days.
      </p>
      <Said msg={msg} />
      {tell && <textarea className={`${input} text-xs`} rows={4} readOnly value={tell} onFocus={(e) => e.target.select()} aria-label="Invite message to copy" />}

      <h3 className="mt-2 font-semibold">Publishing</h3>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={campus.requireReview}
          onChange={(e) => void run(async () => (await cloud.setCampusFlags(campus.id, { requireReview: e.target.checked }), e.target.checked ? 'Only approved reviews can be published now.' : 'Publishers can publish directly again.'))}
        />
        <span>
          Only publish approved reviews
          <span className="block text-xs text-slate-600">With two or more publishers, the one who sent a map can’t approve it.</span>
        </span>
      </label>

      <h3 className="mt-2 font-semibold">Phone features</h3>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={campus.reports} onChange={(e) => void run(async () => (await cloud.setCampusFlags(campus.id, { reports: e.target.checked }), 'Saved. Publish so phones show or hide the button.'))} />
        <span>“Report wrong info” on phones</span>
      </label>
      <label className={`flex items-start gap-2 ${campus.studentData ? '' : 'text-slate-600'}`}>
        <input
          type="checkbox"
          disabled={!campus.studentData}
          checked={campus.studentData && campus.examLookup}
          onChange={(e) => void run(async () => (await cloud.setCampusFlags(campus.id, { examLookup: e.target.checked }), e.target.checked ? 'Exam lookup is on. Publish so phones show the button.' : 'Exam lookup is off (also for phones that still show the button).'))}
        />
        <span>
          Exam hall & seat lookup
          <span className="block text-xs text-slate-600">
            {campus.studentData ? 'Only with the college’s written approval. 5 wrong PINs lock a USN for 15 minutes.' : 'Student data is off for this campus. Only the platform owner can allow it, after the college agrees in writing.'}
          </span>
        </span>
      </label>
    </section>
  );
}

/** Platform owner only: every college using the Studio, and which of them may use student data. */
export function Colleges() {
  const [list, setList] = useState<cloud.PlatformCampus[] | null>(null);
  const [msg, setMsg] = useState<Message>(null);
  const load = useCallback(() => void cloud.platformCampuses().then(setList).catch((e: Error) => setMsg({ ok: false, text: e.message })), []);
  useEffect(load, [load]);
  const toggle = async (c: cloud.PlatformCampus) => {
    if (!c.studentData && !confirm(`Allow timetables and exam seating for ${c.name}? Do this only after the college has agreed in writing.`)) return;
    try {
      await cloud.setStudentData(c.id, !c.studentData);
      setMsg({ ok: true, text: c.studentData ? `Student data is off for ${c.name}. Exam lookup stopped at once; a timetable already on phones goes with the next publish.` : `${c.name} may use timetables and exam seating now.` });
      load();
      await refreshAccount();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Colleges">
      <h3 className="font-semibold">Colleges on this platform</h3>
      <p className="text-xs text-slate-600">Only you see this list. It doesn’t open their maps: each college’s data is its own.</p>
      <Said msg={msg} />
      {!list && !msg && <p className="text-xs">Loading…</p>}
      <ul className="grid gap-2">
        {list?.map((c) => (
          <li key={c.id} className="grid gap-1 rounded bg-slate-50 p-2" aria-label={c.name}>
            <span>
              <b>{c.name}</b> <code className="text-xs">{c.id}</code>
            </span>
            <span className="break-words text-xs text-slate-600">
              {c.owners || 'no owner'} · {c.members} {c.members === 1 ? 'person' : 'people'} · {c.liveVersion ? `map v${c.liveVersion} live` : 'nothing published'}
            </span>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={c.studentData} onChange={() => void toggle(c)} />
              Student data allowed (timetables, exam seating)
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
