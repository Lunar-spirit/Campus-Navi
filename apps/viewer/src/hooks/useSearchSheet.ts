// useSearchSheet.ts — a sheet with a search bar is either collapsed (its normal content) or expanded
// (search and results only, right down to the keyboard).
import { useCallback, useEffect, useRef, useState } from 'react';
import { keyboardOpen, subscribeKeyboard } from '../data/keyboard';
import { setSearchOpen } from '../data/searchState';

export function useSearchSheet() {
  const [expanded, setExpanded] = useState(false);
  const [browsing, setBrowsing] = useState(false); // live preview: looking through the results, the map above them
  const looking = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const setLooking = useCallback((on: boolean) => setBrowsing((looking.current = on)), []);
  const expand = useCallback(() => {
    setExpanded(true);
    setLooking(false);
  }, [setLooking]);
  /** The keyboard goes, the results stay. */
  const browse = useCallback(() => {
    if (looking.current) return;
    setLooking(true);
    inputRef.current?.blur();
  }, [setLooking]);
  const collapse = useCallback(() => {
    inputRef.current?.blur();
    setExpanded(false);
    setLooking(false);
  }, [setLooking]);
  useEffect(() => {
    setSearchOpen(expanded);
    return () => setSearchOpen(false);
  }, [expanded]);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-browsing', browsing);
    return () => document.documentElement.removeAttribute('data-browsing');
  }, [browsing]);

  useEffect(() => {
    if (!expanded) return;
    // The keyboard was closed (Android's back arrow leaves the cursor in the box), Escape, or a tap on the map.
    const stop = subscribeKeyboard(() => {
      if (!keyboardOpen() && !looking.current) collapse();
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

  return { expanded, expand, collapse, browse, inputRef };
}
export type SearchSheet = ReturnType<typeof useSearchSheet>;
