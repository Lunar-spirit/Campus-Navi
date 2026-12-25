// index.ts — loads the layout in use (each is its own small file; the other is only downloaded when chosen).
import { useEffect, useState } from 'react';
import type { LayoutId } from '@campus-nav/core';
import type { LayoutModule } from './types';

const loaders: Record<LayoutId, () => Promise<{ default: LayoutModule }>> = {
  classic: () => import('./classic'),
  minimal: () => import('./minimal'),
  dashboard: () => import('./dashboard'),
  immersive: () => import('./immersive'),
  kiosk: () => import('./kiosk'),
};
const loaded: Partial<Record<LayoutId, LayoutModule>> = {};
let last: LayoutModule | null = null;

export async function loadLayout(id: LayoutId): Promise<void> {
  loaded[id] ??= (await loaders[id]()).default;
}

/** The layout's module; while another one downloads, the one shown before stays (offline and never saved: for good). */
export function useLayout(id: LayoutId): LayoutModule | null {
  const [, ready] = useState(0);
  useEffect(() => {
    let alive = true;
    if (!loaded[id])
      loadLayout(id).then(
        () => alive && ready((n) => n + 1),
        () => (id === 'classic' ? undefined : loadLayout('classic').then(() => alive && ready((n) => n + 1), () => undefined)),
      );
    return () => {
      alive = false;
    };
  }, [id]);
  return (last = loaded[id] ?? last ?? loaded.classic ?? null);
}
