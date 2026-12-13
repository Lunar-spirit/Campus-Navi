import { describe, it, expect } from 'vitest';
import { campusFromScan, parseLocation, pathFor, stickerIdFromScan, type Screen } from './router';
import { mapsBase, mapsConfigured } from './data/mapsBase';
import { MAX_RECENTS, addRecent, loadFavourites, loadRecents, toggleFavourite, type KeyValueStore } from './data/saved';

describe('router', () => {
  it('parses every screen', () => {
    expect(parseLocation('/', '')).toEqual({ name: 'home', from: null });
    expect(parseLocation('/', '?from=qr%3Aa3f9')).toEqual({ name: 'home', from: 'qr:a3f9' });
    expect(parseLocation('/q/A3F9', '')).toEqual({ name: 'sticker', shortId: 'a3f9' });
    expect(parseLocation('/q/a3f9/', '')).toEqual({ name: 'sticker', shortId: 'a3f9' });
    expect(parseLocation('/to/B1-F2-R214', '')).toEqual({ name: 'to', roomId: 'B1-F2-R214' });
    expect(parseLocation('/nav', '?from=qr:a3f9&to=B1-F2-R214')).toEqual({ name: 'nav', from: 'qr:a3f9', to: 'B1-F2-R214' });
    expect(parseLocation('/dev/qr', '')).toEqual({ name: 'dev-qr' });
    expect(parseLocation('/test-qr', '')).toEqual({ name: 'dev-qr' });
    expect(parseLocation('/dev/info', '')).toEqual({ name: 'dev-info' });
    expect(parseLocation('/dev/record', '')).toEqual({ name: 'dev-record' });
    expect(parseLocation('/survey', '')).toEqual({ name: 'survey' });
    expect(pathFor({ name: 'survey' })).toBe('/survey');
    expect(parseLocation('/timetable', '')).toEqual({ name: 'timetable' });
    expect(parseLocation('/exam/', '')).toEqual({ name: 'exam' });
    expect(parseLocation('/report', '?room=B1-F2-R214')).toEqual({ name: 'report', room: 'B1-F2-R214' });
    expect(pathFor({ name: 'report', room: 'B1-F2-R214' })).toBe('/report?room=B1-F2-R214');
    expect(pathFor({ name: 'report', room: null })).toBe('/report');
  });

  it('every screen also works on a college’s own address, and links stay there', () => {
    const screens: Screen[] = [{ name: 'home', from: null }, { name: 'sticker', shortId: 'a3f9' }, { name: 'to', roomId: 'B1-F2-R214' }, { name: 'nav', from: 'qr:a3f9', to: 'B1-F2-R214' }, { name: 'dev-info' }];
    for (const s of screens) {
      const url = new URL(pathFor(s, '/c/city-college'), 'https://x');
      expect(url.pathname.startsWith('/c/city-college/')).toBe(true);
      expect(parseLocation(url.pathname, url.search)).toEqual(s);
    }
    expect(parseLocation('/c/city-college', '')).toEqual({ name: 'home', from: null });
    expect(pathFor({ name: 'sticker', shortId: 'a3f9' })).toBe('/q/a3f9'); // no college in the address: the app's own one, as before
  });

  it('a scanned link names its college, when it has one', () => {
    expect(campusFromScan('https://nav.example.org/c/hill-college/q/k7m2')).toBe('hill-college');
    expect(stickerIdFromScan('https://nav.example.org/c/hill-college/q/k7m2')).toBe('k7m2');
    expect(campusFromScan('https://nav.example.org/q/k7m2')).toBeNull();
    expect(campusFromScan('k7m2')).toBeNull();
  });

  it('a college in the address reads that college’s published folder, whatever the app’s own maps are', () => {
    const sb = { url: 'https://abc.supabase.co', campusId: 'city-college' };
    const folder = (id: string) => `https://abc.supabase.co/storage/v1/object/public/published/${id}/`;
    expect(mapsBase(undefined, '/', sb, 'hill-college')).toBe(folder('hill-college'));
    expect(mapsBase('https://maps.example.edu/', '/', sb, 'hill-college')).toBe(folder('hill-college'));
    expect(mapsBase('https://maps.example.edu/', '/', sb, 'city-college')).toBe('https://maps.example.edu/');
    expect(mapsBase(undefined, '/', sb, null)).toBe(folder('city-college'));
    expect(mapsBase(undefined, '/', undefined, 'hill-college')).toBe('/maps/');
  });

  it('map files come from VITE_MAPS_URL, or /maps/ on the site', () => {
    expect(mapsBase(undefined, '/')).toBe('/maps/');
    expect(mapsBase('  ', '/')).toBe('/maps/');
    expect(mapsBase('https://maps.example.edu/campus', '/')).toBe('https://maps.example.edu/campus/');
    expect(mapsBase('/published/', '/')).toBe('/published/');
    // Supabase: the campus's folder in the public bucket, unless VITE_MAPS_URL says otherwise
    expect(mapsBase(undefined, '/', { url: 'https://abc.supabase.co/', campusId: 'city-college' })).toBe('https://abc.supabase.co/storage/v1/object/public/published/city-college/');
    expect(mapsBase(undefined, '/', { url: 'https://abc.supabase.co' })).toBe('/maps/');
    expect(mapsBase('/mine/', '/', { url: 'https://abc.supabase.co', campusId: 'x' })).toBe('/mine/');
    // a configured campus never falls back to the sample
    expect(mapsConfigured(undefined, { url: 'https://abc.supabase.co', campusId: 'city-college' })).toBe(true);
    expect(mapsConfigured('https://maps.example.edu/')).toBe(true);
    expect(mapsConfigured(undefined, { url: 'https://abc.supabase.co', campusId: ' ' })).toBe(false);
    expect(mapsConfigured('', {})).toBe(false);
  });

  it('unknown paths and incomplete nav links fall back to home', () => {
    expect(parseLocation('/whatever', '')).toEqual({ name: 'home', from: null });
    expect(parseLocation('/nav', '?to=B1-F2-R214')).toEqual({ name: 'home', from: null });
  });

  it('round-trips paths', () => {
    const screens: Screen[] = [
      { name: 'home', from: null },
      { name: 'home', from: 'B1-F2-R201' },
      { name: 'sticker', shortId: 'k7m2' },
      { name: 'to', roomId: 'B1-F2-R214' },
      { name: 'nav', from: 'qr:a3f9', to: 'B1-F2-R214' },
      { name: 'dev-qr' },
      { name: 'dev-info' },
    ];
    for (const s of screens) {
      const url = new URL(pathFor(s), 'https://x');
      expect(parseLocation(url.pathname, url.search)).toEqual(s);
    }
  });

  it('reads sticker IDs from scanned QR text', () => {
    expect(stickerIdFromScan('https://nav.college.edu/q/a3f9')).toBe('a3f9');
    expect(stickerIdFromScan('https://192.168.0.103:5173/q/K7M2?x=1')).toBe('k7m2');
    expect(stickerIdFromScan(' p4x8 ')).toBe('p4x8');
    expect(stickerIdFromScan('https://example.com/menu')).toBeNull();
    expect(stickerIdFromScan('not a sticker!')).toBeNull();
  });
});

describe('recents and favourites', () => {
  const memory = (): KeyValueStore & { data: Record<string, string> } => {
    const data: Record<string, string> = {};
    return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
  };

  it('keeps the latest destinations first, without duplicates, capped', () => {
    const s = memory();
    for (const id of ['a', 'b', 'c', 'a', 'd', 'e', 'f']) addRecent(id, s);
    expect(loadRecents(s)).toEqual(['f', 'e', 'd', 'a', 'c']);
    expect(loadRecents(s)).toHaveLength(MAX_RECENTS);
  });

  it('toggles favourites', () => {
    const s = memory();
    toggleFavourite('x', s);
    toggleFavourite('y', s);
    toggleFavourite('x', s);
    expect(loadFavourites(s)).toEqual(['y']);
  });

  it('survives broken or blocked storage', () => {
    const broken: KeyValueStore = {
      getItem: () => '{not json',
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(loadRecents(broken)).toEqual([]);
    expect(addRecent('a', broken)).toEqual(['a']);
    expect(loadFavourites(undefined)).toEqual([]);
  });
});
