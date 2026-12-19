// events.ts — anonymous usage events ("a sticker was scanned", "nothing found for 'xerox'"). This file
// stays tiny: the queue (IndexedDB, batches, retries) loads on the first event, never on the first
// screen. Nothing is sent from the Studio preview, from the bundled sample, without Supabase, or when
// the browser asks sites not to track (Do Not Track / Global Privacy Control).
import type { UsageEvent } from '@campus-nav/core';
import { PREVIEW } from '../preview';
import { campus, mapSource } from './floor';
import { cloudConfigured } from './storage';

export type EventInput = Omit<UsageEvent, 'day'>;

const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
const optedOut = () => nav.doNotTrack === '1' || nav.globalPrivacyControl === true;
let queue: Promise<typeof import('./eventQueue')> | null = null;

/** Records one event (fire and forget). */
export function logEvent(e: EventInput): void {
  if (PREVIEW || !cloudConfigured() || mapSource === 'sample' || mapSource === 'missing' || optedOut()) return;
  const campusId = campus.manifest.campusId;
  queue ??= import('./eventQueue');
  void queue.then((q) => q.add(campusId, e)).catch(() => {});
}

/** Sends what earlier visits left queued (called once the app has started). */
export function flushEventsLater(): void {
  if (PREVIEW || !cloudConfigured() || optedOut() || !('indexedDB' in window)) return;
  const go = () => {
    queue ??= import('./eventQueue');
    void queue.then((q) => q.start()).catch(() => {});
  };
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 5000 });
  else setTimeout(go, 3000);
}
