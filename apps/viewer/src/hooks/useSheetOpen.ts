// useSheetOpen.ts — whether the bottom sheet shows everything (medium) or only the essentials (small). It starts
// as the campus set it; tapping or swiping the handle changes it until the page is closed.
import { useSyncExternalStore } from 'react';
import { getInterface, subscribeInterface } from '../data/viewerInterface';

let byHand: boolean | null = null;
let startedFrom = getInterface().sheetStart;
const listeners = new Set<() => void>();
const open = () => byHand ?? getInterface().sheetStart === 'medium';

export function setSheetOpen(next: boolean): void {
  byHand = next;
  listeners.forEach((l) => l());
}
export function useSheetOpen(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    const stop = subscribeInterface(() => {
      if (getInterface().sheetStart !== startedFrom) {
        startedFrom = getInterface().sheetStart;
        byHand = null; // the campus changed it (or the Studio is trying it out)
      }
      l();
    });
    return () => {
      listeners.delete(l);
      stop();
    };
  }, open);
}
