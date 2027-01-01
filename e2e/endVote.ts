/**
 * Two people stop a full game early, one on a phone and one on a desktop. The first request is refused and
 * the game goes on; the second is agreed to during an auction, which is finished first. Then the host plays
 * on with only a bot, and ends that game alone.
 */
import assert from 'node:assert/strict';
import { wealthOf } from '@byabsayi/shared';
import type { Page } from 'playwright-core';
import { assertNoSidewaysScroll, assertReachable, assertWorth, DESKTOP, PHONE, scriptedRng, startGame } from './harness.js';

const { dice, rng } = scriptedRng('chance-14');
const game = await startGame(
  { rng, durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: 300 } },
  'endVote',
);
const { state, until, shoot } = game;
const JAIPUR = 7;
const SIZES = [[375, 667], [390, 664], [320, 568], [667, 375]] as const;

const rupees = (amount: number): string => `₹${new Intl.NumberFormat('en-IN').format(amount)}`;
const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const tray = (page: Page) => page.getByRole('region', { name: 'Ending the game' });
const news = (page: Page, text: string | RegExp) => page.getByRole('status').filter({ hasText: text }).first().waitFor();

/** The vote has to be readable and leave the board alone, however small the phone. */
async function onEverySize(page: Page, name: string, buttons: string[]): Promise<void> {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await tray(page).waitFor();
    await shoot(page, `${name}-${width}`);
    for (const button of buttons) await assertReachable(page, button);
    await assertNoSidewaysScroll(page);
    const box = (await tray(page).boundingBox())!;
    const tiles = await page.locator('[data-tile]').evaluateAll((all) => all.map((tile) => tile.getBoundingClientRect().toJSON() as DOMRect));
    const covers = tiles.some((tile) => tile.left < box.x + box.width - 1 && tile.right > box.x + 1 && tile.top < box.y + box.height - 1 && tile.bottom > box.y + 1);
    assert.equal(covers, false, `the vote covers the board at ${width}x${height}: ${JSON.stringify(box)}`);
  }
  await page.setViewportSize(PHONE.viewport!);
}

try {
  const [phone, desk] = [await game.openPage(PHONE), await game.openPage(DESKTOP)];
  await phone.goto(game.url);
  await phone.getByLabel('Your name').fill('Asha');
  await phone.getByRole('radio', { name: 'Red' }).check({ force: true });
  await click(phone, 'Create room');
  const code = (await phone.getByTestId('room-code').textContent())!.trim();
  game.setCode(code);
  await desk.goto(`${game.url}/?room=${code}`);
  await desk.getByLabel('Your name').fill('Ravi');
  await desk.getByRole('radio', { name: 'Blue' }).check({ force: true });
  await click(desk, 'Join room');
  await phone.getByText('Ravi').first().waitFor();
  await click(phone, 'Start game');

  // Leaving offers to end the game together first.
  await click(phone, 'Leave game');
  const leaving = phone.getByRole('dialog', { name: 'Leave this game?' });
  for (const [width, height] of SIZES) {
    await phone.setViewportSize({ width, height });
    // Turning the phone changes the layout, which closes the dialog.
    if ((await leaving.count()) === 0) await click(phone, 'Leave game');
    for (const name of ['Ask to end the game', 'Cancel', 'Leave game']) await leaving.getByRole('button', { name, exact: true }).click({ trial: true });
    await shoot(phone, `leave-${width}`);
  }
  await phone.setViewportSize(PHONE.viewport!);
  if ((await leaving.count()) === 0) await click(phone, 'Leave game');
  await leaving.getByRole('button', { name: 'Ask to end the game' }).click();
  await until('Asha has asked', () => state().endVote !== null);
  await news(desk, 'Asha asks to end the game');
  await tray(phone).getByText('1 of 2 agreed. Waiting for Ravi.').waitFor();
  await onEverySize(phone, 'waiting', ['Keep playing']);
  await tray(desk).getByRole('heading', { name: 'Asha asks to end the game' }).waitFor();
  await assertReachable(desk, 'End the game');
  await shoot(desk, 'question-desktop');
  await click(desk, 'Leave game');
  await desk.getByRole('button', { name: 'Agree to end the game' }).waitFor();
  await shoot(desk, 'leave-desktop');
  await desk.keyboard.press('Escape');

  // One refusal, and the game goes on.
  await click(desk, 'Keep playing');
  await news(phone, 'Ravi wants to keep playing');
  for (const page of [phone, desk]) await tray(page).waitFor({ state: 'detached' });
  await click(phone, 'Leave game');
  await leaving.getByRole('button', { name: 'Ask to end the game' }).click();
  await phone.getByText('You asked a short while ago').waitFor();
  dice.push(3, 4);
  await click(phone, 'Roll dice');
  await until('Asha can buy Jaipur', () => state().pending?.type === 'BUY_OR_AUCTION');
  await click(phone, /^Buy/);
  await until('Asha has Jaipur', () => state().phase === 'MANAGE_PROPERTIES');

  // Before voting, anyone can see what the others are worth.
  await desk.getByRole('list', { name: 'Players' }).getByRole('button').first().click();
  await desk.getByRole('dialog').getByText(`Worth ${rupees(wealthOf(state(), state().players[0]!.id).total)} in all`).waitFor();
  await desk.keyboard.press('Escape');

  await click(desk, 'Leave game');
  await click(desk, 'Ask to end the game');
  await tray(phone).getByRole('heading', { name: 'Ravi asks to end the game' }).waitFor();
  await onEverySize(phone, 'question', ['End the game', 'Keep playing', 'End turn']);

  // An offer that comes meanwhile takes one line, so that the turn can go on, and opens on request.
  await click(desk, 'Trade');
  await desk.getByRole('dialog').getByRole('region', { name: 'You get' }).getByRole('button', { name: /^Jaipur/ }).click();
  await desk.getByRole('dialog').getByLabel('You give: cash').fill('900');
  await click(desk, 'Send to Asha');
  await phone.getByRole('region', { name: 'Trade offers' }).waitFor();
  for (const [width, height] of SIZES) {
    await phone.setViewportSize({ width, height });
    for (const name of ['End the game', 'Keep playing', 'See offer', 'End turn', 'Deeds']) await assertReachable(phone, name);
    await assertNoSidewaysScroll(phone);
    await shoot(phone, `offer-${width}`);
    await click(phone, 'See offer');
    for (const name of ['End the game', 'Keep playing', 'Accept', 'Decline', 'Deeds']) await assertReachable(phone, name);
    await shoot(phone, `offer-open-${width}`);
    // Folds the offer again.
    await phone.reload();
    await phone.getByTestId('turn').waitFor();
  }
  await phone.setViewportSize({ width: 320, height: 568 });
  await click(phone, 'See offer');
  await click(phone, 'Decline');
  await click(phone, 'Deeds');
  for (const name of ['End the game', 'Keep playing']) await assertReachable(phone, name);
  await shoot(phone, 'drawer-320');
  await click(phone, 'Close drawer');
  await phone.setViewportSize(PHONE.viewport!);
  await click(phone, 'End turn');

  // Agreed during an auction, which goes to its end.
  dice.push(3, 5);
  await click(desk, 'Roll dice');
  await until('Ravi can buy Indore', () => state().pending?.type === 'BUY_OR_AUCTION');
  await click(desk, 'Send to auction');
  await click(phone, 'End the game');
  await until('all have agreed', () => state().endVote?.isAgreed === true);
  for (const page of [phone, desk]) await tray(page).getByText('It ends after this auction.').waitFor();
  assert.equal(await phone.getByRole('button', { name: 'Keep playing' }).count(), 0, 'agreement is final');
  await onEverySize(phone, 'agreed', ['Pass']);
  await shoot(desk, 'agreed-desktop');
  await click(desk, 'Bid ₹100');
  await until('Ravi has bid', () => state().pending?.type === 'AUCTION' && (state().pending as { auction: { highBid: number } }).auction.highBid === 100);
  await click(phone, 'Pass');
  await until('the game is over', () => state().phase === 'GAME_OVER');

  // The same ranking on both, by wealth.
  const [asha, ravi] = state().players.map((p) => ({ ...p, wealth: wealthOf(state(), p.id) }));
  assert.equal(state().properties[JAIPUR]!.ownerId, asha!.id);
  assert.deepEqual([asha!.place, ravi!.place], [2, 1]);
  for (const page of [phone, desk]) {
    const dialog = page.getByRole('dialog', { name: 'Final standings' });
    await dialog.getByRole('heading', { name: 'Ravi wins!' }).waitFor();
    await dialog.getByText('Ended by agreement').waitFor();
    const rows = await dialog.getByRole('listitem').allTextContents();
    assert.equal(rows.length, 2);
    for (const [i, player] of [ravi!, asha!].entries()) {
      for (const part of [player.name, rupees(player.wealth.total), rupees(player.wealth.cash), rupees(player.wealth.deeds)]) assert.ok(rows[i]!.includes(part), `${part} is missing from ${rows[i]}`);
    }
    assert.equal(await tray(page).count(), 0);
  }
  await shoot(desk, 'over-desktop');
  for (const [width, height] of SIZES) {
    await phone.setViewportSize({ width, height });
    const cut = await phone.getByRole('dialog').evaluate((dialog) => [dialog, ...dialog.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.outerHTML.slice(0, 80)));
    assert.deepEqual(cut, [], `the standings are cut off at ${width}x${height}`);
    await shoot(phone, `over-${width}`);
    await click(phone, 'See the board');
    for (const name of ['Play again', 'Standings', 'Back to home']) await assertReachable(phone, name);
    for (const player of [asha!, ravi!]) await assertWorth(phone, player.name, rupees(player.wealth.total));
    await shoot(phone, `over-board-${width}`);
    if (width === 375) {
      await click(phone, 'Wallets');
      await phone.getByRole('region', { name: 'Wallets' }).waitFor();
      for (const player of [asha!, ravi!]) await assertWorth(phone, player.name, rupees(player.wealth.total));
      await shoot(phone, 'over-wallets-375');
      await click(phone, 'Close drawer');
    }
    await click(phone, 'Standings');
  }
  await phone.setViewportSize(PHONE.viewport!);

  // With only a bot there is nobody to ask.
  await phone.getByRole('dialog').getByRole('button', { name: 'Play again' }).click();
  await click(desk, 'Leave room');
  await until('Ravi has left', () => state().phase === 'LOBBY' && state().players.length === 1);
  await click(phone, 'Add a bot');
  await until('a bot is in', () => state().players.length === 2);
  await click(phone, 'Start game');
  await phone.getByTestId('turn').waitFor();
  await click(phone, 'Leave game');
  await shoot(phone, 'leave-alone-phone');
  await leaving.getByRole('button', { name: 'End the game now' }).click();
  await phone.getByRole('dialog', { name: 'Final standings' }).waitFor();
  assert.equal(state().phase, 'GAME_OVER');

  assert.deepEqual(game.errors, []);
  console.log('Passed: a full game that one player keeps going and then both agree to end, and one ended alone against a bot');
  await game.finish();
} catch (error) {
  await game.finish(error);
}
