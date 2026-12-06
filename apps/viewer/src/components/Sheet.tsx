// Sheet.tsx — the bottom sheet frame every screen uses (the map measures its height).
import { forwardRef, type ReactNode } from 'react';

const Sheet = forwardRef<HTMLElement, { children: ReactNode; label: string; tall?: boolean }>(function Sheet({ children, label, tall }, ref) {
  return (
    <section
      ref={ref}
      aria-label={label}
      className={`absolute inset-x-0 bottom-0 z-[1000] flex flex-col rounded-t-[var(--ui-radius)] bg-[var(--ui-sheet)] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 text-[var(--ui-text)] shadow-[var(--ui-shadow)] ${tall ? 'max-h-[72dvh]' : 'max-h-[60dvh]'}`}
    >
      <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-[var(--ui-border)]" aria-hidden />
      {children}
    </section>
  );
});

export default Sheet;

export const primaryButton =
  'min-h-12 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary)] px-4 font-semibold text-[var(--ui-primary-text)] active:brightness-90 disabled:opacity-40';
export const secondaryButton =
  'min-h-12 rounded-[var(--ui-button-radius)] border border-[var(--ui-border)] px-4 font-semibold text-[var(--ui-text)] active:bg-[var(--ui-surface)] disabled:opacity-40';
export const iconButton =
  'grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--ui-muted)] active:bg-[var(--ui-surface)]';
