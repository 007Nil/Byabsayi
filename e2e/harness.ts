/** What the shorter browser tests share: a server, pages, and waiting on the server's own state. */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GameState } from '@byabsayi/shared';
import { chromium, type BrowserContextOptions, type Page } from 'playwright-core';
import { createApp, type App, type AppOptions } from '../server/src/app.js';
import { shuffledDeck } from '../server/src/engine/cards.js';
import type { Rng } from '../server/src/engine/types.js';

export const CLIENT_DIR = fileURLToPath(new URL('../client/dist', import.meta.url));
export const DESKTOP: BrowserContextOptions = { viewport: { width: 1440, height: 900 } };
export const PHONE: BrowserContextOptions = { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

/** Dice are pushed by the test; the deck is shuffled so that `firstChance` is drawn first. */
export function scriptedRng(firstChance: string): { dice: number[]; rng: Rng } {
  const dice: number[] = [];
  const die = (): number => {
    const next = dice.shift();
    if (next === undefined) throw new Error('Scripted dice ran out');
    return next;
  };
  for (let offset = 0; offset < 2_000; offset++) {
    const int = (max: number): number => (offset * 7 + max * 3 + (offset % 13) * max * max) % max;
    const shuffle = (max: number): number => (int(max) + Math.floor(offset / max)) % max;
    if (shuffledDeck('CHANCE', { die, int: shuffle })[0] === firstChance) return { dice, rng: { die, int: shuffle } };
  }
  throw new Error(`No shuffle puts ${firstChance} first`);
}

export async function startGame(options: Partial<AppOptions>, shotsName: string) {
  const listen = async (settings: Partial<AppOptions>, port: number): Promise<App> => {
    const started = createApp({ corsOrigins: [], clientDir: CLIENT_DIR, ...settings });
    await new Promise<void>((resolve) => started.http.listen(port, '127.0.0.1', resolve));
    return started;
  };
  let app = await listen(options, 0);
  const { port } = app.http.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
  const errors: string[] = [];
  const pages: Page[] = [];
  const shots = process.env.E2E_SHOTS && join(process.env.E2E_SHOTS, shotsName);
  if (shots) mkdirSync(shots, { recursive: true });
  let code = '';
  const state = (): GameState => app.rooms.get(code)!.publicState;

  return {
    /** The server as it is now. Replaced by `restart`. */
    get app(): App {
      return app;
    },
    url,
    errors,
    state,
    setCode: (roomCode: string): void => void (code = roomCode),

    /** Shuts the server down as its stop signal does, and starts another at the same address some time later. */
    async restart(changes: Partial<AppOptions> = {}, downMs = 500, whileDown = (): void => {}): Promise<void> {
      await app.close();
      whileDown();
      await new Promise((resolve) => setTimeout(resolve, downMs));
      app = await listen({ ...options, ...changes }, port);
    },

    async openPage(settings: BrowserContextOptions): Promise<Page> {
      const page = await (await browser.newContext(settings)).newPage();
      pages.push(page);
      page.setDefaultTimeout(10_000);
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('console', (message) => void (message.type() === 'error' && errors.push(message.text())));
      return page;
    },

    async until(what: string, condition: () => boolean, timeoutMs = 10_000): Promise<void> {
      const end = Date.now() + timeoutMs;
      while (!condition()) {
        if (Date.now() > end) throw new Error(`Timed out: ${what} (phase ${state().phase}, pending ${state().pending?.type})`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },

    /** Saves a screenshot when E2E_SHOTS is set. `settleMs` lets fonts, dialogs and toasts finish moving. */
    async shoot(page: Page, name: string, settleMs = 400): Promise<void> {
      if (!shots) return;
      if (settleMs > 0) await page.waitForTimeout(settleMs);
      await page.screenshot({ path: join(shots, `${name}.png`) });
    },

    async finish(error?: unknown): Promise<void> {
      if (error) {
        console.error(error);
        if (errors.length > 0) console.error('Console errors:', errors);
        process.exitCode = 1;
        if (shots) await Promise.all(pages.map((page, i) => page.screenshot({ path: join(shots, `failure-${i}.png`) }).catch(() => {})));
      }
      await browser.close();
      await app.close();
    },
  };
}

/** The button has to be on screen as the page stands, big enough to tap and not covered by anything. */
export async function assertReachable(page: Page, name: RegExp | string): Promise<void> {
  const button = page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  await button.waitFor();
  const box = (await button.boundingBox())!;
  const viewport = page.viewportSize()!;
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, `${name} is off screen: ${JSON.stringify(box)}`);
  assert.ok(box.height >= 40, `${name} is only ${box.height}px high`);
  assert.equal(await page.evaluate(() => scrollY), 0, 'the page had to scroll');
  // A trial click fails if something covers the button.
  await button.click({ trial: true });
}

export async function assertNoSidewaysScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(overflow, 0, 'the page must not scroll sideways');
}

/** After the game the player's entry, in the list or the strip, has to give all they are worth, in full. */
export async function assertWorth(page: Page, name: string, total: string): Promise<void> {
  const entry = page.getByRole('list', { name: 'Players' }).last().getByRole('button', { name: new RegExp(`^${name}.*worth ${total}(?![\\d,])`, 'i') });
  await entry.waitFor();
  assert.match((await entry.textContent())!, new RegExp(`Worth ?${total}(?![\\d,])`), `${name}'s amount is not labelled`);
  const isCut = await entry.getByText(total).evaluate((e) => e.scrollWidth > e.clientWidth);
  assert.equal(isCut, false, `${name}'s total is cut off at ${page.viewportSize()!.width}px`);
}
