// ui.ts — shared class names and the role check for the Online tab.
import type { CloudCampus, Role } from '../state/storage';

export const btn = 'rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-40';
export const primary = 'rounded bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-40';
export const input = 'w-full rounded border border-slate-300 px-2 py-1.5 text-sm';
const rank: Record<Role, number> = { viewer: 1, editor: 2, publisher: 3, owner: 4 };
/** Hides buttons the role can't use (the database enforces it anyway). */
export const can = (c: CloudCampus | undefined, role: Role) => !!c && rank[c.role] >= rank[role];
/** Runs an action and shows its result or error at the top of the Online tab. True when it worked. */
export type Run = (what: () => Promise<string | void>) => Promise<boolean>;
/** "10:42" today, else "12 Dec, 10:42" */
export const when = (iso: string) => {
  const d = new Date(iso);
  const time = { hour: '2-digit', minute: '2-digit' } as const;
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(undefined, time) : d.toLocaleString(undefined, { day: 'numeric', month: 'short', ...time });
};
/** "maya" for maya@college.edu (the full address is in the tooltip). */
export const who = (email: string | null | undefined) => email?.split('@')[0] ?? 'someone';
