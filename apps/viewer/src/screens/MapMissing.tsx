// MapMissing.tsx — a campus is configured (VITE_CAMPUS_ID) but its map couldn't be loaded and was
// never saved on this phone (or the link names a college that has no map). Said plainly instead of showing the sample as if it were this campus.
import { useStickerLookup } from '../hooks/useStickerLookup';
import { LINK_CAMPUS } from '../data/campusLink';
import { navigate, useScreen } from '../router';
import { primaryButton, secondaryButton } from '../components/Sheet';

export default function MapMissing() {
  const screen = useScreen();
  useStickerLookup(screen.name === 'sticker' ? screen.shortId : null);
  return (
    <main role="alert" className="grid min-h-dvh place-content-center gap-3 bg-[var(--ui-sheet)] px-6 text-center text-[var(--ui-text)]">
      <h1 className="text-xl font-bold">{LINK_CAMPUS ? `No map for “${LINK_CAMPUS}” yet` : 'The campus map isn’t available'}</h1>
      <p className="text-[var(--ui-muted)]">
        It may not be published yet, {LINK_CAMPUS ? 'the link may have a typo, ' : ''}or there is no connection. Check {LINK_CAMPUS ? 'the link and ' : ''}your connection and try again. If you look after this campus: publish it from the Studio’s Online tab.
      </p>
      <button type="button" className={primaryButton} onClick={() => location.reload()}>
        Try again
      </button>
      <button type="button" className={secondaryButton} onClick={() => navigate({ name: 'dev-info' })}>
        Details
      </button>
    </main>
  );
}
