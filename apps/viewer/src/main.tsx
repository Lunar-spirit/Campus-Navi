// Starting point of the app: finds <div id="root"> in index.html and draws <App /> inside it.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css'; // Leaflet's own styles (map panes, tooltips)
import './index.css';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
