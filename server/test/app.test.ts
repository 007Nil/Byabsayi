import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.js';
import { closeWithin } from '../src/shutdown.js';
import { RawSocket } from './rawSocket.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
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
    expect(await (await fetch(`${url}/health`)).json()).toEqual({ status: 'ok' });
  });

  it('serves only the API when there is no client', async () => {
    const url = await urlOf(createApp({ corsOrigins: [] }));
    expect((await fetch(url)).status).toBe(404);
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });
});

function clientFolder(): string {
  const clientDir = mkdtempSync(join(tmpdir(), 'byabsayi-'));
  cleanups.push(() => rmSync(clientDir, { recursive: true }));
  mkdirSync(join(clientDir, 'assets'));
  writeFileSync(join(clientDir, 'index.html'), '<title>Byabsayi</title>');
  return clientDir;
}

describe('error pages', () => {
  it('say nothing about the server, and only server faults are logged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const clientDir = clientFolder();
    const url = await urlOf(createApp({ corsOrigins: [], clientDir }));
    for (const [path, status] of [['/assets/missing.js', 404], ['/assets', 404], ['/missing', 404], ['/%E0%A4%A', 404], ['/assets/%00', 400]] as const) {
      const page = await fetch(`${url}${path}`);
      const body = await page.text();
      expect(page.status, path).toBe(status);
      expect(body, path).toBe(status === 404 ? 'Not Found' : 'Bad Request');
      expect(page.headers.get('content-type'), path).toContain('text/plain');
    }
    expect(logged).not.toHaveBeenCalled();
  });

  it('hide the cause of a server fault but log it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const clientDir = clientFolder();
    // Too many symbolic links to follow, which is no fault of the player's.
    symlinkSync('loop.js', join(clientDir, 'assets', 'loop.js'));
    const url = await urlOf(createApp({ corsOrigins: [], clientDir }));
    const page = await fetch(`${url}/assets/loop.js`);
    expect(page.status).toBe(500);
    expect(await page.text()).toBe('Internal Server Error');
    expect(logged).toHaveBeenCalledOnce();
  });
});

describe('security headers', () => {
  const paths = ['/', '/health', '/missing', '/assets/missing.js', '/socket.io/?EIO=4&transport=polling'];

  it('are on every response, without HSTS by default', async () => {
    const url = await urlOf(createApp({ corsOrigins: [], clientDir: clientFolder() }));
    const { host } = new URL(url);
    for (const path of paths) {
      const { headers } = await fetch(url + path);
      expect(headers.get('content-security-policy'), path).toBe(
        `default-src 'self'; connect-src 'self' ws://${host} wss://${host}; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
      );
      expect(headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(headers.get('referrer-policy'), path).toBe('no-referrer');
      expect(headers.get('strict-transport-security'), path).toBeNull();
      expect(headers.get('x-powered-by'), path).toBeNull();
    }
  });

  it('name the public origin when it is known, with HSTS only for https', async () => {
    const secure = await fetch(await urlOf(createApp({ corsOrigins: [], publicOrigin: 'https://game.example' })));
    expect(secure.headers.get('content-security-policy')).toContain("connect-src 'self' wss://game.example;");
    expect(secure.headers.get('strict-transport-security')).toBe('max-age=31536000');
    const plain = await fetch(await urlOf(createApp({ corsOrigins: [], publicOrigin: 'http://game.example:8080' })));
    expect(plain.headers.get('content-security-policy')).toContain("connect-src 'self' ws://game.example:8080;");
    expect(plain.headers.get('strict-transport-security')).toBeNull();
  });

  it('never repeat a strange Host', async () => {
    const url = await urlOf(createApp({ corsOrigins: [] }));
    for (const host of ["evil.example; script-src *", '*', "x 'unsafe-inline'", '[::1]:3001', 'a,b']) {
      const raw = RawSocket.open(url, { Host: host, Connection: 'close', Upgrade: '' }, '/health');
      await raw.closed;
      if (raw.received.startsWith('HTTP/1.1 200')) expect(raw.received, host).toContain("connect-src 'self'; img-src");
      expect(raw.received, host).not.toContain(host);
    }
  });
});

describe('shutting down', () => {
  it('waits for a clean close, but not for ever', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await closeWithin(() => Promise.resolve(), 1_000)).toBe(true);
    expect(await closeWithin(() => new Promise(() => {}), 20)).toBe(false);
    expect(await closeWithin(() => Promise.reject(new Error('stuck')), 1_000)).toBe(false);
  });
});
