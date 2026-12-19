// Starting point of the app: loads the published map (or the sample) — or, inside the Design Studio,
// the map and theme it sends — applies the theme, then draws <App />.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { reopenLastCampus } from './data/campusLink';
import { loadPublishedMap, markAppCached, subscribeTheme, theme } from './data/floor';
import { applyThemeCssVars } from './theme/cssVars';
import { currentLook } from './theme/useTheme';
import { getDisplay, subscribeDisplay, textScale } from './data/display';
import { PREVIEW, startPreview } from './preview';
import { flushEventsLater } from './data/events';

const exposeTheme = () => {
  if (import.meta.env.DEV) Object.assign(window, { __campusTheme: theme, __campusThemeAt: Date.now() }); // for automated checks
};
/** The look with the visitor's display choices: CSS variables, and the text scale for everything written (rem). */
const applyLook = () => {
  const look = currentLook();
  applyThemeCssVars(look);
  document.documentElement.style.setProperty('--text-scale', String(PREVIEW ? 1 : textScale(look, getDisplay().text)));
  document.documentElement.dataset.contrast = !PREVIEW && getDisplay().contrast ? 'high' : 'normal';
};
subscribeTheme(() => {
  applyLook();
  exposeTheme();
});
subscribeDisplay(applyLook);
// Offline: the service worker (production builds) keeps the app; the map store keeps the maps.
if (import.meta.env.PROD && !PREVIEW && 'serviceWorker' in navigator) {
  const { registerSW } = await import('virtual:pwa-register');
  registerSW({
    immediate: true,
    onOfflineReady: markAppCached, // first visit: everything is saved
    onRegisteredSW: (_url, registration) => {
      if (registration?.active && navigator.serviceWorker.controller) markAppCached(); // saved on an earlier visit
    },
  });
}
if (!PREVIEW && reopenLastCampus()) await new Promise(() => undefined); // the page is changing
if (PREVIEW) await startPreview();
else await loadPublishedMap();
applyLook();
exposeTheme();

flushEventsLater(); // anonymous counts left from an earlier visit (offline), once the app is up

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
