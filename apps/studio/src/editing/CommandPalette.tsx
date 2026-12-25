// CommandPalette.tsx — Ctrl+K: type what you want to do. Also the sheet of keyboard shortcuts (?).
import { useEffect, useRef, useState } from 'react';
import Dialog from '../components/Dialog';
import { MOUSE_HELP, searchCommands, type Command } from './commands';

const Keys = ({ keys }: { keys?: string[] }) => (keys?.length ? <kbd className="whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{keys[0]}</kbd> : null);

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const found = searchCommands(commands, query);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    void list.current?.children[at]?.scrollIntoView({ block: 'nearest' }); // newer browsers return a promise
  }, [at]);
  const run = (c?: Command) => {
    if (!c || c.off) return;
    onClose();
    c.run();
  };
  return (
    <div className="fixed inset-0 z-[3000] bg-slate-900/30" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="All actions" className="mx-auto mt-[12vh] w-[min(560px,92vw)] overflow-hidden rounded-xl bg-white shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="command-list"
          aria-activedescendant={found[at] && `command-${found[at].id}`}
          aria-label="Search actions"
          placeholder="What do you want to do?"
          className="w-full border-b border-slate-200 px-4 py-3 text-base outline-none"
          value={query}
          onChange={(e) => (setQuery(e.target.value), setAt(0))}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape' || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) (e.preventDefault(), onClose());
            else if (e.key === 'ArrowDown') (e.preventDefault(), setAt(Math.min(at + 1, found.length - 1)));
            else if (e.key === 'ArrowUp') (e.preventDefault(), setAt(Math.max(at - 1, 0)));
            else if (e.key === 'Enter') (e.preventDefault(), run(found[at]));
          }}
        />
        <ul id="command-list" role="listbox" aria-label="Actions" ref={list} className="max-h-[50vh] overflow-y-auto py-1">
          {found.map((c, i) => (
            <li key={c.id} id={`command-${c.id}`} role="option" aria-selected={i === at} aria-disabled={c.off} onMouseMove={() => i !== at && setAt(i)} onClick={() => run(c)} className={`flex cursor-pointer items-center gap-3 px-4 py-1.5 text-sm ${i === at ? 'bg-indigo-50' : ''} ${c.off ? 'opacity-40' : ''}`}>
              <span className="w-20 shrink-0 text-xs text-slate-500">{c.group}</span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <Keys keys={c.keys} />
            </li>
          ))}
          {!found.length && <li className="px-4 py-3 text-sm text-slate-500">Nothing is called that.</li>}
        </ul>
      </div>
    </div>
  );
}

export function ShortcutSheet({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const groups = [...new Set(commands.map((c) => c.group))].map((g) => ({ g, list: commands.filter((c) => c.group === g && c.keys?.length) })).filter((x) => x.list.length);
  return (
    <Dialog title="Keyboard and mouse" onClose={onClose} wide>
      <button autoFocus className="absolute right-5 top-4 rounded border border-slate-300 px-3 py-1 text-sm" onClick={onClose}>
        Close
      </button>
      <div className="columns-2 gap-8 text-sm">
        <section className="mb-4 break-inside-avoid">
          <h3 className="mb-1 font-semibold">On the map</h3>
          <dl>
            {MOUSE_HELP.map(([k, what]) => (
              <div key={k} className="border-b border-slate-100 py-1">
                <dt className="text-xs font-semibold text-slate-600">{k}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
        {groups.map(({ g, list }) => (
          <section key={g} className="mb-4 break-inside-avoid">
            <h3 className="mb-1 font-semibold">{g}</h3>
            <ul>
              {list.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 border-b border-slate-100 py-1">
                  {c.label}
                  <span className="flex shrink-0 gap-1">
                    {c.keys!.map((k) => (
                      <Keys key={k} keys={[k]} />
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
