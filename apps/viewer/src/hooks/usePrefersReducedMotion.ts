// usePrefersReducedMotion — true when the phone's "Reduce motion" setting is on, or the visitor chose
// "Reduce motion" in the app's display settings. We use it to skip map fly-overs, marker slides, the
// flowing route dashes and arrow ripples for people who find motion uncomfortable.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getShownDisplay, subscribeViewerTheme } from '../data/viewerTheme';

const query = '(prefers-reduced-motion: reduce)';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches); // current setting
  useEffect(() => {
    const media = window.matchMedia(query); // watch the setting...
    const onChange = () => setReduced(media.matches); // ...and update if the user changes it
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange); // stop watching when unmounted
  }, []);
  const chosen = useSyncExternalStore(subscribeViewerTheme, () => getShownDisplay().motion === 'reduce'); // only where the campus shows the option
  return reduced || chosen;
}
