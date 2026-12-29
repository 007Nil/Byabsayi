import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { readEnv } from './config.js';
import { closeWithin } from './shutdown.js';
import { clientAddress } from './sockets/address.js';

const SHUTDOWN_LIMIT_MS = 10_000;

const { port, host, corsOrigins, publicOrigin, trustProxyHops, maxRooms, saveFile } = readEnv(process.env);
const clientDir = fileURLToPath(new URL('../../client/dist', import.meta.url));
const hasClient = existsSync(join(clientDir, 'index.html'));
const app = createApp({ corsOrigins, publicOrigin, trustProxyHops, maxRooms, saveFile, ...(hasClient ? { clientDir } : {}) });

app.http.on('error', (error) => {
  console.error('Server failed', error);
  process.exit(1);
});
// Shows whether TRUST_PROXY_HOPS is right: this should be the player's address, not the proxy's.
app.http.once('upgrade', (req) => {
  console.log(`First connection counted as ${clientAddress(req, trustProxyHops)}, with ${trustProxyHops} trusted proxies`);
});
app.http.listen(port, host, () => {
  console.log(`Byabsayi server listening on ${host}, port ${port}`);
  if (hasClient) console.log(`Play at ${publicOrigin ?? `http://localhost:${port}`}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void closeWithin(() => app.close(), SHUTDOWN_LIMIT_MS).then((clean) => process.exit(clean ? 0 : 1));
  });
}
