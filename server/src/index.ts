import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { readEnv } from './config.js';

const { port, corsOrigins } = readEnv(process.env);
const clientDir = fileURLToPath(new URL('../../client/dist', import.meta.url));
const hasClient = existsSync(join(clientDir, 'index.html'));
const app = createApp({ corsOrigins, ...(hasClient ? { clientDir } : {}) });

app.http.on('error', (error) => {
  console.error('Server failed', error);
  process.exit(1);
});
app.http.listen(port, () => {
  console.log(`Byabsayi server listening on port ${port}`);
  if (hasClient) console.log(`Play at http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
