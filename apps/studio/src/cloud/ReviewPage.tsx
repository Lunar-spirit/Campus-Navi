// ReviewPage.tsx — maps sent for review: look at the changes on the map, approve or ask for changes,
// and publish what was approved.
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { viewOfProject, type CampusView, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { publishProject } from './publishing';
import { setSession } from './session';
import { btn, can, input, primary, when, who, type Run } from './ui';

const ReviewDialog = lazy(() => import('../review/ReviewDialog'));

const STATUS: Record<cloud.Review['status'], [string, string]> = {
  open: ['Waiting for review', 'bg-amber-100 text-amber-900'],
  approved: ['Approved', 'bg-emerald-100 text-emerald-900'],
  changes: ['Changes asked', 'bg-red-100 text-red-900'],
  superseded: ['Replaced by a newer one', 'bg-slate-200 text-slate-700'],
  withdrawn: ['Withdrawn', 'bg-slate-200 text-slate-700'],
  published: ['Published', 'bg-indigo-100 text-indigo-900'],
};

export default function ReviewPage({ campus, run }: { campus: cloud.CloudCampus; run: Run }) {
  const [reviews, setReviews] = useState<cloud.Review[] | null>(null);
  const [open, setOpen] = useState<{ review: cloud.Review; doc: StudioDoc; live: CampusView | null } | null>(null);
  const [progress, setProgress] = useState('');
  const load = useCallback(() => cloud.listReviews(campus.id).then(setReviews, () => setReviews((r) => r ?? [])), [campus.id]);
  useEffect(() => {
    void load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);
  const publisher = can(campus, 'publisher');

  const look = (review: cloud.Review) =>
    run(async () => {
      const [doc, live] = await Promise.all([cloud.loadReviewDoc(review.id), campus.liveVersion ? cloud.loadLive(campus.id) : null]);
      setOpen({ review, doc, live });
    });
  const decide = async (approve: boolean, note: string) => {
    const { review } = open!;
    setOpen(null); // the result (or the refusal) is shown on this page
    await run(async () => (await cloud.decideReview(review.id, approve, note), approve ? `Version ${review.version} is approved. It can be published now.` : 'Sent back with your note.'));
    await load();
  };
  const publish = async (r: cloud.Review) => {
    await run(async () => {
      try {
        const version = await publishProject(campus, await cloud.loadReviewDoc(r.id), { note: r.note, reviewId: r.id, progress: setProgress });
        setSession({ sentVersion: r.version });
        return `Published version ${version}, and checked: phones read it on their next visit.`;
      } finally {
        setProgress('');
      }
    });
    await load();
  };

  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Reviews">
      <h3 className="font-semibold">Reviews</h3>
      <p className="text-xs text-slate-600">
        {publisher ? 'Look at what changed on the map, then approve it or ask for changes.' : 'Send your draft from the Draft page. A publisher or the owner checks it here.'}
        {campus.requireReview && ' This campus only publishes approved reviews.'}
      </p>
      {progress && (
        <p className="text-xs text-slate-600" role="status">
          {progress}
        </p>
      )}
      {!reviews && <p className="text-xs">Loading…</p>}
      {reviews?.length === 0 && <p className="text-xs text-slate-600">Nothing was sent for review yet.</p>}
      <ul className="grid gap-2">
        {reviews?.map((r) => (
          <li key={r.id} className="grid gap-1 rounded bg-slate-50 p-2" aria-label={`Version ${r.version}`}>
            <span className="flex flex-wrap items-center justify-between gap-2">
              <b>Version {r.version}</b>
              <span className={`rounded px-2 text-xs font-semibold ${STATUS[r.status][1]}`}>
                {STATUS[r.status][0]}
                {r.publishedVersion ? ` (v${r.publishedVersion})` : ''}
              </span>
            </span>
            <span className="text-xs text-slate-600" title={r.by ?? undefined}>
              {who(r.by)}, {when(r.at)}
            </span>
            {r.note && <span className="break-words">{r.note}</span>}
            {r.reviewedAt && (
              <span className="break-words text-xs text-slate-600">
                {who(r.reviewer)}: {r.reviewNote || (r.status === 'changes' ? 'asked for changes' : 'approved')}
              </span>
            )}
            <span className="flex flex-wrap gap-2">
              {r.hasDoc && (
                <button className={r.status === 'open' && publisher ? primary : btn} onClick={() => void look(r)}>
                  Look at the changes
                </button>
              )}
              {r.status === 'approved' && publisher && (
                <button className={primary} disabled={!!progress} onClick={() => void publish(r)}>
                  Publish this version
                </button>
              )}
              {r.status === 'open' && (r.mine || publisher) && (
                <button className="text-xs underline" onClick={() => void run(async () => (await cloud.withdrawReview(r.id), 'Withdrawn.')).then(load)}>
                  Withdraw
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {open && (
        <Suspense fallback={null}>
          <ReviewDialog
            title={`Review of version ${open.review.version} by ${who(open.review.by)}`}
            before={open.live}
            after={viewOfProject(open.doc)}
            beforeName={open.live ? `the map on phones now (version ${campus.liveVersion})` : 'nothing published yet'}
            note={open.review.note}
            onClose={() => setOpen(null)}
            footer={publisher && open.review.status === 'open' ? <Decision onDecide={decide} /> : undefined}
          />
        </Suspense>
      )}
    </section>
  );
}

function Decision({ onDecide }: { onDecide: (approve: boolean, note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const go = (approve: boolean) => void onDecide(approve, note.trim());
  return (
    <div className="grid gap-2">
      <textarea className={input} rows={2} placeholder="Note for the person who sent it" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} aria-label="Your note" />
      <div className="flex gap-2">
        <button className={primary} onClick={() => go(true)}>
          Approve
        </button>
        <button className={btn} disabled={!note.trim()} onClick={() => go(false)} title={note.trim() ? undefined : 'Write what should change first'}>
          Ask for changes
        </button>
      </div>
    </div>
  );
}
