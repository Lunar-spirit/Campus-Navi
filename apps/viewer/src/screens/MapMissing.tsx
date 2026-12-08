// MapMissing.tsx — a campus is configured (VITE_CAMPUS_ID) but its map couldn't be loaded and was
// never saved on this phone. Said plainly instead of showing the sample as if it were this campus.
import { navigate } from '../router';
import { primaryButton, secondaryButton } from '../components/Sheet';

export default function MapMissing() {
  return (
    <main role="alert" className="grid min-h-dvh place-content-center gap-3 bg-[var(--ui-sheet)] px-6 text-center text-[var(--ui-text)]">
      <h1 className="text-xl font-bold">The campus map isn’t available</h1>
      <p className="text-[var(--ui-muted)]">
        It may not be published yet, or there is no connection. Check your connection and try again. If you look after this campus: publish it from the Studio’s Online tab.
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
