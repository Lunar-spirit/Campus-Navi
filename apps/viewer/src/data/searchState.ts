// searchState.ts — what the search is doing, for the map behind it: open or not, and the result to show (the
// live search preview: the row at the top while scrolling, or the one with the focus).
import { useSyncExternalStore } from 'react';

export interface SearchState {
  open: boolean;
  roomId: string | null;
}
let state: SearchState = { open: false, roomId: null };
const listeners = new Set<() => void>();
function set(next: SearchState): void {
  if (next.open === state.open && next.roomId === state.roomId) return;
  state = next;
  listeners.forEach((l) => l());
}
export const setSearchOpen = (open: boolean): void => set(open ? { ...state, open } : { open, roomId: null });
export const previewRoom = (roomId: string | null): void => set({ ...state, roomId: state.open ? roomId : null });

export const useSearchState = (): SearchState =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
