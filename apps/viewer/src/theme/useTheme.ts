// useTheme — the current look: the campus theme (re-rendering when the Design Studio preview changes it)
// with this visitor's display choices (high contrast, text size) applied.
import { useSyncExternalStore } from 'react';
import type { Theme } from '@campus-nav/core';
import { subscribeTheme, theme } from '../data/floor';
import { getDisplay, lookFor, subscribeDisplay } from '../data/display';
import { PREVIEW } from '../preview';

/** The look as it should show now (the Studio's phone preview always shows the theme as designed). */
export function currentLook(): Theme {
  return PREVIEW ? theme : lookFor(theme, getDisplay());
}

const subscribe = (l: () => void) => {
  const a = subscribeTheme(l);
  const b = subscribeDisplay(l);
  return () => {
    a();
    b();
  };
};

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, currentLook);
}
