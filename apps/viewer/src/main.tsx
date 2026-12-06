// Starting point of the app: loads the published map (or the sample) — or, inside the Design Studio,
// the map and theme it sends — applies the theme, then draws <App />.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { loadPublishedMap, subscribeTheme, theme } from './data/floor';
import { applyThemeCssVars } from './theme/cssVars';
import { PREVIEW, startPreview } from './preview';

const exposeTheme = () => {
  if (import.meta.env.DEV) Object.assign(window, { __campusTheme: theme, __campusThemeAt: Date.now() }); // for automated checks
};
subscribeTheme(() => {
  applyThemeCssVars(theme);
  exposeTheme();
});
if (PREVIEW) await startPreview();
else await loadPublishedMap();
applyThemeCssVars(theme);
exposeTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
