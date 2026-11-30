import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Vite settings for the viewer app.
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    // Makes a "self-signed" HTTPS certificate so the dev server runs on https://.
    // Phones only allow the camera (needed for QR scanning) on HTTPS pages.
    // Skipped in "http" mode (npm run dev:http), which is only for checking on this laptop.
    ...(mode === 'http' ? [] : [basicSsl()]),
  ],
  server: { port: 5173 },
}));
