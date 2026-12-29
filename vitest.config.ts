import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Test against the shared source so a stale build can never hide a change.
    alias: { '@byabsayi/shared': fileURLToPath(new URL('./shared/src/index.ts', import.meta.url)) },
  },
  test: { include: ['shared/test/**/*.test.ts', 'server/test/**/*.test.ts', 'client/test/**/*.test.ts', 'scripts/**/*.test.ts'] },
});
