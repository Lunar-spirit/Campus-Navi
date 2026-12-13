// DraftPage.tsx — save the draft, get the newest one, send it for review, and the change history.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { activityText, projectFloorName, restoreFloor, viewOfProject, type ActivityEntry, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { getSession, setSession, useSession } from './session';
import type { Conflict, Team } from './useTeam';
import { btn, can, input, primary, when, who, type Run } from './ui';

const ReviewDialog = lazy(() => import('../review/ReviewDialog'));
const KEPT_VERSIONS = 40; // the database keeps this many saved drafts

export default function DraftPage({ doc, campus, team, onEdit, run }: { doc: StudioDoc; campus: cloud.CloudCampus; team: Team; onEdit: (d: StudioDoc) => void; run: Run }) {
  const session = useSession();
  const editor = can(campus, 'editor');
  const [note, setNote] = useState('');
  const [saves, setSaves] = useState(0); // the history is read again after a save
  const act = (what: () => Promise<string>) => run(what).then((ok) => (setSaves((n) => n + 1), ok));
  const mine = team.locks.filter((l) => l.mine);

  const open = () => {
    if ((session.baseVersion === 0 || team.dirty) && !confirm('Open the saved draft? Unsaved changes on this computer are replaced.')) return;
    void act(team.open);
  };
  const send = () =>
    act(async () => {
      await team.save(); // also right after the last change; saving nothing new costs nothing
      const { baseVersion } = getSession();
      await cloud.submitReview(campus.id, baseVersion, note.trim());
      setSession({ sentVersion: baseVersion });
      setNote('');
      return `Version ${baseVersion} was sent for review. A publisher sees it under Review.`;
    });

  return (
    <>
      <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Draft">
        <h3 className="font-semibold">Draft</h3>
        <p className="text-xs text-slate-600">
          {session.baseVersion
            ? `Version ${session.baseVersion}${session.savedAt ? `, ${when(session.savedAt)}` : ''}. ${team.dirty ? 'You have changes that aren’t saved online yet.' : 'Everything is saved online.'}`
            : 'This computer’s copy isn’t linked to the saved draft yet: save it, or open the saved one.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {editor && (
            <button className={primary} disabled={team.busy} onClick={() => void act(() => team.save())}>
              Save draft
            </button>
          )}
          <button className={btn} disabled={team.busy} onClick={open}>
            Open saved draft
          </button>
        </div>
        {mine.map((l) => (
          <p key={l.floorId} className="flex items-center justify-between gap-2 rounded bg-emerald-50 px-2 py-1 text-xs text-emerald-900">
            You’re editing {projectFloorName(doc, l.floorId)}
            <button className="font-semibold underline" disabled={team.busy} onClick={() => void act(() => team.finish(l.floorId))}>
              Save and finish
            </button>
          </p>
        ))}
        {team.conflict && editor && (
          <ConflictBox
            conflict={team.conflict}
            busy={team.busy}
            onResolve={(c) => void act(() => team.resolve(c))}
            onOpen={() => void act(team.open)}
            onKeep={() => confirm('Replace their version with yours? Theirs stays in the history.') && void act(() => team.save({ keepMine: true }))}
          />
        )}
        {!editor && <p className="text-xs text-slate-600">You can look but not save (role: viewer).</p>}
      </section>
      {editor && (
        <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Send for review">
          <h3 className="font-semibold">Ready for others to check?</h3>
          <input className={input} placeholder="What did you change? (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} aria-label="Review note" />
          <button className={btn} disabled={team.busy || (session.baseVersion > 0 && !team.dirty && session.sentVersion === session.baseVersion)} onClick={() => void send()}>
            Save and send for review
          </button>
        </section>
      )}
      <History key={saves} doc={doc} campus={campus} onEdit={onEdit} run={run} />
    </>
  );
}

function ConflictBox({ conflict, busy, onResolve, onOpen, onKeep }: { conflict: Conflict; busy: boolean; onResolve: (c: Record<string, 'mine' | 'theirs'>) => void; onOpen: () => void; onKeep: () => void }) {
  const [choices, setChoices] = useState<Record<string, 'mine' | 'theirs'>>({});
  if (conflict.kind === 'replace')
    return (
      <div className="grid gap-2 rounded bg-amber-50 p-2 text-amber-900" role="group" aria-label="Saved by someone else">
        <p>Open theirs to continue from it (your changes here are replaced), or keep yours (it replaces theirs).</p>
        <div className="flex gap-2">
          <button className={btn} disabled={busy} onClick={onOpen}>
            Open theirs
          </button>
          <button className={btn} disabled={busy} onClick={onKeep}>
            Keep mine
          </button>
        </div>
      </div>
    );
  return (
    <div className="grid gap-2 rounded bg-amber-50 p-2 text-amber-900" role="group" aria-label="Changed by both">
      <p>You and someone else both changed these. Which should stay? (Theirs is kept in the history.)</p>
      {conflict.parts.map((p) => (
        <div key={p.part} role="radiogroup" aria-label={p.label} className="flex items-center justify-between gap-2">
          <span className="font-medium">{p.label}</span>
          <span className="flex gap-3">
            {(['mine', 'theirs'] as const).map((side) => (
              <label key={side} className="flex items-center gap-1">
                <input type="radio" name={p.part} checked={choices[p.part] === side} onChange={() => setChoices({ ...choices, [p.part]: side })} />
                {side === 'mine' ? 'Mine' : 'Theirs'}
              </label>
            ))}
          </span>
        </div>
      ))}
      <button className={primary} disabled={busy || !conflict.parts.every((p) => choices[p.part])} onClick={() => onResolve(choices)}>
        {conflict.saving ? 'Keep these and save' : 'Keep these'}
      </button>
    </div>
  );
}

/** Who did what, newest first. Each save can be looked at, and single floors taken from it. */
function History({ doc, campus, onEdit, run }: { doc: StudioDoc; campus: cloud.CloudCampus; onEdit: (d: StudioDoc) => void; run: Run }) {
  const [entries, setEntries] = useState<ActivityEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [shown, setShown] = useState<{ version: number; doc: StudioDoc; before: StudioDoc | null } | null>(null);
  const load = useCallback(
    (before?: number) =>
      cloud.listActivity(campus.id, before).then(
        (list) => (setEntries((old) => [...(before ? (old ?? []) : []), ...list]), setMore(list.length === 50)),
        () => setEntries((old) => old ?? []),
      ),
    [campus.id],
  );
  useEffect(() => void load(), [load]);
  const newest = Math.max(0, ...(entries ?? []).filter((e) => e.kind === 'save').map((e) => Number(e.details.version)));
  const look = (version: number) =>
    run(async () => {
      const [now, before] = await Promise.all([cloud.loadSnapshot(campus.id, version), version > 1 ? cloud.loadSnapshot(campus.id, version - 1) : null]);
      if (!now) return `That version is no longer kept (only the last ${KEPT_VERSIONS} are).`;
      setShown({ version, doc: now.doc, before: before?.doc ?? null });
    });
  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Change history">
      <h3 className="font-semibold">Change history</h3>
      {!entries && <p className="text-xs">Loading…</p>}
      {entries?.length === 0 && <p className="text-xs text-slate-600">Nothing yet.</p>}
      <ol className="grid max-h-80 gap-1 overflow-y-auto">
        {entries?.map((e) => (
          <li key={e.id} className="flex items-start justify-between gap-2 rounded bg-slate-50 px-2 py-1 text-xs">
            <span className="min-w-0 break-words">
              <b title={e.email ?? undefined}>{who(e.email)}</b> {activityText(e)}
              <span className="block text-slate-600">{when(e.at)}</span>
            </span>
            {e.kind === 'save' && Number(e.details.version) > newest - KEPT_VERSIONS && (
              <button className="shrink-0 underline" onClick={() => void look(Number(e.details.version))} aria-label={`Look at version ${e.details.version}`}>
                Look
              </button>
            )}
          </li>
        ))}
      </ol>
      {more && (
        <button className="justify-self-start text-xs underline" onClick={() => void load(entries!.at(-1)!.id)}>
          Older
        </button>
      )}
      {shown && (
        <Suspense fallback={null}>
          <ReviewDialog
            title={`Version ${shown.version}`}
            before={shown.before && viewOfProject(shown.before)}
            after={viewOfProject(shown.doc)}
            beforeName={shown.before ? `version ${shown.version - 1}` : 'nothing (the first version kept)'}
            onClose={() => setShown(null)}
            floorAction={
              can(campus, 'editor')
                ? {
                    label: `Put this floor back to version ${shown.version}`,
                    run: (floorId) => {
                      onEdit(restoreFloor(doc, floorId, shown.doc));
                      setShown(null);
                    },
                  }
                : undefined
            }
          />
        </Suspense>
      )}
    </section>
  );
}
