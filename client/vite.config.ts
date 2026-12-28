import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = process.env.SERVER_URL ?? 'http://127.0.0.1:3001';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Use shared source directly, so edits there hot-reload.
    alias: { '@byabsayi/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)) },
  },
  // Same-origin sockets in development too, so phones on the local network work without extra setup.
  server: { port: 5173, proxy: { '/socket.io': { target: server, ws: true } } },
});
