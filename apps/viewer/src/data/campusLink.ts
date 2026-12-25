// campusLink.ts — which campus this page is for. A link may name one (/c/<campus>/q/a3f9); links without
// a name, such as stickers printed before there were several colleges, mean the app's own campus
// (VITE_CAMPUS_ID). Moving to another campus is always a full page load, so nothing of one campus's map,
// recents or favourites can end up on another's.
import { campusPath, splitCampusPath } from '@campus-nav/core';

const OWN = (import.meta.env.VITE_CAMPUS_ID as string | undefined)?.trim() || null;
const path = typeof location === 'undefined' ? '/' : location.pathname;

/** The campus named in the link, or null (the app's own campus). */
export const LINK_CAMPUS = splitCampusPath(path).campus;
/** The campus shown, when it is known before its map is loaded. */
export const CAMPUS_ID = LINK_CAMPUS ?? OWN;
/** Put in front of every link made by this page, so it stays on this campus. */
export const LINK_PREFIX = LINK_CAMPUS ? campusPath(LINK_CAMPUS) : '';

/**
 * The Kiosk link (/kiosk/…, after the campus): a lobby screen. It stays on the kiosk on every screen, and its own
 * place, given once as ?from=qr:<sticker>, is where every route starts.
 */
const rest = splitCampusPath(path).rest;
export const KIOSK_LINK = /^\/kiosk(\/|$)/.test(rest);
export const withoutKiosk = (p: string): string => p.replace(/^\/kiosk(?=\/|$)/, '') || '/';
export const KIOSK_FROM: string | null = KIOSK_LINK ? (/^\/kiosk\/q\/([A-Za-z0-9]+)/.exec(rest)?.[1].replace(/^/, 'qr:') ?? new URLSearchParams(location.search).get('from')) : null;

/** A storage key for things that belong to one campus (recents, favourites, my section). */
export const campusKey = (key: string): string => (LINK_CAMPUS && LINK_CAMPUS !== OWN ? `${key}:${LINK_CAMPUS}` : key);

/** Opens a sticker of another campus. */
export const openOnCampus = (campus: string, shortId: string): void => location.replace(`${campusPath(campus)}/q/${encodeURIComponent(shortId)}`);

const LAST_KEY = 'campus-nav:last-campus';
/**
 * The installed app always starts at "/". Someone who installed it from another campus's link is taken
 * back to that campus. Returns true when the page is about to change.
 */
export function reopenLastCampus(): boolean {
  try {
    const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    const last = localStorage.getItem(LAST_KEY);
    if (installed && path === '/' && !location.search && history.length <= 1 && last && splitCampusPath(`${campusPath(last)}/`).campus) {
      location.replace(`${campusPath(last)}/`);
      return true;
    }
    if (LINK_CAMPUS) localStorage.setItem(LAST_KEY, LINK_CAMPUS);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    /* storage blocked */
  }
  return false;
}
