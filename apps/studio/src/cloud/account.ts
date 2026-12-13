// account.ts — who is signed in and which campuses they are on, shared by the map (floor locks) and the
// Online tab. The database client is loaded only when the Online tab is used or this project is linked to a campus.
import { useSyncExternalStore } from 'react';
import * as cloud from '../state/storage';
import { getSession, setSession } from './session';

export interface Account {
  user: cloud.CloudUser | null | undefined; // undefined: still connecting
  campuses: cloud.CloudCampus[];
  invites: cloud.MyInvite[];
  platformAdmin: boolean;
  error: string | null;
}

let state: Account = { user: undefined, campuses: [], invites: [], platformAdmin: false, error: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<Account>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

/** Reads the campuses and invites again (after a change of role, name, live version …). */
export async function refreshAccount(): Promise<void> {
  try {
    const [campuses, invites, platformAdmin] = await Promise.all([cloud.myCampuses(), cloud.myInvites(), cloud.isPlatformAdmin()]);
    set({ campuses, invites, platformAdmin, error: null });
    const { campusId } = getSession();
    if (campuses.length && !campuses.some((c) => c.id === campusId)) setSession({ campusId: campuses[0].id, baseVersion: 0, savedAt: null, sentVersion: null });
  } catch (e) {
    set({ error: (e as Error).message });
  }
}

let started = false;
/** Connects once; later sign-ins and sign-outs are followed. */
export function startAccount(): void {
  if (started || !cloud.cloudConfigured()) return;
  started = true;
  const signedIn = (user: cloud.CloudUser | null) => {
    if (state.user !== undefined && state.user?.id === user?.id) return;
    set(user ? { user } : { user, campuses: [], invites: [], platformAdmin: false });
    if (user) window.setTimeout(() => void refreshAccount()); // not inside the client's own callback (it would wait for itself)
  };
  void cloud.currentUser().then(signedIn, () => set({ user: null }));
  void cloud.onAuthChange(signedIn).catch(() => undefined);
}

export function useAccount(): Account {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
}
