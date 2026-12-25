// router.ts — the viewer's few screens, as real URLs (so links and refresh work):
//   /                      pick a destination (optionally ?from=<start>)
//   /q/:shortId            a scanned sticker: "you are here", pick a destination
//   /to/:roomId            a shared link: destination known, find out where you are
//   /nav?from=…&to=…       navigating (&tour=<id>&stop=<n>: stop n of a tour)
//   /tours, /tour/:id      guided tours (and today's event), and one tour's stops
//   /exits                 exits and safety equipment (shown only, never routed to)
//   /dev/info              what this build loads: campus id, manifest URL, map version and source, app build
//   /dev/record            record a real walk (motion sensors + taps) for Auto mode's replay tests
//   /survey                AR phones: walk and record real positions for the Studio
//   /test-qr (or /dev/qr)  test QR codes for this site: open the app, and printable stickers
//   /timetable             my section's classes today, with Navigate (no login)
//   /exam                  exam hall and seat lookup (when the campus turned it on)
//   /report?room=…         report wrong info (anonymous)
// Any of them may start with /c/<campus>/ (e.g. /c/city-college/q/a3f9): that college's map. Without it: the
// app's own campus, so links and stickers from before there were several keep working.
// After that may come /kiosk/ (a lobby screen, see data/campusLink.ts): the same screens in the Kiosk layout.
// A start is "qr:<shortId>" (a sticker) or a room id ("I'm at room 201").
import { useEffect, useState } from 'react';
import { splitCampusPath } from '@campus-nav/core';
import { KIOSK_LINK, LINK_PREFIX, withoutKiosk } from './data/campusLink';

export type Screen =
  | { name: 'home'; from: string | null }
  | { name: 'sticker'; shortId: string }
  | { name: 'to'; roomId: string }
  | { name: 'nav'; from: string; to: string; tour?: string; stop?: number }
  | { name: 'tours' }
  | { name: 'tour'; id: string; from: string | null }
  | { name: 'exits' }
  | { name: 'dev-qr' }
  | { name: 'dev-info' }
  | { name: 'dev-record' }
  | { name: 'survey' }
  | { name: 'timetable' }
  | { name: 'exam' }
  | { name: 'report'; room: string | null };

export function parseLocation(pathname: string, search: string): Screen {
  const params = new URLSearchParams(search);
  const parts = withoutKiosk(splitCampusPath(pathname).rest).replace(/\/+$/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'q' && parts[1]) return { name: 'sticker', shortId: parts[1].toLowerCase() };
  if (parts[0] === 'to' && parts[1]) return { name: 'to', roomId: parts[1] };
  if (parts[0] === 'nav' && params.get('from') && params.get('to')) {
    const tour = params.get('tour');
    const stop = Number(params.get('stop'));
    return { name: 'nav', from: params.get('from')!, to: params.get('to')!, ...(tour && Number.isInteger(stop) && stop >= 0 ? { tour, stop } : {}) };
  }
  if (parts[0] === 'tours') return { name: 'tours' };
  if (parts[0] === 'tour' && parts[1]) return { name: 'tour', id: parts[1], from: params.get('from') };
  if (parts[0] === 'exits') return { name: 'exits' };
  if ((parts[0] === 'dev' && parts[1] === 'qr') || parts[0] === 'test-qr') return { name: 'dev-qr' };
  if (parts[0] === 'dev' && parts[1] === 'info') return { name: 'dev-info' };
  if (parts[0] === 'dev' && parts[1] === 'record') return { name: 'dev-record' };
  if (parts[0] === 'survey') return { name: 'survey' };
  if (parts[0] === 'timetable') return { name: 'timetable' };
  if (parts[0] === 'exam') return { name: 'exam' };
  if (parts[0] === 'report') return { name: 'report', room: params.get('room') };
  return { name: 'home', from: params.get('from') };
}

/** The link to a screen, on the campus this page shows. */
export function pathFor(screen: Screen, prefix = LINK_PREFIX): string {
  return prefix + screenPath(screen);
}

function screenPath(screen: Screen): string {
  switch (screen.name) {
    case 'home':
      return screen.from ? `/?from=${encodeURIComponent(screen.from)}` : '/';
    case 'sticker':
      return `/q/${encodeURIComponent(screen.shortId)}`;
    case 'to':
      return `/to/${encodeURIComponent(screen.roomId)}`;
    case 'nav':
      return `/nav?from=${encodeURIComponent(screen.from)}&to=${encodeURIComponent(screen.to)}${screen.tour !== undefined && screen.stop !== undefined ? `&tour=${encodeURIComponent(screen.tour)}&stop=${screen.stop}` : ''}`;
    case 'tours':
      return '/tours';
    case 'tour':
      return `/tour/${encodeURIComponent(screen.id)}${screen.from ? `?from=${encodeURIComponent(screen.from)}` : ''}`;
    case 'exits':
      return '/exits';
    case 'dev-qr':
      return '/test-qr';
    case 'dev-info':
      return '/dev/info';
    case 'dev-record':
      return '/dev/record';
    case 'survey':
      return '/survey';
    case 'timetable':
      return '/timetable';
    case 'exam':
      return '/exam';
    case 'report':
      return screen.room ? `/report?room=${encodeURIComponent(screen.room)}` : '/report';
  }
}

/** The campus named in a scanned link (…/c/city-college/q/a3f9), or null. */
export function campusFromScan(text: string): string | null {
  const m = text.trim().match(/^https?:\/\/[^/]+(\/c\/[^?#]+)/i);
  return m ? splitCampusPath(m[1]).campus : null;
}

/** The sticker short ID inside a scanned QR text: a full link (…/q/a3f9) or just the ID. */
export function stickerIdFromScan(text: string): string | null {
  const trimmed = text.trim();
  const fromLink = trimmed.match(/\/q\/([A-Za-z0-9]{4,12})(?:[/?#]|$)/);
  if (fromLink) return fromLink[1].toLowerCase();
  return /^[A-Za-z0-9]{4,12}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function navigate(screen: Screen, replace = false): void {
  const url = pathFor(screen, KIOSK_LINK ? `${LINK_PREFIX}/kiosk` : LINK_PREFIX);
  if (replace) history.replaceState(null, '', url);
  else history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function useScreen(): Screen {
  const [screen, setScreen] = useState(() => parseLocation(location.pathname, location.search));
  useEffect(() => {
    const onPop = () => setScreen(parseLocation(location.pathname, location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return screen;
}
