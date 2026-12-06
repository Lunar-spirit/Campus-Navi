// Starting point of the app: loads the published map (or the sample), applies its theme, then draws <App />.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { loadPublishedMap, theme } from './data/floor';
import { applyThemeCssVars } from './theme/cssVars';

await loadPublishedMap();
applyThemeCssVars(theme);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
