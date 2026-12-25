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
import { EFFECT_IDS, isDarkTheme, type Theme } from '@campus-nav/core';
import { getPickedTheme, getShownDisplay, subscribeViewerTheme } from './data/viewerTheme';
import { loadSplash, splashDue } from './effects/splashDue';
import { subscribeDisplay, textScale } from './data/display';
import { getInterface, subscribeInterface } from './data/viewerInterface';
import { loadLayout } from './layouts';
import { PREVIEW, startPreview } from './preview';
import { flushEventsLater } from './data/events';

const exposeTheme = () => {
  if (import.meta.env.DEV) Object.assign(window, { __campusTheme: theme, __campusThemeAt: Date.now() }); // for automated checks
};
let shownLook: Theme | null = null;
let shownKey = '';
let switchTimer = 0;
const calm = () => getShownDisplay().motion === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const KIOSK_TABLET_PX = 800;
/** index.html draws the first shapes in these colours next time, before anything is loaded. */
function rememberBoot(look: Theme, skeleton: boolean): void {
  if (PREVIEW) return;
  try {
    localStorage.setItem('campus-nav:boot', JSON.stringify({ map: look.map.background, sheet: look.ui.sheet, shape: look.ui.surface, off: !skeleton }));
  } catch {
    /* not remembered */
  }
}
/** The look with the visitor's display choices: CSS variables, and the text scale for everything written (rem). */
const applyLook = () => {
  const look = currentLook();
  const { density, layout, effects } = getInterface();
  const contrast = !PREVIEW && getShownDisplay().contrast;
  // The kiosk's text: the theme's size on a tablet (800 px on its short side), larger on a TV.
  const grow = layout === 'kiosk' ? Math.max(1, (look.effects.kioskTextScale * Math.min(innerWidth, innerHeight)) / KIOSK_TABLET_PX) : 1;
  // What index.css goes by: the effects in use, and "calm" when motion is reduced. No glass with high contrast.
  const fx = [...EFFECT_IDS.filter((id) => effects[id] && !(id === 'glass' && (contrast || getPickedTheme().id.startsWith('high-contrast')))), ...(calm() ? ['calm'] : [])].join(' ');
  document.documentElement.dataset.fx = fx;
  document.documentElement.dataset.layout = layout;
  const key = `${density}|${grow}`;
  if (look === shownLook && key === shownKey) return;
  shownKey = key;
  // A new look fades in (colours glide for a moment) unless motion is reduced; the map restyles in place.
  if (shownLook && look !== shownLook && !calm()) {
    document.documentElement.classList.add('theme-switching');
    window.clearTimeout(switchTimer);
    switchTimer = window.setTimeout(() => document.documentElement.classList.remove('theme-switching'), 450);
  }
  shownLook = look;
  if (import.meta.env.DEV) Object.assign(window, { __look: look, __lookAt: performance.now() }); // for automated checks
  applyThemeCssVars(look, density, grow);
  rememberBoot(look, effects.skeleton);
  document.documentElement.style.colorScheme = isDarkTheme(look) ? 'dark' : 'light'; // scrollbars and form controls match
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', look.ui.sheet);
  document.documentElement.style.setProperty('--text-scale', String(grow * (PREVIEW ? 1 : textScale(look, getShownDisplay().text))));
  document.documentElement.dataset.contrast = contrast ? 'high' : 'normal';
};
subscribeTheme(() => {
  applyLook();
  exposeTheme();
});
subscribeDisplay(applyLook);
subscribeViewerTheme(applyLook);
subscribeInterface(applyLook);
window.addEventListener('resize', applyLook); // a kiosk turned or moved to another screen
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
void loadLayout('classic').catch(() => undefined); // most campuses' layout, fetched while the map loads
if (PREVIEW) await startPreview();
else await loadPublishedMap();
applyLook();
exposeTheme();
await Promise.all([loadLayout(getInterface().layout), splashDue() ? loadSplash() : null]).catch(() => undefined); // the first picture is already the right layout

flushEventsLater(); // anonymous counts left from an earlier visit (offline), once the app is up

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
