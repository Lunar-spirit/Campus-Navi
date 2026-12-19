// Starting point of the Studio.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { defaultTheme } from '@campus-nav/core';
import 'leaflet/dist/leaflet.css';
import './index.css';
import App from './App';

// Map marker colours come from the theme (the same one the phone app uses).
const vars: Record<string, string> = {
  '--studio-accent': defaultTheme.ui.primary,
  '--studio-path': defaultTheme.route.color,
  '--studio-door': defaultTheme.route.destinationColor,
  '--studio-label': defaultTheme.labels.color,
  '--studio-halo': defaultTheme.labels.haloColor,
  '--studio-label-font': defaultTheme.labels.fontFamily,
  '--studio-success': defaultTheme.ui.success,
  '--studio-added': defaultTheme.ui.successText,
  '--studio-muted': defaultTheme.ui.textMuted,
  '--studio-qr': defaultTheme.ui.text,
  '--studio-gps': defaultTheme.outdoor.gpsColor,
  '--studio-exit': defaultTheme.extras.exitColor,
};
for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
