// Dialog.tsx — a small window over the Studio. Esc closes it (and does nothing else).
import { useEffect, type ReactNode } from 'react';

export default function Dialog({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[3000] grid place-items-center bg-slate-900/40" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`relative max-h-[90dvh] overflow-y-auto rounded-lg bg-white p-5 shadow-xl ${wide ? 'w-[min(760px,94vw)]' : 'w-[min(420px,92vw)]'}`}>
        <h2 className="mb-3 text-lg font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export const primaryButton = 'rounded bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40';
export const plainButton = 'rounded border border-slate-300 px-4 py-2 text-sm';

export interface Question {
  title: string;
  text: string;
  yes: string;
  danger?: boolean;
  run: () => void;
}

/** "Are you sure?", saying what will happen. */
export function ConfirmDialog({ ask, onClose }: { ask: Question; onClose: () => void }) {
  return (
    <Dialog title={ask.title} onClose={onClose}>
      <p className="mb-4 whitespace-pre-line text-sm text-slate-700">{ask.text}</p>
      <div className="flex gap-2">
        <button autoFocus className={ask.danger ? 'rounded bg-red-600 px-4 py-2 text-sm font-semibold text-white' : primaryButton} onClick={() => (onClose(), ask.run())}>
          {ask.yes}
        </button>
        <button className={plainButton} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
