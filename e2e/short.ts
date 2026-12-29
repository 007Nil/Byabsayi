/**
 * A short game on a phone and a desktop: chosen in the lobby, played through its last two rounds, ended
 * by wealth and started again. Also what makes a phone comfortable: the title of the tab, the screen that
 * stays on, and the icon for the home screen.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SHORT_GAME_ROUNDS, wealthOf } from '@byabsayi/shared';
import type { Page } from 'playwright-core';
import type { SavedRoom } from '../server/src/rooms/savedState.js';
import { assertNoSidewaysScroll, assertReachable, DESKTOP, PHONE, scriptedRng, startGame } from './harness.js';

const folder = mkdtempSync(join(tmpdir(), 'byabsayi-e2e-'));
const saveFile = join(folder, 'games.json');
const { dice, rng } = scriptedRng('chance-14');
const game = await startGame(
  { rng, saveFile, durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: 300 } },
  'short',
);
const { state, until, shoot } = game;
const rupees = (amount: number): string => `₹${new Intl.NumberFormat('en-IN').format(amount)}`;
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const title = (page: Page, expected: string) => page.waitForFunction((text) => document.title === text, expected);

/**
 * Counts the screen locks a page holds, because a browser without a screen may refuse real ones. A string,
 * because the tool that runs this file adds helpers to functions which the page would not have.
 */
const COUNT_LOCKS = `
  window.locks = 0;
  Object.defineProperty(navigator, 'wakeLock', {
    value: {
      async request() {
        window.locks += 1;
        return {
          released: false,
          async release() {
            if (!this.released) window.locks -= 1;
            this.released = true;
          },
        };
      },
    },
  });
`;
const locks = (page: Page) => page.evaluate(() => (window as unknown as { locks: number }).locks);

try {
  const [phone, desk] = [await game.openPage(PHONE), await game.openPage(DESKTOP)];
  for (const page of [phone, desk]) await page.addInitScript(COUNT_LOCKS);
  await phone.goto(game.url);

  // The icon and the manifest are served as what they are, and Chrome finds nothing wrong with them.
  for (const [selector, type] of [['link[rel=manifest]', 'application/manifest+json'], ['link[rel=apple-touch-icon]', 'image/png']] as const) {
    const href = (await phone.locator(selector).getAttribute('href'))!;
    const reply = await phone.request.get(`${game.url}${href}`);
    assert.equal(reply.status(), 200);
    assert.ok(reply.headers()['content-type']?.startsWith(type), `${href} is ${reply.headers()['content-type']}`);
  }
  const devtools = await phone.context().newCDPSession(phone);
  const manifest = await devtools.send('Page.getAppManifest');
  assert.deepEqual(manifest.errors, []);
  for (const { src } of (JSON.parse(manifest.data!) as { icons: { src: string }[] }).icons) assert.equal((await phone.request.get(`${game.url}${src}`)).status(), 200);

  await phone.getByLabel('Your name').fill('Asha');
  await phone.getByRole('radio', { name: 'Red' }).check({ force: true });
  await click(phone, 'Create room');
  const code = (await phone.getByTestId('room-code').textContent())!.trim();
  game.setCode(code);
  await desk.goto(`${game.url}/?room=${code}`);
  await desk.getByLabel('Your name').fill('Ravi');
  await desk.getByRole('radio', { name: 'Blue' }).check({ force: true });
  await click(desk, 'Join room');

  // The full game is the default. The host changes it with the keyboard; the guest only sees it.
  await desk.getByText('Played until one player is left').waitFor();
  assert.equal(await desk.getByRole('radio').count(), 0, 'only the host may choose the length');
  assert.ok(await phone.getByRole('radio', { name: 'Full game' }).isChecked());
  await phone.getByRole('radio', { name: 'Full game' }).focus();
  await phone.keyboard.press('ArrowRight');
  await until('the short game is chosen', () => state().settings.roundLimit === SHORT_GAME_ROUNDS);
  await phone.getByRole('radio', { name: `Short, ${SHORT_GAME_ROUNDS} rounds`, checked: true }).waitFor({ state: 'attached' });
  await desk.getByText(`Short game: the richest after ${SHORT_GAME_ROUNDS} rounds wins`).waitFor();
  await shoot(phone, 'lobby-phone');
  await shoot(desk, 'lobby-desktop');
  await assertReachable(phone, 'Start game');
  await title(phone, 'Byabsayi');
  assert.equal(await locks(phone), 0);
  await click(phone, 'Start game');
  for (const page of [phone, desk]) await page.getByTestId('round').filter({ hasText: `Round 1/ of ${SHORT_GAME_ROUNDS}` }).waitFor();
  await title(phone, 'Your turn - Byabsayi');
  await title(desk, 'Byabsayi');
  assert.deepEqual([await locks(phone), await locks(desk)], [1, 1], 'the screen has to stay on during a game');

  // Eighteen rounds pass in the save file: Asha has built, and Ravi has the cash.
  await game.restart({}, 300, () => {
    const saved = JSON.parse(readFileSync(saveFile, 'utf8')) as { rooms: SavedRoom[] };
    const { state: old } = saved.rooms[0]!;
    Object.assign(old, { round: SHORT_GAME_ROUNDS - 1, turn: 2 * (SHORT_GAME_ROUNDS - 2) + 1 });
    for (const player of old.players) player.position = 9;
    old.players[0]!.cash = 2_000;
    for (const [tileId, buildingLevel] of [[1, 5], [3, 4], [4, 4]] as const) old.properties[tileId] = { ownerId: old.players[0]!.id, buildingLevel, mortgaged: false };
    old.properties[5] = { ownerId: old.players[1]!.id, buildingLevel: 0, mortgaged: true };
    old.players[1]!.cash = 9_000;
    writeFileSync(saveFile, JSON.stringify(saved));
  });
  await until('both are back', () => state().players.every((p) => p.connected));
  for (const page of [phone, desk]) await page.getByText('Connection lost').waitFor({ state: 'detached' });
  await phone.getByTestId('round').filter({ hasText: 'Round 19' }).waitFor();
  for (const [width, height] of [[375, 667], [320, 568], [667, 375]] as const) {
    await phone.setViewportSize({ width, height });
    await assertNoSidewaysScroll(phone);
    const overlaps = await phone.evaluate(() => {
      const boxes = [...document.querySelectorAll('header > *')].filter((e) => getComputedStyle(e).position !== 'absolute').map((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return range.getBoundingClientRect();
      });
      return boxes.some((box, i) => i > 0 && box.left < boxes[i - 1]!.right - 1);
    });
    assert.equal(overlaps, false, `the round runs into something at ${width}x${height}`);
    await shoot(phone, `round-${width}`);
  }
  await phone.setViewportSize(PHONE.viewport!);

  // What somebody is worth can be seen during the game.
  await desk.getByRole('list', { name: 'Players' }).getByRole('button').first().click();
  await desk.getByRole('dialog').getByText(`Worth ${rupees(wealthOf(state(), state().players[0]!.id).total)} in all`).waitFor();
  await shoot(desk, 'worth-desktop');
  await desk.keyboard.press('Escape');

  /** From Jail to the Club, and then back to jail: nothing to buy or pay on the way. */
  const quietTurn = async (page: Page): Promise<void> => {
    dice.push(4, 5);
    const id = state().currentPlayerId;
    await click(page, 'Roll dice');
    await until('the move is over', () => state().phase === 'MANAGE_PROPERTIES' && state().currentPlayerId === id);
    await click(page, 'End turn');
    await until('the turn is over', () => state().currentPlayerId !== id || state().phase === 'GAME_OVER');
  };
  await quietTurn(phone);
  await title(desk, 'Your turn - Byabsayi');
  await title(phone, 'Byabsayi');
  await quietTurn(desk);
  await phone.getByText('Last round! The richest player at its end wins.').waitFor();
  for (const page of [phone, desk]) await page.getByTestId('round').filter({ hasText: 'Last round' }).waitFor();
  await shoot(phone, 'last-round-phone');
  await shoot(desk, 'last-round-desktop');
  // This time both are sent to jail, which ends a turn like any other.
  await quietTurn(phone);
  await quietTurn(desk);
  await until('the game is over', () => state().phase === 'GAME_OVER');

  const [asha, ravi] = state().players.map((p) => ({ ...p, wealth: wealthOf(state(), p.id) }));
  assert.deepEqual([asha!.place, ravi!.place, state().round], [1, 2, SHORT_GAME_ROUNDS]);
  for (const page of [phone, desk]) {
    const dialog = page.getByRole('dialog', { name: 'Final standings' });
    await dialog.getByRole('heading', { name: 'Asha wins!' }).waitFor();
    await dialog.getByText(`Richest after ${SHORT_GAME_ROUNDS} rounds`).waitFor();
    const rows = await dialog.getByRole('listitem').allTextContents();
    assert.equal(rows.length, 2);
    for (const [i, player] of [asha!, ravi!].entries()) {
      for (const part of [player.name, rupees(player.wealth.total), rupees(player.wealth.cash), rupees(player.wealth.deeds)]) assert.ok(rows[i]!.includes(part), `${part} is missing from ${rows[i]}`);
    }
    assert.ok(rows[0]!.includes(`buildings ${rupees(asha!.wealth.buildings)}`));
    await title(page, 'Byabsayi');
    assert.equal(await locks(page), 0, 'the screen may turn off after the game');
  }
  await assertNoSidewaysScroll(phone);
  await shoot(phone, 'over-phone');
  await shoot(desk, 'over-desktop');
  for (const [width, height] of [[320, 568], [667, 375]] as const) {
    await phone.setViewportSize({ width, height });
    const cut = await phone.getByRole('dialog').evaluate((dialog) => [dialog, ...dialog.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.outerHTML.slice(0, 80)));
    assert.deepEqual(cut, [], `the standings are cut off at ${width}x${height}`);
    await shoot(phone, `over-${width}`);
  }
  await phone.setViewportSize(PHONE.viewport!);
  await click(phone, 'See the board');
  await shoot(phone, 'over-board-phone');
  await assertReachable(phone, 'Play again');
  await click(phone, 'Play again');
  await until('the lobby is open again', () => state().phase === 'LOBBY');
  await phone.getByRole('radio', { name: `Short, ${SHORT_GAME_ROUNDS} rounds`, checked: true }).waitFor({ state: 'attached' });
  await click(phone, 'Start game');
  await desk.getByTestId('round').filter({ hasText: 'Round 1/' }).waitFor();

  // Reported for whatever the pages asked for while the server was down.
  assert.deepEqual(game.errors.filter((error) => !/WebSocket connection to .* failed|ERR_CONNECTION_REFUSED/.test(error)), []);
  console.log('Passed: a short game from the lobby to the ranking and again, the title, the screen lock and the home screen icon');
  await game.finish();
} catch (error) {
  await game.finish(error);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
