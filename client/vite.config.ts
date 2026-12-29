import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const server = process.env.SERVER_URL ?? 'http://127.0.0.1:3001';

/**
 * Names the build in the page, where both the page and the server can read it: see server/src/buildId.ts.
 * The page names every script and style by its content, so the same code always has the same id.
 */
const buildId: Plugin = {
  name: 'build-id',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => [
      { tag: 'meta', attrs: { name: 'build', content: createHash('sha256').update(html).digest('hex').slice(0, 16) }, injectTo: 'head' },
    ],
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), buildId],
  resolve: {
    // Use shared source directly, so edits there hot-reload.
    alias: { '@byabsayi/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)) },
  },
  // Same-origin sockets in development too, so phones on the local network work without extra setup.
  server: { port: 5173, proxy: { '/socket.io': { target: server, ws: true } } },
});
