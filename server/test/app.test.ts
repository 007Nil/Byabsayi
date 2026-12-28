import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/app.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function urlOf(app: App): Promise<string> {
  await new Promise<void>((resolve) => app.http.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => app.close());
  return `http://127.0.0.1:${(app.http.address() as AddressInfo).port}`;
}

describe('serving the web client', () => {
  it('serves the built files beside the API, caching only hashed assets for good', async () => {
    const clientDir = mkdtempSync(join(tmpdir(), 'byabsayi-'));
    cleanups.push(() => rmSync(clientDir, { recursive: true }));
    mkdirSync(join(clientDir, 'assets'));
    writeFileSync(join(clientDir, 'index.html'), '<title>Byabsayi</title>');
    writeFileSync(join(clientDir, 'assets', 'app-abc123.js'), '1');
    const url = await urlOf(createApp({ corsOrigins: [], clientDir }));

    const page = await fetch(`${url}/?room=ABCDE`);
    expect(await page.text()).toContain('Byabsayi');
    expect(page.headers.get('cache-control')).toContain('max-age=0');
    expect((await fetch(`${url}/assets/app-abc123.js`)).headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${url}/assets/missing.js`)).status).toBe(404);
    expect(await (await fetch(`${url}/health`)).json()).toMatchObject({ status: 'ok' });
  });

  it('serves only the API when there is no client', async () => {
    const url = await urlOf(createApp({ corsOrigins: [] }));
    expect((await fetch(url)).status).toBe(404);
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });
});
