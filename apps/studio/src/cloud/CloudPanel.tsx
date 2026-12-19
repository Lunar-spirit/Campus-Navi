// CloudPanel.tsx — the Online tab: sign in, pick the campus, then one page per job: draft and history,
// reviews, publishing, imports, reports, team. Every database call is in state/storage.ts; the database
// itself decides who may do what.
import { useEffect, useState } from 'react';
import { campusPath, campusSlug, isCampusSlug, projectRooms, type StudioDoc } from '@campus-nav/core';

const roomLabel = (doc: StudioDoc, id: string) => {
  const r = projectRooms(doc).find((x) => x.id === id);
  return r ? (r.name ? `${r.label} · ${r.name}` : `Room ${r.label}`) : null;
};
import * as cloud from '../state/storage';
import { VIEWER_URL } from '../design/PhonePreview';
import { refreshAccount, startAccount, useAccount } from './account';
import { setSession, useSession } from './session';
import ImportDialog, { type ImportKind } from './ImportDialog';
import { Colleges, Inbox, Team as TeamPage } from './Admin';
import DashboardPage from './Dashboard';
import DraftPage from './DraftPage';
import PublishPage from './PublishPage';
import ReviewPage from './ReviewPage';
import type { Team } from './useTeam';
import { btn, can, input, primary, type Run } from './ui';

export type OnlinePage = 'draft' | 'review' | 'publish' | 'import' | 'dashboard' | 'reports' | 'team' | 'colleges';

interface Props {
  doc: StudioDoc;
  team: Team;
  page: OnlinePage;
  onPage: (p: OnlinePage) => void;
  /** Apply an edit (CSV room import, a restored floor), as one undo step. */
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

function Online({ doc, team, page, onPage, onEdit }: Props) {
  const { user, campuses, invites, platformAdmin, error } = useAccount();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const session = useSession();
  const campus = campuses.find((c) => c.id === session.campusId);
  useEffect(startAccount, []);

  const run: Run = async (what) => {
    setMsg(null);
    try {
      const text = await what();
      if (text) setMsg({ ok: true, text });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    }
  };

  if (user === undefined) return <p className="text-sm text-slate-600">Connecting…</p>;
  if (!user) return <SignIn />;

  const pages: Array<[OnlinePage, string, boolean]> = [
    ['draft', 'Draft', !!campus],
    ['review', team.openReviews ? `Review (${team.openReviews})` : 'Review', !!campus],
    ['publish', 'Publish', can(campus, 'publisher')],
    ['import', 'Import', can(campus, 'editor')],
    ['dashboard', 'Dashboard', !!campus],
    ['reports', 'Reports', !!campus],
    ['team', 'Team', campus?.role === 'owner'],
    ['colleges', 'Colleges', platformAdmin],
  ];
  const shown = pages.filter(([, , ok]) => ok).map(([id]) => id);
  const open = shown.includes(page) ? page : shown[0];
  return (
    <div className="grid gap-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Online</h2>
        <span className="truncate text-xs text-slate-600" title={user.email}>
          {user.email} ·{' '}
          <button className="underline" onClick={() => void run(async () => (await team.leave(), await cloud.signOut()))}>
            Sign out
          </button>
        </span>
      </div>
      {invites.map((i) => (
        <div key={i.campusId} className="grid gap-2 rounded border border-indigo-200 bg-indigo-50 p-2" role="group" aria-label={`Invite to ${i.campusName}`}>
          <p>
            {i.invitedBy ?? 'Someone'} invited you to <b>{i.campusName}</b> as {i.role}.
          </p>
          <div className="flex gap-2">
            <button
              className={primary}
              onClick={() =>
                void run(async () => {
                  await cloud.answerInvite(i.campusId, true);
                  if (!campuses.length) setSession({ campusId: i.campusId, baseVersion: 0, savedAt: null, sentVersion: null });
                  await refreshAccount();
                  return `You’re on ${i.campusName} now. Choose it under “Campus” and open its saved draft.`;
                })
              }
            >
              Accept
            </button>
            <button className={btn} onClick={() => void run(async () => (await cloud.answerInvite(i.campusId, false), await refreshAccount()))}>
              Decline
            </button>
          </div>
        </div>
      ))}
      <CampusPicker campuses={campuses} campus={campus} run={run} />
      {(msg || error) && (
        <p role={msg?.ok ? 'status' : 'alert'} className={`rounded px-2 py-1.5 ${msg?.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-800'}`}>
          {msg?.text ?? error}
        </p>
      )}
      {shown.length > 0 && (
        <nav className="flex flex-wrap gap-1" aria-label="Online pages">
          {pages
            .filter(([, , ok]) => ok)
            .map(([id, label]) => (
              <button key={id} aria-pressed={open === id} onClick={() => (setMsg(null), onPage(id))} className={`rounded-full px-3 py-1 text-xs font-medium ${open === id ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                {label}
              </button>
            ))}
        </nav>
      )}
      {campus && open === 'draft' && <DraftPage key={campus.id} doc={doc} campus={campus} team={team} onEdit={onEdit} run={run} />}
      {campus && open === 'review' && <ReviewPage key={campus.id} campus={campus} run={run} />}
      {campus && open === 'publish' && <PublishPage key={campus.id} doc={doc} campus={campus} run={run} onReview={() => onPage('review')} />}
      {campus && open === 'import' && <ImportSection doc={doc} campus={campus} onEdit={onEdit} />}
      {campus && open === 'dashboard' && <DashboardPage key={campus.id} doc={doc} campus={campus} run={run} onEdit={onEdit} />}
      {campus && open === 'reports' && <Inbox campus={campus} roomName={(id) => roomLabel(doc, id)} />}
      {campus && open === 'team' && <TeamPage key={campus.id} campus={campus} />}
      {open === 'colleges' && <Colleges />}
    </div>
  );
}

function SignIn() {
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const go = async (link: boolean) => {
    setMsg(null);
    try {
      if (creating) {
        if (await cloud.signUp(email.trim(), password)) setMsg({ ok: true, text: `Check ${email.trim()} and open the link to confirm your address. Then sign in here.` });
      } else if (link) {
        await cloud.sendSignInLink(email.trim());
        setMsg({ ok: true, text: `Check ${email.trim()} for a sign-in link (open it on this computer).` });
      } else await cloud.signIn(email.trim(), password);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  };
  return (
    <form className="grid gap-2 text-sm" onSubmit={(e) => (e.preventDefault(), void go(false))}>
      <h2 className="font-semibold">{creating ? 'Create an account' : 'Sign in to save and publish'}</h2>
      <p className="text-slate-600">
        {creating ? 'For a new college, or if you were invited and have no account yet (use the address the invite was sent to).' : 'Work on one campus together, keep every version, and publish to phones.'}
      </p>
      <label className="grid gap-1">
        Email
        <input className={input} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label className="grid gap-1">
        Password
        <input className={input} type="password" autoComplete={creating ? 'new-password' : 'current-password'} minLength={creating ? 8 : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <button className={primary} type="submit" disabled={!email || !password}>
        {creating ? 'Create account' : 'Sign in'}
      </button>
      {!creating && (
        <button className={btn} type="button" disabled={!email} onClick={() => void go(true)}>
          Email me a sign-in link instead
        </button>
      )}
      <button className="justify-self-start text-xs text-indigo-700 underline" type="button" onClick={() => (setCreating(!creating), setMsg(null))}>
        {creating ? 'I already have an account' : 'New here? Create an account for your college'}
      </button>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-emerald-800' : 'text-red-700'}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

function CampusPicker({ campuses, campus, run }: { campuses: cloud.CloudCampus[]; campus?: cloud.CloudCampus; run: Run }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState<string | null>(null); // null: made from the name
  const id = slug ?? campusSlug(name);
  return (
    <div className="grid gap-2 rounded border border-slate-200 p-2">
      {campuses.length > 0 && (
        <label className="grid gap-1">
          Campus
          <select className={input} aria-label="Campus" value={campus?.id ?? ''} onChange={(e) => setSession({ campusId: e.target.value, baseVersion: 0, savedAt: null, sentVersion: null })}>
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
          Phones open it at <code className="select-all break-all rounded bg-slate-100 px-1 font-semibold text-slate-900">{`${VIEWER_URL}${campusPath(campus.id)}/`}</code>
          {!campus.liveVersion && ' (after the first publish)'}
        </p>
      )}
      {campuses.length === 0 && <p>You aren’t on any campus yet. Create one for your college, or ask a campus owner to invite you.</p>}
      {adding || campuses.length === 0 ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await cloud.createCampus(id, name.trim());
              setSession({ campusId: id, baseVersion: 0, savedAt: null, sentVersion: null });
              setAdding(false);
              setName('');
              setSlug(null);
              await refreshAccount();
              return `Created ${name.trim()}. Save your draft to it next.`;
            });
          }}
        >
          <label className="grid gap-1">
            College / campus name
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label className="grid gap-1">
            Address in links
            <input className={input} value={id} onChange={(e) => setSlug(e.target.value.toLowerCase())} placeholder="city-college" spellCheck={false} aria-describedby="slug-help" />
          </label>
          <p id="slug-help" className="text-xs text-slate-600">
            {id && !isCampusSlug(id) ? (
              'Use 2 to 63 small letters, numbers and dashes.'
            ) : (
              <>
                Phones will open <code className="break-all">{`${campusPath(id || '…')}/`}</code>. It can’t be changed later: it is in printed stickers and shared links.
              </>
            )}
          </p>
          <div className="flex gap-2">
            <button className={primary} disabled={!isCampusSlug(id) || !name.trim()}>
              Create campus
            </button>
            {campuses.length > 0 && (
              <button type="button" className={btn} onClick={() => setAdding(false)}>
                Cancel
              </button>
            )}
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

function ImportSection({ doc, campus, onEdit }: { doc: StudioDoc; campus: cloud.CloudCampus; onEdit: (d: StudioDoc) => void }) {
  const [kind, setKind] = useState<ImportKind | null>(null);
  const kinds: Array<[ImportKind, string, boolean]> = [
    ['rooms', 'Room names & aliases', true],
    ['timetable', 'Section timetables', campus.studentData],
    ['exam', 'Exam seating', campus.studentData && can(campus, 'publisher')],
  ];
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Import CSV">
      <h3 className="font-semibold">Import from a spreadsheet (CSV)</h3>
      <div className="flex flex-wrap gap-2">
        {kinds
          .filter(([, , ok]) => ok)
          .map(([k, label]) => (
            <button key={k} className={btn} onClick={() => setKind(k)}>
              {label}…
            </button>
          ))}
      </div>
      {!campus.studentData && <p className="text-xs text-slate-600">Timetables and exam seating are turned off for this campus. Only the platform owner can allow them, after the college agrees in writing.</p>}
      {kind && <ImportDialog kind={kind} doc={doc} campus={campus} onEdit={onEdit} onClose={() => setKind(null)} />}
    </section>
  );
}
