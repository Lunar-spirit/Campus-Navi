// PublishPage.tsx — puts the map on phones, and back to an older version.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { exportMap, publishedBaseUrl, type StudioDoc } from '@campus-nav/core';
import * as cloud from '../state/storage';
import { refreshAccount } from './account';
import { publishProject } from './publishing';
import { getSession, setSession } from './session';
import { input, primary, when, type Run } from './ui';

export default function PublishPage({ doc, campus, run, onReview }: { doc: StudioDoc; campus: cloud.CloudCampus; run: Run; onReview: () => void }) {
  const [versions, setVersions] = useState<cloud.MapVersion[] | null>(null);
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState('');
  const result = useMemo(() => exportMap(doc), [doc]);
  const load = useCallback(() => void cloud.listVersions(campus.id).then(setVersions).catch(() => setVersions([])), [campus.id]);
  useEffect(load, [load]);

  const doPublish = () =>
    run(async () => {
      try {
        const version = await publishProject(campus, doc, { note: note.trim(), progress: setProgress });
        setSession({ sentVersion: getSession().baseVersion });
        setNote('');
        load();
        return `Published version ${version}, and checked: phones read it at ${cloud.liveManifestUrl(campus.id)} on their next visit.`;
      } finally {
        setProgress('');
      }
    });

  const doRollback = (v: number) =>
    run(async () => {
      if (!confirm(`Make version ${v} the map phones get?`)) return;
      await cloud.rollback(campus.id, v);
      load();
      await refreshAccount();
      return `Version ${v} is live again (checked). Phones switch on their next visit.`;
    });

  return (
    <section className="grid gap-2 rounded border border-slate-200 p-2" aria-label="Publish">
      <h3 className="font-semibold">Publish to phones</h3>
      {campus.requireReview ? (
        <p className="rounded bg-slate-50 p-2 text-xs text-slate-700">
          This campus only publishes approved reviews.{' '}
          <button className="font-semibold underline" onClick={onReview}>
            Go to Review
          </button>
        </p>
      ) : (
        <>
          <input className={input} placeholder="What changed? (optional)" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} aria-label="Publish note" />
          <button className={primary} disabled={!result.ok || !!progress} onClick={() => void doPublish()} title={result.ok ? '' : 'Fix the problems in Check first'}>
            {campus.studentData ? 'Publish map, look and timetables' : 'Publish map and look'}
          </button>
          {!result.ok && <p className="text-xs text-red-700">Publishing is blocked until the problems in “Check” are fixed.</p>}
        </>
      )}
      {progress && (
        <p className="text-xs text-slate-600" role="status">
          {progress}
        </p>
      )}
      <p className="break-all text-xs text-slate-600">
        Phones read: <code>{publishedBaseUrl(cloud.supabaseUrl, campus.id)}campus.json</code>
      </p>
      <h4 className="mt-1 text-xs font-semibold uppercase text-slate-600">Versions</h4>
      {versions === null && <p className="text-xs">Loading…</p>}
      {versions?.length === 0 && <p className="text-xs text-slate-600">Nothing published yet.</p>}
      <ul className="grid gap-1">
        {versions?.map((v) => (
          <li key={v.version} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2 py-1">
            <span className="min-w-0">
              <b>v{v.version}</b> <span className="text-xs text-slate-600">{when(v.publishedAt)}</span>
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
