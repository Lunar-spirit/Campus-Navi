// useTheme — the current look: the look picked for this campus (the campus look, a built-in or a custom
// one; see data/viewerTheme.ts) with this visitor's display choices (high contrast, text size) applied, as far
// as the campus shows those options.
// The Design Studio preview always shows the theme being designed.
import { useSyncExternalStore } from 'react';
import { viewerLook, withInstructionSize, type Theme } from '@campus-nav/core';
import { campus, subscribeTheme, theme } from '../data/floor';
import { lookFor, subscribeDisplay } from '../data/display';
import { getPickedTheme, getShownDisplay, subscribeViewerTheme } from '../data/viewerTheme';
import { getInterface, subscribeInterface } from '../data/viewerInterface';
import { PREVIEW } from '../preview';

/** The look picked for this campus, before the display choices. */
export function pickedLook(): Theme {
  return viewerLook(getPickedTheme().id, theme, campus.manifest.viewerThemes);
}

/** The look as it should show now. */
export function currentLook(): Theme {
  const size = getInterface().instructionText;
  return PREVIEW ? withInstructionSize(theme, size) : withInstructionSize(lookFor(pickedLook(), getShownDisplay(), theme), size);
}

export const subscribeLook = (l: () => void) => {
  const a = subscribeTheme(l);
  const b = subscribeDisplay(l);
  const c = subscribeViewerTheme(l);
  const d = subscribeInterface(l);
  return () => {
    a();
    b();
    c();
    d();
  };
};

export function useTheme(): Theme {
  return useSyncExternalStore(subscribeLook, currentLook);
}
