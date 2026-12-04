// Starting point of the app: applies the campus theme, then draws <App /> into <div id="root">.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { theme } from './data/floor';
import { applyThemeCssVars } from './theme/cssVars';

applyThemeCssVars(theme);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
