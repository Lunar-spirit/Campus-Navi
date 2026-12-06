// useTheme — the current theme, re-rendering when the Design Studio preview changes it.
import { useSyncExternalStore } from 'react';
import type { Theme } from '@campus-nav/core';
import { subscribeTheme, theme } from '../data/floor';

export function useTheme(): Theme {
  return useSyncExternalStore(subscribeTheme, () => theme);
}
