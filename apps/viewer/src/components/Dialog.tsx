// Dialog.tsx — a panel over the whole screen from the bottom (More, Display & accessibility): focus moves in,
// Escape, Done or a tap beside it closes it, and focus goes back.
import { useEffect, useRef, type ReactNode } from 'react';
import { primaryButton } from './Sheet';

export default function Dialog({ title, onClose, children, testId, focus }: { title: string; onClose: () => void; children: ReactNode; testId: string; focus?: () => HTMLElement | null }) {
  const dialog = useRef<HTMLElement>(null);
  const opener = useRef(document.activeElement);
  useEffect(() => {
    (focus?.() ?? dialog.current)?.focus();
    const back = opener.current as HTMLElement | null;
    return () => back?.focus?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[2500] flex items-end bg-[color-mix(in_srgb,var(--ui-text)_40%,transparent)]" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={dialog}
        tabIndex={-1}
        className="flex max-h-[90dvh] w-full flex-col rounded-t-[var(--ui-radius)] bg-[var(--ui-sheet)] pb-[max(var(--pad),env(safe-area-inset-bottom))] pt-[var(--pad)] text-[var(--ui-text)] shadow-[var(--ui-shadow)] outline-none"
        data-testid={testId}
      >
        <h2 className="shrink-0 px-[var(--pad)] pb-2 text-xl font-bold">{title}</h2>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[var(--pad)]">{children}</div>
        <div className="shrink-0 px-[var(--pad)] pt-[var(--pad)]">
          <button type="button" className={`${primaryButton} w-full`} onClick={onClose}>
            Done
          </button>
        </div>
      </section>
    </div>
  );
}
