// previewChannel.ts — sends theme changes to the phone preview the moment a control changes, before
// the Studio itself re-renders, so the preview follows every drag instantly.
import { useSyncExternalStore } from 'react';
import type { LayoutId, Theme, ViewerInterface } from '@campus-nav/core';

let target: { win: Window; origin: string } | null = null;
let lastSent: Theme | null = null;

export function connectPreview(win: Window, origin: string): void {
  target = { win, origin };
  lastSent = null;
}

export function disconnectPreview(win: Window | null | undefined): void {
  if (target?.win === win) target = null;
}

/** Sends the theme if a preview is connected and it hasn't had this exact theme yet. */
export function sendThemeToPreview(theme: Theme): void {
  if (!target || theme === lastSent) return;
  lastSent = theme;
  target.win.postMessage({ type: 'campus-nav:theme', theme }, target.origin);
  if (import.meta.env.DEV) Object.assign(window, { __previewSentAt: Date.now() }); // for automated checks
}

/** The layout being looked at in the preview; null = the one phones get. */
let shownLayout: LayoutId | null = null;
const watchers = new Set<() => void>();
export function setPreviewLayout(id: LayoutId | null): void {
  shownLayout = id;
  watchers.forEach((w) => w());
}
export const usePreviewLayout = (): LayoutId | null =>
  useSyncExternalStore(
    (w) => {
      watchers.add(w);
      return () => watchers.delete(w);
    },
    () => shownLayout,
  );

/** Sends the Interface settings (null = never set: the standard interface). */
export function sendInterfaceToPreview(settings: ViewerInterface | null): void {
  target?.win.postMessage({ type: 'campus-nav:interface', settings, layout: shownLayout }, target.origin);
}
