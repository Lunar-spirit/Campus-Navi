import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Vite settings for the viewer app.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Makes a "self-signed" HTTPS certificate so the dev server runs on https://.
    // Phones only allow the camera (needed for QR scanning) on HTTPS pages.
    basicSsl(),
  ],
  server: { port: 5173 },
});
