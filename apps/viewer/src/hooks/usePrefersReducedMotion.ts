// usePrefersReducedMotion — true when the phone's "Reduce motion" setting is on.
// We use it to skip map fly-overs and marker slides for people who find motion uncomfortable.
import { useEffect, useState } from 'react';

const query = '(prefers-reduced-motion: reduce)';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches); // current setting
  useEffect(() => {
    const media = window.matchMedia(query); // watch the setting...
    const onChange = () => setReduced(media.matches); // ...and update if the user changes it
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange); // stop watching when unmounted
  }, []);
  return reduced;
}
