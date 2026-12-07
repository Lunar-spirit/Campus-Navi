// session.ts — what the Online tab remembers between visits: the campus chosen and the draft version
// this computer's copy is based on (for the conflict check). Kept outside React so switching tabs
// doesn't lose it.
import { useSyncExternalStore } from 'react';

export interface CloudSession {
  campusId: string | null;
  baseVersion: number; // cloud draft version the local copy started from (0 = none yet)
  savedAt: string | null; // last successful cloud save (ISO time)
}

const KEY = 'campus-studio:cloud';
let state: CloudSession = read();
const listeners = new Set<() => void>();

function read(): CloudSession {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<CloudSession> | null;
    return { campusId: v?.campusId ?? null, baseVersion: v?.baseVersion ?? 0, savedAt: v?.savedAt ?? null };
  } catch {
    return { campusId: null, baseVersion: 0, savedAt: null };
  }
}

export function setSession(patch: Partial<CloudSession>): void {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage blocked */
  }
  listeners.forEach((l) => l());
}

export function useSession(): CloudSession {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
}
