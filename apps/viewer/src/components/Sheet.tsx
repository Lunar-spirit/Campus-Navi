// Sheet.tsx — the bottom sheet frame every screen uses (the map measures its height), and the app's one set
// of button styles. Spacing and sizes come from the theme's density (--pad, --gap, --row, --action).
import { forwardRef, useRef, type ReactNode } from 'react';
import { setSheetOpen, useSheetOpen } from '../hooks/useSheetOpen';

const SWIPE_PX = 16;

/** The grip at the top. On sheets that can be small or full it is a button: tap, or swipe up / down. */
export function SheetHandle({ resizable }: { resizable?: boolean }) {
  const open = useSheetOpen();
  const from = useRef(0);
  const swiped = useRef(false);
  const grip = <span className="block h-1 w-10 rounded-full bg-[var(--ui-border)]" aria-hidden />;
  if (!resizable) return <div className="mx-auto mb-2 w-10 shrink-0" data-grip>{grip}</div>;
  return (
    <button
      type="button"
      className="relative mx-auto mb-2 grid w-24 shrink-0 touch-none place-items-center before:absolute before:-bottom-2 before:-top-9 before:w-full"
      aria-expanded={open}
      aria-label="More details"
      onPointerDown={(e) => {
        from.current = e.clientY;
        swiped.current = false;
      }}
      onPointerUp={(e) => {
        const dy = e.clientY - from.current;
        if (Math.abs(dy) < SWIPE_PX) return;
        swiped.current = true;
        setSheetOpen(dy < 0);
      }}
      onClick={() => {
        if (!swiped.current) setSheetOpen(!open);
        swiped.current = false;
      }}
      data-testid="sheet-handle"
    >
      {grip}
    </button>
  );
}

interface Props {
  children: ReactNode;
  label: string;
  tall?: boolean;
  search?: 'collapsed' | 'expanded';
  resizable?: boolean;
  floating?: boolean; // Immersive: a card over the map instead of a sheet from edge to edge
}

const Sheet = forwardRef<HTMLElement, Props>(function Sheet({ children, label, tall, search, resizable, floating }, ref) {
  return (
    <section
      ref={ref}
      aria-label={label}
      data-sheet
      data-search-sheet={search}
      className={`absolute z-[1000] flex flex-col overflow-y-auto overscroll-contain ${floating && search !== 'expanded' ? 'hud inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] rounded-[var(--ui-radius)] pb-[var(--pad)]' : 'inset-x-0 bottom-0 rounded-t-[var(--ui-radius)] bg-[var(--ui-sheet)] pb-[max(var(--pad),env(safe-area-inset-bottom))]'} px-[var(--pad)] pt-2 text-[var(--ui-text)] shadow-[var(--ui-shadow)] ${search === 'expanded' ? 'top-16' : tall ? 'sheet-tall' : 'sheet-low'}`}
    >
      <SheetHandle resizable={resizable && search !== 'expanded'} />
      {children}
    </section>
  );
});

export default Sheet;

const button = 'min-h-[var(--action)] rounded-[var(--ui-button-radius)] px-4 text-base font-semibold disabled:opacity-40';
export const primaryButton = `${button} bg-[var(--ui-primary)] text-[var(--ui-primary-text)] active:brightness-90`;
export const secondaryButton = `${button} border border-[var(--ui-border)] text-[var(--ui-text)] active:bg-[var(--ui-surface)]`;
export const iconButton = 'grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--ui-muted)] active:bg-[var(--ui-surface)]';
/** Small choices in a row: quick destinations, floors. */
export const chipButton = 'min-h-11 shrink-0 rounded-full border border-[var(--ui-border)] px-4 text-sm font-semibold active:bg-[var(--ui-surface)]';
