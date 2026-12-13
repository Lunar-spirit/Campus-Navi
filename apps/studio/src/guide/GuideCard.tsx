// GuideCard.tsx — a card under the tools that says what to do next, why and how, with every step
// one click away. The steps come from the project itself (checklist.ts) or the practice floor (practice.ts).
import { useState } from 'react';

export interface CardStep {
  id: string;
  title: string;
  why?: string;
  how: string;
  done: boolean;
  optional?: boolean;
  progress?: string;
  action?: { label: string; run: () => void };
}

interface Props {
  title: string;
  steps: CardStep[];
  open: boolean;
  onOpen: (open: boolean) => void;
  finished: React.ReactNode; // shown when everything is done
  footer?: React.ReactNode;
}

export default function GuideCard({ title, steps, open, onOpen, finished, footer }: Props) {
  const [picked, setPicked] = useState<string | null>(null); // a step opened by hand, until it is done or closed
  const next = steps.find((s) => !s.done && !s.optional) ?? null;
  const shown = steps.find((s) => s.id === picked && !s.done) ?? next;
  const needed = steps.filter((s) => !s.optional || s.done);
  const count = `${needed.filter((s) => s.done).length} of ${needed.length}`;
  if (!open)
    return (
      <button className="rounded bg-indigo-50 px-3 py-2 text-left text-sm font-semibold text-indigo-800 hover:bg-indigo-100" onClick={() => onOpen(true)}>
        {title}
        <span className="block text-xs font-normal">{count} done</span>
      </button>
    );
  return (
    <section className="grid min-h-0 content-start gap-3 overflow-y-auto border-t border-slate-200 px-1 pt-3 text-sm" aria-label={title}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="font-bold">{title}</h2>
        <span className="flex items-center gap-2 text-xs text-slate-600">
          {count}
          <button className="rounded px-1.5 py-0.5 text-base leading-none hover:bg-slate-100" onClick={() => onOpen(false)} aria-label={`Hide ${title}`}>
            –
          </button>
        </span>
      </header>
      <ol className="grid gap-0.5">
        {steps.map((s) => (
          <li key={s.id}>
            <button
              className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-slate-100 ${s === shown ? 'font-semibold' : ''} ${s.done ? 'text-slate-600' : ''}`}
              aria-current={s === shown ? 'step' : undefined}
              disabled={s.done}
              onClick={() => setPicked(s.id)}
            >
              <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-xs ${s.done ? 'border-emerald-700 bg-emerald-700 text-white' : s === shown ? 'border-indigo-600 text-indigo-700' : 'border-slate-300'}`} aria-hidden>
                {s.done ? '✓' : ''}
              </span>
              <span className="min-w-0 flex-1">
                {s.title}
                {s.done && <span className="sr-only"> (done)</span>}
              </span>
              {(s.progress || (s.optional && !s.done)) && <span className="shrink-0 text-xs font-normal text-slate-600">{s.progress ?? 'if you have them'}</span>}
            </button>
            {s === shown && (
              <div className="mb-1 ml-7 grid gap-2 rounded bg-indigo-50 p-2">
                <p>{s.how}</p>
                {s.why && <p className="text-xs text-slate-600">{s.why}</p>}
                {s.action && (
                  <button className="justify-self-start rounded bg-indigo-600 px-3 py-1 font-semibold text-white hover:bg-indigo-700" onClick={s.action.run}>
                    {s.action.label}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {!next && <div className="rounded bg-emerald-50 p-2 text-emerald-900">{finished}</div>}
      {footer}
    </section>
  );
}
