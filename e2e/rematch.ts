/**
 * Three people finish a game and play again. One of them has left for good, and the server restarts
 * between the end of the game and the host's decision.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { wealthOf } from '@byabsayi/shared';
import type { Page } from 'playwright-core';
import type { SavedRoom } from '../server/src/rooms/savedState.js';
import { assertNoSidewaysScroll, assertReachable, assertWorth, DESKTOP, PHONE, scriptedRng, startGame } from './harness.js';

const folder = mkdtempSync(join(tmpdir(), 'byabsayi-e2e-'));
const saveFile = join(folder, 'games.json');
const { dice, rng } = scriptedRng('chance-14');
const game = await startGame(
  {
    rng,
    saveFile,
    durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: 300 },
  },
  'rematch',
);
const { state, until, shoot } = game;

const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const rupees = (amount: number): string => `₹${new Intl.NumberFormat('en-IN').format(amount)}`;
const seats = () => state().players.map((p) => p.name);

try {
  const [phone, desk, third] = [await game.openPage(PHONE), await game.openPage(DESKTOP), await game.openPage(DESKTOP)];
  await phone.goto(game.url);
  await phone.getByLabel('Your name').fill('Asha');
  await phone.getByRole('radio', { name: 'Red' }).check({ force: true });
  await click(phone, 'Create room');
  const code = (await phone.getByTestId('room-code').textContent())!.trim();
  game.setCode(code);
  for (const [page, name, colour] of [[desk, 'Ravi', 'Blue'], [third, 'Meera', 'Green']] as const) {
    await page.goto(`${game.url}/?room=${code}`);
    await page.getByLabel('Your name').fill(name);
    await page.getByRole('radio', { name: colour }).check({ force: true });
    await click(page, 'Join room');
    await page.getByText('Waiting for Asha').waitFor();
  }
  await click(phone, 'Start game');
  dice.push(3, 4);
  await click(phone, 'Roll dice');
  await until('Asha can buy Jaipur', () => state().pending?.type === 'BUY_OR_AUCTION');
  await click(phone, /^Buy/);
  await click(phone, 'End turn');
  await click(third, 'Leave game');
  await third.getByRole('dialog').getByRole('button', { name: 'Leave game' }).click();
  await until('Meera is out', () => state().players[2]!.bankrupt);

  // Losing everything takes long, so the save file takes Ravi's money. Asha gets enough for a total of six digits.
  await game.restart({}, 300, () => {
    const saved = JSON.parse(readFileSync(saveFile, 'utf8')) as { rooms: SavedRoom[] };
    saved.rooms[0]!.state.players[0]!.cash = 120_000;
    saved.rooms[0]!.state.players[1]!.cash = 100;
    writeFileSync(saveFile, JSON.stringify(saved));
  });
  await until('both are back', () => state().players.filter((p) => p.connected).length === 2);
  dice.push(4, 2);
  await click(desk, 'Roll dice');
  await until('Ravi owes the tax', () => state().pending?.type === 'DEBT_RESOLUTION');
  await click(desk, 'Declare bankruptcy');
  await desk.getByRole('dialog').getByRole('button', { name: 'Go bankrupt' }).click();
  await until('Asha wins', () => state().phase === 'GAME_OVER');

  await phone.getByRole('dialog').getByRole('button', { name: 'Play again' }).waitFor();
  await desk.getByRole('dialog').getByText('Waiting for Asha to play again').waitFor();
  assert.equal(await desk.getByRole('button', { name: 'Play again' }).count(), 0, 'only the host may start again');
  // The last one left is shown with all she is worth, not only her cash. The others have nothing any more.
  const asha = wealthOf(state(), state().players[0]!.id);
  assert.ok(asha.cash >= 120_000 && asha.deeds > 0);
  for (const page of [phone, desk]) {
    const rows = await page.getByRole('dialog').getByRole('listitem').allTextContents();
    assert.equal(rows.length, 3);
    for (const part of ['Asha', `Cash ${rupees(asha.cash)}, deeds ${rupees(asha.deeds)}`]) assert.ok(rows[0]!.includes(part), `${part} is missing from ${rows[0]}`);
    assert.ok(rows[0]!.endsWith(rupees(asha.total)), `${rupees(asha.total)} is missing from ${rows[0]}`);
    for (const row of rows.slice(1)) assert.match(row, /Bankrupt$/);
  }
  await shoot(phone, 'over-phone');
  await shoot(desk, 'over-desktop');

  await game.restart();
  await until('both are back again', () => state().players.filter((p) => p.connected).length === 2);
  await phone.getByText('Connection lost').waitFor({ state: 'detached' });
  await click(phone, 'See the board');
  await click(desk, 'See the board');
  await assertWorth(desk, 'Asha', rupees(asha.total));
  for (const [width, height] of [[375, 667], [320, 568], [667, 375]] as const) {
    await phone.setViewportSize({ width, height });
    // Turning the phone changes the layout, which shows the standings again.
    if (width > height) await click(phone, 'See the board');
    await assertWorth(phone, 'Asha', rupees(asha.total));
    await assertReachable(phone, 'Play again');
    await assertReachable(phone, 'Back to home');
    await assertNoSidewaysScroll(phone);
    await shoot(phone, `board-${width}`);
  }
  await phone.setViewportSize(PHONE.viewport!);
  await shoot(desk, 'board-desktop');
  await phone.getByRole('dialog').getByRole('button', { name: 'Play again' }).click();

  for (const page of [phone, desk]) assert.equal((await page.getByTestId('room-code').textContent())!.trim(), code);
  await desk.getByText('Waiting for Asha to start the game').waitFor();
  assert.deepEqual(seats(), ['Asha', 'Ravi']);
  await shoot(phone, 'lobby-phone');
  await shoot(desk, 'lobby-desktop');

  // Meera's old seat is gone, but the invitation still works. A bot joins too.
  await third.goto(`${game.url}/?room=${code}`);
  await third.getByLabel('Your name').fill('Meera');
  await click(third, 'Join room');
  await third.getByText('Waiting for Asha').waitFor();
  await click(phone, 'Add a bot');
  await until('all four are in', () => state().players.length === 4);

  await click(phone, 'Start game');
  for (const page of [phone, desk, third]) await page.getByTestId('turn').waitFor();
  assert.ok(state().players.every((p) => p.cash === state().settings.startingCash && p.position === 0 && !p.bankrupt));
  assert.ok(Object.values(state().properties).every((p) => p.ownerId === null));
  assert.equal(await desk.getByRole('dialog').count(), 0, 'something of the last game is still open');
  dice.push(3, 4);
  await click(phone, 'Roll dice');
  await until('the new game is being played', () => state().players[0]!.position === 7);
  await shoot(desk, 'new-game-desktop', 1_500);

  // Reported for whatever the pages asked for while the server was down.
  assert.deepEqual(game.errors.filter((error) => !/WebSocket connection to .* failed|ERR_CONNECTION_REFUSED/.test(error)), []);
  console.log('Passed: play again with the same room, also after a restart, without the player who left');
  await game.finish();
} catch (error) {
  await game.finish(error);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
