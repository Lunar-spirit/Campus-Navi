import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Vite settings for the studio app.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5174 },
});
