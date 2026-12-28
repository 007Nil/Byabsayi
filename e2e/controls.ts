/**
 * Clicks the controls the full game in run.ts never needs: selling, redeeming, both paid ways out of
 * jail, and leaving the waiting room. Also the list of unsold deeds, and showing deeds on the board. The
 * dice are scripted, so every landing below is known.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { BOARD, type GameState } from '@byabsayi/shared';
import { chromium, type Page } from 'playwright-core';
import { createApp } from '../server/src/app.js';
import { shuffledDeck } from '../server/src/engine/cards.js';

/** A fixed shuffle that puts the jail-free card on top of the Chance deck. */
function jailCardFirst(): (max: number) => number {
  for (let offset = 0; offset < 1_000; offset++) {
    const int = (max: number): number => (offset * 7 + max * 3) % max;
    const other = (max: number): number => (offset + max * max) % max;
    for (const candidate of [int, other]) {
      if (shuffledDeck('CHANCE', { die: () => 1, int: candidate })[0] === 'chance-08') return candidate;
    }
  }
  throw new Error('No shuffle found');
}

const dice: number[] = [];
const app = createApp({
  corsOrigins: [],
  clientDir: fileURLToPath(new URL('../client/dist', import.meta.url)),
  rng: {
    die: () => {
      const next = dice.shift();
      if (next === undefined) throw new Error('Scripted dice ran out');
      return next;
    },
    int: jailCardFirst(),
  },
  durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: 300 },
});
await new Promise<void>((resolve) => app.http.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${(app.http.address() as AddressInfo).port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const errors: string[] = [];

async function openPage(): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => void (message.type() === 'error' && errors.push(message.text())));
  return page;
}

let code = '';
const state = (): GameState => app.rooms.get(code)!.publicState;
const host = () => state().players[0]!;
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();

async function until(what: string, condition: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out: ${what} (phase ${state().phase}, host at ${host().position}, cash ${host().cash})`);
}

async function join(page: Page, name: string, colour: RegExp, invite?: string): Promise<void> {
  await page.goto(invite ? `${url}/?room=${invite}` : url);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('radio', { name: colour }).first().check({ force: true });
  await click(page, invite ? /^Join/ : 'Create room');
}

try {
  const [asha, ravi] = [await openPage(), await openPage()];
  await join(asha, 'Asha', /red/i);
  await until('a room exists', () => app.rooms.size === 1);
  await asha.getByRole('button', { name: 'Leave room' }).waitFor();
  code = await asha.evaluate(() => (JSON.parse(localStorage.getItem('byabsayi.seat')!) as { roomCode: string }).roomCode);

  await join(ravi, 'Ravi', /blue/i, code);
  await until('Ravi has joined', () => state().players.length === 2);
  await click(ravi, 'Leave room');
  await until('Ravi has left', () => state().players.length === 1);
  await ravi.getByLabel('Your name').waitFor();
  await join(ravi, 'Ravi', /blue/i, code);
  await until('Ravi is back', () => state().players.length === 2);
  await asha.getByRole('button', { name: /^Start/ }).click();
  await until('the game starts', () => state().phase === 'ROLL_DICE');

  const roll = async (page: Page, a: number, b: number): Promise<void> => {
    dice.push(a, b);
    await click(page, /^Roll/);
  };
  const buying = () => state().pending?.type === 'BUY_OR_AUCTION';
  const managing = () => state().phase === 'MANAGE_PROPERTIES';

  /** Leaves the drawer open on the list, having checked that it also fits the narrowest phone. */
  const openAvailable = async (page: Page, count: number): Promise<void> => {
    await click(page, 'Deeds');
    await click(page, `Available ${count} deeds`);
    await page.getByRole('heading', { name: `${count} of 25 left` }).waitFor();
    assert.equal(await page.locator('[data-unsold]').count(), count);
    const original = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 568 });
    const overflow = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('#drawer, #drawer *')].filter((e) => getComputedStyle(e).overflowX !== 'hidden' && e.scrollWidth > e.clientWidth && getComputedStyle(e).display !== 'inline').map((e) => e.outerHTML.slice(0, 80)),
    );
    assert.deepEqual(overflow, [], 'the list must not scroll sideways');
    await page.setViewportSize(original);
  };

  // Both walk the same route: Asha buys each city, Ravi follows and pays rent.
  const route = [[1, 2], [4, 5], [3, 4], [4, 5], [4, 5], [1, 2]] as const;
  for (const [index, [a, b]] of route.entries()) {
    if (index === 0) await openAvailable(ravi, 25);
    await roll(asha, a, b);
    await until('Asha can buy', buying);
    const row = ravi.locator(`[data-unsold="${host().position}"]`);
    if (index === 0) await row.filter({ hasText: 'Asha is deciding' }).waitFor();
    if (index === route.length - 1) {
      // The tile being decided on stays lit, though it is nobody's yet.
      await ravi.getByRole('list', { name: 'Players' }).getByRole('button').first().click();
      await click(ravi, 'Show on board');
      await ravi.locator('[data-tile="0"][data-dimmed]').waitFor();
      assert.equal(await ravi.locator(`[data-tile="${host().position}"][data-dimmed]`).count(), 0, 'the tile for sale is dimmed');
      await ravi.keyboard.press('Escape');
    }
    await click(asha, /^Buy/);
    await until('Asha has bought', managing);
    if (index === 0) {
      await row.waitFor({ state: 'detached' });
      await ravi.getByRole('button', { name: 'Available 24 deeds' }).waitFor();
      await ravi.locator('[data-unsold="1"]').click();
      await ravi.getByRole('dialog').getByText('Not sold yet. Land on it to buy it, or win it at auction.').waitFor();
      await ravi.keyboard.press('Escape');
      await click(ravi, 'Close drawer');
    }
    if (index === route.length - 1) break;
    await click(asha, 'End turn');
    await until('it is Ravi\'s turn', () => state().currentPlayerId !== host().id);
    await roll(ravi, a, b);
    await until('Ravi has paid', managing);
    await click(ravi, 'End turn');
    await until('it is Asha\'s turn', () => state().currentPlayerId === host().id);
  }

  // Each way to light deeds dims exactly the other tiles, and the next tap ends that and still does its job.
  const dimmed = async (page: Page): Promise<number[]> =>
    (await page.locator('[data-dimmed]').evaluateAll((tiles) => tiles.map((tile) => Number(tile.getAttribute('data-tile'))))).sort((a, b) => a - b);
  const expectLit = async (page: Page, ownerId: string | null): Promise<void> => {
    const { properties } = state();
    const others = BOARD.map((tile) => tile.id).filter((id) => !properties[id] || properties[id].ownerId !== ownerId);
    await page.locator('[data-dimmed]').first().waitFor();
    assert.deepEqual(await dimmed(page), others);
  };
  const noneDimmed = async (page: Page): Promise<void> => {
    await page.locator('[data-dimmed]').first().waitFor({ state: 'detached' });
  };
  const players = ravi.getByRole('list', { name: 'Players' }).getByRole('button');
  const showOnBoard = ravi.getByRole('button', { name: 'Show on board' });
  await players.nth(1).click();
  await ravi.getByRole('dialog').getByText('You own nothing yet').waitFor();
  assert.equal(await showOnBoard.count(), 0, 'there is nothing of Ravi\'s to show');
  await ravi.keyboard.press('Escape');
  await players.nth(0).click();
  await showOnBoard.click();
  await ravi.getByRole('dialog').waitFor({ state: 'detached' });
  await expectLit(ravi, host().id);
  await ravi.locator('[data-tile="20"]').tap();
  await ravi.getByRole('dialog', { name: 'Community Chest' }).waitFor();
  await noneDimmed(ravi);
  await ravi.keyboard.press('Escape');
  await click(ravi, 'Deeds');
  await click(ravi, /^Available/);
  await showOnBoard.click();
  await ravi.locator('#drawer').waitFor({ state: 'detached' });
  await expectLit(ravi, null);
  await ravi.getByRole('button', { name: 'Deeds', exact: true }).tap();
  await ravi.locator('#drawer').waitFor();
  await noneDimmed(ravi);
  await click(ravi, 'My deeds');
  await click(ravi, 'Close drawer');

  // With a mouse or the keyboard, a player's row is enough.
  await asha.setViewportSize({ width: 1280, height: 800 });
  const own = asha.getByRole('list', { name: 'Players' }).getByRole('button').first();
  await own.hover();
  await expectLit(asha, host().id);
  await asha.mouse.move(5, 5);
  await noneDimmed(asha);
  await asha.keyboard.press('Shift');
  await own.focus();
  await expectLit(asha, host().id);
  await asha.keyboard.press('Escape');
  await noneDimmed(asha);
  await asha.setViewportSize({ width: 375, height: 667 });

  // Asha now owns Guwahati, Bhubaneswar and Patna.
  const patna = () => state().properties[4]!;
  await asha.getByRole('button', { name: /^Patna/ }).first().click();
  const press = async (name: RegExp, change: number, done: () => boolean): Promise<void> => {
    const before = host().cash;
    await asha.getByRole('dialog').getByRole('button', { name }).click();
    await until(String(name), done);
    assert.equal(host().cash - before, change, `${name} changed cash by the wrong amount`);
  };
  await press(/Build house/, -500, () => patna().buildingLevel === 1);
  assert.ok(await asha.getByRole('dialog').getByRole('button', { name: /Mortgage/ }).isDisabled(), 'cannot mortgage with a house');
  await press(/Sell building/, 250, () => patna().buildingLevel === 0);
  await press(/Mortgage/, 500, () => patna().mortgaged);
  await press(/Redeem/, -550, () => !patna().mortgaged);
  await asha.keyboard.press('Escape');

  const raviPasses = async (a: number, b: number): Promise<void> => {
    await click(asha, 'End turn');
    await until('it is Ravi\'s turn', () => state().currentPlayerId !== host().id);
    await roll(ravi, a, b);
    await until('Ravi can finish', () => managing() || buying());
    if (buying()) {
      await click(ravi, /^Buy/);
      await until('Ravi has bought', managing);
    }
    await click(ravi, 'End turn');
    await until('it is Asha\'s turn', () => state().currentPlayerId === host().id && state().phase === 'ROLL_DICE');
  };

  // Patna + 5 = Jail (just visiting), + 6 = Chance: the jail-free card. + 12 = Go to Jail.
  await raviPasses(1, 2);
  await roll(asha, 2, 3);
  await until('Asha is visiting', managing);
  await raviPasses(2, 3);
  await roll(asha, 1, 5);
  await until('Asha has the card', () => managing() && host().jailFreeCards === 1);
  await raviPasses(1, 2);
  await roll(asha, 6, 6);
  await until('Asha is jailed', () => managing() && host().jail.inJail);
  await raviPasses(1, 3);
  await click(asha, /Use card/);
  await until('the card frees Asha', () => !host().jail.inJail && host().jailFreeCards === 0);

  // Second visit: Jail + 9 = Club, + 9 = Go to Jail.
  await roll(asha, 4, 5);
  await until('Asha is at the Club', managing);
  await raviPasses(1, 2);
  await roll(asha, 4, 5);
  await until('Asha is jailed again', () => managing() && host().jail.inJail);
  await raviPasses(1, 2);
  const beforeFine = host().cash;
  await click(asha, /Pay ₹500/);
  await until('the fine frees Asha', () => !host().jail.inJail);
  assert.equal(beforeFine - host().cash, 500);

  await click(asha, 'Leave game');
  await asha.getByRole('dialog').getByRole('button', { name: 'Leave game' }).click();
  await until('Ravi wins', () => state().phase === 'GAME_OVER');
  await ravi.getByText('You win').or(ravi.getByText('Ravi wins')).first().waitFor();
  await asha.getByLabel('Your name').waitFor();

  assert.deepEqual(errors, []);
  console.log('Passed: leave room, sell, redeem, jail card, jail fine, unsold deeds, show on board and leave game, with no console errors');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
  await app.close();
}
