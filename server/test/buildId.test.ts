import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { buildIdOf } from '../src/buildId.js';
import { Client, startApp, WAIT_MS } from './client.js';

it('tells every connection which build of the client the server has', async () => {
  const clientDir = mkdtempSync(join(tmpdir(), 'byabsayi-'));
  onTestFinished(() => rmSync(clientDir, { recursive: true, force: true }));
  expect(buildIdOf(clientDir)).toBeNull();
  writeFileSync(join(clientDir, 'index.html'), '<html><head></head></html>');
  expect(buildIdOf(clientDir)).toBeNull();
  writeFileSync(join(clientDir, 'index.html'), '<html><head><meta name="build" content="38d91640dfbaf23f"></head></html>');
  const { url } = await startApp({ clientDir });
  const builds: string[] = [];
  const client = new Client(url);
  client.socket.on('server:build', (id) => builds.push(id));
  await vi.waitFor(() => expect(builds).toEqual(['38d91640dfbaf23f']), { timeout: WAIT_MS });
});
