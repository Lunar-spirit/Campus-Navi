// ReviewDialog.tsx — two versions of a campus side by side in one map: the list of every change on the
// left, the floor with the changes marked on the right. Used for reviews and for the change history.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { diffCampus, type CampusView, type Change, type DiffItem } from '@campus-nav/core';
import ReviewMap, { CHANGE_COLOR, CHANGE_SIGN, type ReviewView } from './ReviewMap';
import { btn } from '../cloud/ui';

interface Props {
  title: string;
  before: CampusView | null;
  after: CampusView;
  beforeName: string; // "version 3"
  note?: string;
  footer?: ReactNode; // approve / ask for changes
  floorAction?: { label: string; run: (floorId: string) => void };
  onClose: () => void;
}

const KINDS: Record<DiffItem['kind'], string> = {
  room: 'Rooms',
  door: 'Doors',
  path: 'Paths',
  place: 'Stairs, lifts and entrances',
  landmark: 'Landmarks',
  sticker: 'QR stickers',
  decor: 'Decoration',
  wall: 'Walls',
};
const WORD: Record<Change, string> = { added: 'Added', changed: 'Changed', removed: 'Removed' };
const VIEWS: Array<[ReviewView, string]> = [
  ['both', 'Changes'],
  ['before', 'Before'],
  ['after', 'After'],
];

export function Sign({ change }: { change: Change }) {
  return (
    <span className="inline-grid h-5 w-5 shrink-0 place-items-center rounded-full text-sm font-bold text-white" style={{ background: CHANGE_COLOR[change] }} title={WORD[change]}>
      <span aria-hidden>{CHANGE_SIGN[change]}</span>
      <span className="sr-only">{WORD[change]}</span>
    </span>
  );
}

export default function ReviewDialog({ title, before, after, beforeName, note, footer, floorAction, onClose }: Props) {
  const diff = useMemo(() => diffCampus(before, after), [before, after]);
  const [floorId, setFloorId] = useState<string | null>(diff.floors[0]?.floorId ?? null);
  const [view, setView] = useState<ReviewView>('both');
  const [selected, setSelected] = useState<string | null>(null);
  const floor = diff.floors.find((f) => f.floorId === floorId) ?? null;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (!(e.target instanceof HTMLTextAreaElement)) e.stopPropagation(); // the drawing underneath doesn't get shortcuts
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const pick = (key: string) => {
    setSelected(key);
    list.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const counts = (items: DiffItem[]) => (['added', 'changed', 'removed'] as const).map((c) => [c, items.filter((i) => i.change === c).length] as const).filter(([, n]) => n);

  return (
    <div className="fixed inset-0 z-[4000] grid grid-cols-[380px_1fr] bg-white" role="dialog" aria-modal="true" aria-label={title}>
      <aside className="grid min-h-0 grid-rows-[auto_1fr_auto] border-r border-slate-200 text-sm">
        <header className="grid gap-1 border-b border-slate-200 p-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-lg font-bold">{title}</h2>
            <button autoFocus className={btn} onClick={onClose}>
              Close
            </button>
          </div>
          <p className="text-slate-600">Compared with {beforeName}</p>
          {note && <p className="rounded bg-slate-50 p-2">“{note}”</p>}
        </header>
        <div ref={list} className="grid min-h-0 content-start gap-4 overflow-y-auto p-4">
          {!diff.total && <p>Nothing is different.</p>}
          {diff.campus.length > 0 && (
            <section>
              <h3 className="font-semibold">Whole campus</h3>
              <ul className="ml-4 list-disc">
                {diff.campus.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
          )}
          {diff.floors.length > 0 && (
            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Floors">
              {diff.floors.map((f) => (
                <button
                  key={f.floorId}
                  role="tab"
                  aria-selected={f.floorId === floorId}
                  onClick={() => (setFloorId(f.floorId), setSelected(null))}
                  className={`rounded px-2 py-1 ${f.floorId === floorId ? 'bg-indigo-600 font-semibold text-white' : f.items.length ? 'bg-slate-100 hover:bg-slate-200' : 'bg-slate-50 text-slate-600 hover:bg-slate-100'}`}
                >
                  {f.name} {f.items.length > 0 && `(${f.items.length})`}
                </button>
              ))}
            </div>
          )}
          {floor && (
            <section className="grid gap-2" aria-label={`Changes on ${floor.name}`}>
              <p className="flex flex-wrap items-center gap-3">
                {floor.change === 'added' && <b>New floor</b>}
                {floor.change === 'removed' && <b>Floor removed</b>}
                {floor.change === 'same' && <span className="text-slate-600">No changes on this floor.</span>}
                {counts(floor.items).map(([c, n]) => (
                  <span key={c} className="flex items-center gap-1">
                    <Sign change={c} /> {n} {c}
                  </span>
                ))}
              </p>
              {(Object.keys(KINDS) as Array<DiffItem['kind']>).map((kind) => {
                const items = floor.items.filter((i) => i.kind === kind);
                return (
                  items.length > 0 && (
                    <details key={kind} open={items.length <= 12 || items.some((i) => i.key === selected)}>
                      <summary className="cursor-pointer font-semibold">
                        {KINDS[kind]} ({items.length})
                      </summary>
                      <ul className="mt-1 grid gap-1">
                        {items.map((i) => (
                          <li key={i.key}>
                            <button data-key={i.key} aria-pressed={i.key === selected} onClick={() => setSelected(i.key)} className={`flex w-full items-start gap-2 rounded px-2 py-1 text-left hover:bg-slate-100 ${i.key === selected ? 'bg-indigo-50 ring-1 ring-indigo-300' : ''}`}>
                              <Sign change={i.change} />
                              <span className="min-w-0 break-words">
                                {i.label}
                                {i.details.length > 0 && <span className="block text-xs text-slate-600">{i.details.join(' · ')}</span>}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )
                );
              })}
              {floorAction && floor.after && (
                <button className={`${btn} justify-self-start`} onClick={() => confirm(`${floorAction.label}? What is drawn on it now is replaced (undo works).`) && floorAction.run(floor.floorId)}>
                  {floorAction.label}
                </button>
              )}
            </section>
          )}
        </div>
        {footer && <footer className="border-t border-slate-200 p-4">{footer}</footer>}
      </aside>
      <main className="relative min-h-0">
        {floor && <ReviewMap before={floor.before} after={floor.after} items={floor.items} view={view} selected={selected} onSelect={pick} />}
        <div className="absolute right-4 top-4 z-[1000] flex rounded-lg bg-white p-1 shadow" role="group" aria-label="Show">
          {VIEWS.map(([id, label]) => (
            <button key={id} aria-pressed={view === id} disabled={!before && id === 'before'} onClick={() => setView(id)} className={`rounded px-3 py-1 text-sm disabled:opacity-40 ${view === id ? 'bg-indigo-600 font-semibold text-white' : 'text-slate-700'}`}>
              {label}
            </button>
          ))}
        </div>
      </main>
    </div>
  );
}
