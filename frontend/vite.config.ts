import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // In development the API runs on port 3000 and Vite forwards /api to it.
  server: { proxy: { '/api': 'http://localhost:3000' } },
});
