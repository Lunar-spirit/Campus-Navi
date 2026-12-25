// ContextMenu.tsx — the right-click menu on the map.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Command } from './commands';

export default function ContextMenu({ x, y, title, commands, onClose }: { x: number; y: number; title: string; commands: Command[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect();
    setAt({ left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
    box.current!.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [x, y]);
  useEffect(() => {
    const away = (e: Event) => !box.current?.contains(e.target as Node) && onClose();
    window.addEventListener('mousedown', away, true);
    window.addEventListener('wheel', away, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', away, true);
      window.removeEventListener('wheel', away, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') return e.preventDefault(), onClose();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
  };
  return (
    <div ref={box} role="menu" aria-label={title} style={at} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()} className="fixed z-[2500] max-h-[90dvh] w-64 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-xl">
      <p className="truncate px-3 py-1 text-xs font-semibold text-slate-500">{title}</p>
      {commands.map((c, i) => (
        <button
          key={c.id}
          role="menuitem"
          disabled={c.off}
          onClick={() => (onClose(), c.run())}
          className={`flex w-full items-center justify-between gap-3 px-3 py-1 text-left hover:bg-indigo-50 focus:bg-indigo-50 focus:outline-none disabled:opacity-40 ${i && commands[i - 1].group !== c.group ? 'mt-1 border-t border-slate-100 pt-1.5' : ''}`}
        >
          {c.label}
          {c.keys && <span className="text-xs text-slate-400">{c.keys[0]}</span>}
        </button>
      ))}
    </div>
  );
}
