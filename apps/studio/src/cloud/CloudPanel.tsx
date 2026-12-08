// CloudPanel.tsx — the Online tab: sign in, pick the campus, save / open the draft (with a conflict
// check), publish to phones and roll back, CSV imports, the "wrong info" inbox, team and features.
// Every database call is in state/storage.ts; the database itself decides who may do what.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildPublication, exportMap, projectFloors, publishedBaseUrl, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { setSession, useSession } from './session';
import ImportDialog, { type ImportKind } from './ImportDialog';
import { Inbox, Team } from './Admin';
import { btn, can, input, primary } from './ui';


interface Props {
  doc: StudioDoc;
  /** Replace the project with one from the cloud (plan images are already saved locally). */
  onOpen: (doc: StudioDoc) => void;
  /** Apply an edit (CSV room import), as one undo step. */
  onEdit: (doc: StudioDoc) => void;
}

export default function CloudPanel(props: Props) {
  if (!cloud.cloudConfigured())
    return (
      <div className="grid gap-2 text-sm">
        <h2 className="font-semibold">Online</h2>
        <p>Supabase isn’t connected yet. Put these two lines in <code>apps/studio/.env.local</code> and restart the Studio:</p>
        <pre className="overflow-x-auto rounded bg-slate-100 p-2 text-xs">VITE_SUPABASE_URL=https://….supabase.co{'\n'}VITE_SUPABASE_ANON_KEY=…</pre>
        <p className="text-slate-600">See docs/SUPABASE.md for the setup steps.</p>
      </div>
    );
  return <Online {...props} />;
}

function Online({ doc, onOpen, onEdit }: Props) {
  const [user, setUser] = useState<cloud.CloudUser | null | undefined>(undefined);
  const [campuses, setCampuses] = useState<cloud.CloudCampus[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const session = useSession();
  const campus = campuses.find((c) => c.id === session.campusId);

  const refresh = useCallback(async () => {
    try {
      const list = await cloud.myCampuses();
      setCampuses(list);
      if (list.length && !list.some((c) => c.id === session.campusId)) setSession({ campusId: list[0].id, baseVersion: 0, savedAt: null });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }, [session.campusId]);

  useEffect(() => {
    let stop: (() => void) | undefined;
    void cloud.currentUser().then(setUser).catch(() => setUser(null));
    void cloud.onAuthChange(setUser).then((s) => (stop = s));
    return () => stop?.();
  }, []);
  useEffect(() => {
    if (user) void refresh();
  }, [user, refresh]);

  const run = async (what: () => Promise<string | void>) => {
    setMsg(null);
    try {
      const text = await what();
      if (text) setMsg({ ok: true, text });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };

  if (user === undefined) return <p className="text-sm text-slate-600">Connecting…</p>;
  if (!user) return <SignIn />;

  return (
    <div className="grid gap-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Online</h2>
        <span className="truncate text-xs text-slate-600" title={user.email}>
          {user.email} ·{' '}
          <button className="underline" onClick={() => void run(async () => void (await cloud.signOut()))}>
            Sign out
          </button>
        </span>
      </div>
      <CampusPicker campuses={campuses} campus={campus} onCreated={refresh} run={run} />
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`rounded px-2 py-1.5 ${msg.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-800'}`}>
          {msg.text}
        </p>
      )}
      {campus && (
        <>
          <DraftSection doc={doc} campus={campus} onOpen={onOpen} run={run} />
          {can(campus, 'publisher') && <PublishSection doc={doc} campus={campus} run={run} onChanged={refresh} />}
          {can(campus, 'editor') && <ImportSection doc={doc} campus={campus} onEdit={onEdit} />}
          <Inbox campus={campus} />
          {campus.role === 'owner' && <Team campus={campus} onChanged={refresh} />}
        </>
      )}
    </div>
  );
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const go = async (link: boolean) => {
    setMsg(null);
    try {
      if (link) {
        await cloud.sendSignInLink(email.trim());
        setMsg({ ok: true, text: `Check ${email.trim()} for a sign-in link (open it on this computer).` });
      } else await cloud.signIn(email.trim(), password);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <form className="grid gap-2 text-sm" onSubmit={(e) => (e.preventDefault(), void go(false))}>
      <h2 className="font-semibold">Sign in to save and publish</h2>
      <p className="text-slate-600">Only people the campus owner has invited can sign in.</p>
      <p className="rounded bg-slate-50 p-2 text-xs text-slate-600">
        After signing in, this tab is where you create your campus (its id is your VITE_CAMPUS_ID), save drafts, publish, and
        import exam seating and timetables. First time? Invite yourself in Supabase: Authentication → Users → Invite user.
      </p>
      <label className="grid gap-1">
        Email
        <input className={input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label className="grid gap-1">
        Password
        <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <button className={primary} type="submit" disabled={!email || !password}>
        Sign in
      </button>
      <button className={btn} type="button" disabled={!email} onClick={() => void go(true)}>
        Email me a sign-in link instead
      </button>
      {msg && <p className={msg.ok ? 'text-emerald-800' : 'text-red-700'}>{msg.text}</p>}
    </form>
  );
}

function CampusPicker({ campuses, campus, onCreated, run }: { campuses: cloud.CloudCampus[]; campus?: cloud.CloudCampus; onCreated: () => Promise<void>; run: (f: () => Promise<string | void>) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 63);
  return (
    <div className="grid gap-2 rounded border border-slate-200 p-2">
      {campuses.length > 0 && (
        <label className="grid gap-1">
          Campus
          <select className={input} value={campus?.id ?? ''} onChange={(e) => setSession({ campusId: e.target.value, baseVersion: 0, savedAt: null })}>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.role})
              </option>
            ))}
          </select>
        </label>
      )}
      {campus && (
        <p className="text-xs text-slate-600">
          Campus id: <code className="select-all rounded bg-slate-100 px-1 font-semibold text-slate-900">{campus.id}</code> — for the phone app put{' '}
          <code className="select-all">VITE_CAMPUS_ID={campus.id}</code> in apps/viewer/.env.local
        </p>
      )}
      {campuses.length === 0 && <p>You aren’t on any campus yet. Create one below, or ask its owner to add you.</p>}
      {adding || campuses.length === 0 ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await cloud.createCampus(id, name.trim());
              setSession({ campusId: id, baseVersion: 0, savedAt: null });
              setAdding(false);
              await onCreated();
              return `Created ${name.trim()}. Save your draft to it next.`;
            });
          }}
        >
          <label className="grid gap-1">
            College / campus name
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <p className="text-xs text-slate-600">Its id in links and files: <code>{id || '…'}</code> (can’t be changed later)</p>
          <div className="flex gap-2">
            <button className={primary} disabled={id.length < 2}>
              Create campus
            </button>
            <button type="button" className={btn} onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button className="justify-self-start text-xs underline" onClick={() => setAdding(true)}>
          + New campus
        </button>
      )}
    </div>
  );
}

/** Plan images of every floor go to the private bucket with the draft, and come back when opening it. */
async function uploadPlans(campus: string, doc: StudioDoc): Promise<number> {
  let n = 0;
  for (const f of projectFloors(doc)) {
    const blob = await cloud.loadPlan(f.floor.id);
    if (blob) (await cloud.uploadPlan(campus, f.floor.id, blob), n++);
  }
  return n;
}
async function downloadPlans(campus: string, doc: StudioDoc): Promise<void> {
  await Promise.all(projectFloors(doc).map(async (f) => cloud.savePlan(f.floor.id, await cloud.downloadPlan(campus, f.floor.id))));
}

function DraftSection({ doc, campus, onOpen, run }: { doc: StudioDoc; campus: cloud.CloudCampus; onOpen: (d: StudioDoc) => void; run: (f: () => Promise<string | void>) => Promise<void> }) {
  const session = useSession();
  const [conflict, setConflict] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const editor = can(campus, 'editor');

  const save = (expected: number) =>
    run(async () => {
      setBusy(true);
      try {
        const r = await cloud.saveDraft(campus.id, doc, expected);
        if (!r.ok) {
          setConflict(r.theirVersion);
          throw new Error(`Someone else saved this campus (version ${r.theirVersion}) after your copy (version ${expected}). Nothing was overwritten.`);
        }
        setConflict(null);
        setSession({ baseVersion: r.version, savedAt: new Date().toISOString() });
        const plans = await uploadPlans(campus.id, doc);
        return `Saved as version ${r.version}${plans ? ` with ${plans} plan image${plans === 1 ? '' : 's'}` : ''}.`;
      } finally {
        setBusy(false);
      }
    });

  const open = () =>
    run(async () => {
      const d = await cloud.loadDraft(campus.id);
      if (!d) return 'This campus has no saved draft yet. Save yours first.';
      if (!confirm(`Open the saved draft (version ${d.version})? Unsaved changes on this computer are replaced.`)) return;
      setBusy(true);
      try {
        await downloadPlans(campus.id, d.doc);
        setSession({ baseVersion: d.version, savedAt: d.updatedAt });
        setConflict(null);
        onOpen(d.doc);
        return `Opened version ${d.version}.`;
      } finally {
        setBusy(false);
      }
    });

  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Draft">
      <h3 className="font-semibold">Draft</h3>
      <p className="text-xs text-slate-600">
        {session.baseVersion ? `Your copy is based on version ${session.baseVersion}${session.savedAt ? `, saved ${new Date(session.savedAt).toLocaleString()}` : ''}.` : 'Not saved online yet.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {editor && (
          <button className={primary} disabled={busy} onClick={() => void save(session.baseVersion)}>
            Save draft
          </button>
        )}
        <button className={btn} disabled={busy} onClick={() => void open()}>
          Open saved draft
        </button>
      </div>
      {conflict !== null && editor && (
        <div className="grid gap-2 rounded bg-amber-50 p-2 text-amber-900">
          <p>Open theirs to continue from it (your changes here are replaced), or keep yours (their changes are replaced).</p>
          <div className="flex gap-2">
            <button className={btn} onClick={() => void open()}>
              Open theirs
            </button>
            <button className={btn} onClick={() => confirm('Replace their version with yours?') && void save(conflict)}>
              Keep mine
            </button>
          </div>
        </div>
      )}
      {!editor && <p className="text-xs text-slate-600">You can look but not save (role: viewer).</p>}
    </section>
  );
}

function PublishSection({ doc, campus, run, onChanged }: { doc: StudioDoc; campus: cloud.CloudCampus; run: (f: () => Promise<string | void>) => Promise<void>; onChanged: () => Promise<void> }) {
  const [versions, setVersions] = useState<cloud.MapVersion[] | null>(null);
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState('');
  const result = useMemo(() => exportMap(doc), [doc]);
  const load = useCallback(() => void cloud.listVersions(campus.id).then(setVersions).catch(() => setVersions([])), [campus.id]);
  useEffect(load, [load]);

  const doPublish = () =>
    run(async () => {
      if (!result.ok) throw new Error(`Fix these first (Check tab): ${result.errors.join(' ')}`);
      try {
        const version = await cloud.nextVersion(campus.id);
        const timetable = await cloud.loadTimetable(campus.id);
        const pub = buildPublication({ exported: result.files, version, campusId: campus.id, timetable, features: { examLookup: campus.examLookup, reports: campus.reports } });
        await cloud.publish(campus.id, version, pub.manifest, pub.files, note.trim(), setProgress);
        setNote('');
        load();
        await onChanged();
        return `Published version ${version}, and checked: phones with VITE_CAMPUS_ID=${campus.id} read it at ${cloud.liveManifestUrl(campus.id)} on their next visit.`;
      } finally {
        setProgress('');
      }
    });

  const doRollback = (v: number) =>
    run(async () => {
      if (!confirm(`Make version ${v} the map phones get?`)) return;
      await cloud.rollback(campus.id, v);
      load();
      await onChanged();
      return `Version ${v} is live again (checked). Phones switch on their next visit.`;
    });

  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Publish">
      <h3 className="font-semibold">Publish to phones</h3>
      <input className={input} placeholder="What changed? (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} aria-label="Publish note" />
      <button className={primary} disabled={!result.ok || !!progress} onClick={() => void doPublish()} title={result.ok ? '' : 'Fix the problems in Check first'}>
        Publish map, look and timetables
      </button>
      {!result.ok && <p className="text-xs text-red-700">Publishing is blocked until the problems in “Check” are fixed.</p>}
      {progress && <p className="text-xs text-slate-600" role="status">{progress}</p>}
      <p className="break-all text-xs text-slate-600">
        Phones read: <code>{publishedBaseUrl(cloud.supabaseUrl, campus.id)}campus.json</code>
      </p>
      <h4 className="mt-1 text-xs font-semibold uppercase text-slate-500">Versions</h4>
      {versions === null && <p className="text-xs">Loading…</p>}
      {versions?.length === 0 && <p className="text-xs text-slate-600">Nothing published yet.</p>}
      <ul className="grid gap-1">
        {versions?.map((v) => (
          <li key={v.version} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2 py-1">
            <span className="min-w-0">
              <b>v{v.version}</b> <span className="text-xs text-slate-600">{new Date(v.publishedAt).toLocaleString()}</span>
              {v.note && <span className="block truncate text-xs">{v.note}</span>}
            </span>
            {campus.liveVersion === v.version ? (
              <span className="rounded bg-emerald-100 px-2 text-xs font-semibold text-emerald-800">Live</span>
            ) : (
              <button className="text-xs underline" onClick={() => void doRollback(v.version)}>
                {campus.liveVersion && v.version < campus.liveVersion ? 'Roll back to this' : 'Make live'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ImportSection({ doc, campus, onEdit }: { doc: StudioDoc; campus: cloud.CloudCampus; onEdit: (d: StudioDoc) => void }) {
  const [kind, setKind] = useState<ImportKind | null>(null);
  const kinds: Array<[ImportKind, string, boolean]> = [
    ['rooms', 'Room names & aliases', true],
    ['timetable', 'Section timetables', true],
    ['exam', 'Exam seating', can(campus, 'publisher')],
  ];
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Import CSV">
      <h3 className="font-semibold">Import from a spreadsheet (CSV)</h3>
      <div className="flex flex-wrap gap-2">
        {kinds.filter(([, , ok]) => ok).map(([k, label]) => (
          <button key={k} className={btn} onClick={() => setKind(k)}>
            {label}…
          </button>
        ))}
      </div>
      {kind && <ImportDialog kind={kind} doc={doc} campus={campus} onEdit={onEdit} onClose={() => setKind(null)} />}
    </section>
  );
}
