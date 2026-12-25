// useSearchSheet.ts — a sheet with a search bar is either collapsed (its normal content) or expanded
// (search and results only, right down to the keyboard).
import { useCallback, useEffect, useRef, useState } from 'react';
import { keyboardOpen, subscribeKeyboard } from '../data/keyboard';

export function useSearchSheet() {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const expand = useCallback(() => setExpanded(true), []);
  const collapse = useCallback(() => {
    inputRef.current?.blur();
    setExpanded(false);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    // The keyboard was closed (Android's back arrow leaves the cursor in the box), Escape, or a tap on the map.
    const stop = subscribeKeyboard(() => {
      if (!keyboardOpen()) collapse();
    });
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('[data-search-sheet]')) collapse();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') collapse();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      stop();
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [expanded, collapse]);

  return { expanded, expand, collapse, inputRef };
}
export type SearchSheet = ReturnType<typeof useSearchSheet>;
