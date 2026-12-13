// useStickerLookup.ts — a scanned sticker that isn't on this campus's map may belong to another
// college on the platform: ask once, and open that college's map. True while asking.
import { useEffect, useState } from 'react';
import { CAMPUS_ID, openOnCampus } from '../data/campusLink';
import { campus, mapSource } from '../data/floor';
import { cloudConfigured, stickerCampus } from '../data/storage';

export function useStickerLookup(shortId: string | null): boolean {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!shortId || !cloudConfigured()) return;
    let live = true;
    setAsking(true);
    stickerCampus(shortId)
      .catch(() => null) // offline: not recognised
      .then((id) => {
        if (!live) return;
        if (id && id !== (mapSource === 'missing' ? CAMPUS_ID : campus.manifest.campusId)) openOnCampus(id, shortId);
        else setAsking(false);
      });
    return () => {
      live = false;
    };
  }, [shortId]);
  return asking;
}
