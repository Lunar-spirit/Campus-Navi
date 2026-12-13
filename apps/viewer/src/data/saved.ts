// saved.ts — recent destinations and favourites, kept on the phone (localStorage).
// Storage can be blocked (private mode): every access is wrapped so the app keeps working.

import { campusKey } from './campusLink';

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const RECENTS_KEY = campusKey('campus-nav:recents');
const FAVOURITES_KEY = campusKey('campus-nav:favourites');
export const MAX_RECENTS = 5;

function read(store: KeyValueStore | undefined, key: string): string[] {
  try {
    const v = JSON.parse(store?.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function write(store: KeyValueStore | undefined, key: string, ids: string[]): void {
  try {
    store?.setItem(key, JSON.stringify(ids));
  } catch {
    /* storage full or blocked: not remembered */
  }
}

const defaultStore = (): KeyValueStore | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

export function loadRecents(store = defaultStore()): string[] {
  return read(store, RECENTS_KEY);
}

/** Puts a destination at the front of the recents (no duplicates, at most MAX_RECENTS). */
export function addRecent(roomId: string, store = defaultStore()): string[] {
  const next = [roomId, ...read(store, RECENTS_KEY).filter((id) => id !== roomId)].slice(0, MAX_RECENTS);
  write(store, RECENTS_KEY, next);
  return next;
}

export function loadFavourites(store = defaultStore()): string[] {
  return read(store, FAVOURITES_KEY);
}

export function toggleFavourite(roomId: string, store = defaultStore()): string[] {
  const current = read(store, FAVOURITES_KEY);
  const next = current.includes(roomId) ? current.filter((id) => id !== roomId) : [...current, roomId];
  write(store, FAVOURITES_KEY, next);
  return next;
}
