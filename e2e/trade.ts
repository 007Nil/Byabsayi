/**
 * Trades between a desktop and a phone through the real interface: propose, counter, accept, decline,
 * cancel and lapse. Then the phone is turned on its side, and a debt checks that "Raise cash" leads
 * somewhere. The dice are scripted, so every landing is known.
 */
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { assertNoSidewaysScroll, assertReachable, DESKTOP, PHONE, scriptedRng, startGame } from './harness.js';

const { dice, rng } = scriptedRng('chance-14');
const game = await startGame(
  {
    rng,
    durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: 300 },
    rateLimits: { tradeProposals: { max: 100, windowMs: 1_000 } },
  },
  'trade',
);
const { state, until, shoot } = game;
const [JAIPUR, INDORE, LUCKNOW] = [7, 8, 10];

const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const tray = (page: Page) => page.getByRole('region', { name: 'Trade offers' });
const news = (page: Page, text: string | RegExp) => page.getByRole('status').filter({ hasText: text }).first().waitFor();
const owner = (tileId: number) => state().players.find((p) => p.id === state().properties[tileId]?.ownerId)?.name;
const cash = () => state().players.map((p) => p.cash);

/** Fills in the open builder. Deeds are toggled, so name only those to change. */
async function compose(page: Page, give: { deeds?: string[]; cash?: number }, get: { deeds?: string[]; cash?: number }): Promise<void> {
  for (const [title, side] of [['You give', give], ['You get', get]] as const) {
    const column = page.getByRole('dialog').getByRole('region', { name: title });
    for (const deed of side.deeds ?? []) await column.getByRole('button', { name: new RegExp(`^${deed}`) }).click();
    if (side.cash !== undefined) await column.getByLabel(`${title}: cash`).fill(String(side.cash));
  }
}

const sendTo = async (page: Page, name: string): Promise<void> => {
  const count = state().version;
  await page.getByRole('dialog').getByRole('button', { name: `Send to ${name}` }).click();
  await until('the offer is open', () => state().version > count && state().trades.length > 0);
  await page.getByRole('dialog').waitFor({ state: 'detached' });
};

try {
  const [desk, phone] = [await game.openPage(DESKTOP), await game.openPage(PHONE)];
  await desk.goto(game.url);
  await desk.getByLabel('Your name').fill('Asha');
  await desk.getByRole('radio', { name: 'Red' }).check({ force: true });
  await click(desk, 'Create room');
  const code = (await desk.getByTestId('room-code').textContent())!.trim();
  game.setCode(code);
  await phone.goto(`${game.url}/?room=${code}`);
  await phone.getByLabel('Your name').fill('Ravi');
  await phone.getByRole('radio', { name: 'Blue' }).check({ force: true });
  await click(phone, 'Join room');
  await until('both are in', () => state().players.length === 2);
  await click(desk, 'Start game');

  const visit = async (page: Page, a: number, b: number): Promise<void> => {
    const turn = state().turn;
    dice.push(a, b);
    await click(page, 'Roll dice');
    await until('something to buy', () => state().pending?.type === 'BUY_OR_AUCTION');
    await click(page, /^Buy/);
    await until('bought', () => state().phase === 'MANAGE_PROPERTIES' && state().turn === turn);
  };
  const endTurn = async (page: Page): Promise<void> => {
    const { turn } = state();
    await click(page, 'End turn');
    await until('the next turn', () => state().turn === turn + 1);
  };
  await visit(desk, 3, 4);
  await endTurn(desk);
  await visit(phone, 3, 5);
  await endTurn(phone);
  await visit(desk, 1, 2);
  assert.deepEqual([JAIPUR, INDORE, LUCKNOW].map(owner), ['Asha', 'Ravi', 'Asha']);

  // Asha offers cash for the city that completes her set.
  await click(desk, 'Trade');
  assert.ok(await desk.getByRole('button', { name: 'Each side must give something.' }).isDisabled());
  await compose(desk, { cash: 1_500 }, { deeds: ['Indore'] });
  await desk.getByText('Completes your sky set').waitFor();
  await shoot(desk, 'builder-desktop');
  const { deadline } = state();
  await sendTo(desk, 'Ravi');
  assert.deepEqual(state().deadline, deadline, 'an offer must not extend the turn');
  await tray(desk).getByText('Waiting for Ravi').waitFor();
  await assertReachable(desk, 'Cancel offer');
  await assertReachable(desk, 'End turn');

  // Ravi's prompt leaves the turn and its countdown in view.
  await tray(phone).getByText('Asha offers you a trade').waitFor();
  await tray(phone).getByText('Completes Asha’s sky set').waitFor();
  for (const name of ['Accept', 'Decline', 'Counter']) await assertReachable(phone, name);
  const trayTop = (await tray(phone).boundingBox())!.y;
  for (const locator of [phone.getByTestId('turn'), phone.getByRole('timer')]) {
    const box = (await locator.boundingBox())!;
    assert.ok(box.y >= 0 && box.y + box.height <= trayTop, 'the offer hides the turn or its countdown');
  }
  await assertNoSidewaysScroll(phone);
  await shoot(desk, 'pending-desktop');
  await phone.waitForTimeout(4_200);
  await shoot(phone, 'incoming-phone');
  await click(phone, 'Wallets');
  await phone.getByRole('button', { name: 'See offer' }).waitFor();
  await shoot(phone, 'incoming-phone-drawer');
  await click(phone, 'See offer');

  // Ravi wants Jaipur too, and more money.
  await click(phone, 'Counter');
  const giving = phone.getByRole('dialog').getByRole('region', { name: 'You give' });
  assert.equal(await giving.getByRole('button', { name: /^Indore/ }).getAttribute('aria-pressed'), 'true', 'the counter starts from the offer');
  await compose(phone, {}, { deeds: ['Jaipur'], cash: 2_000 });
  await assertNoSidewaysScroll(phone);
  await assertReachable(phone, 'Send to Asha');
  await shoot(phone, 'builder-phone');
  const first = state().trades[0]!.id;
  await sendTo(phone, 'Asha');
  assert.equal(state().trades.length, 1);
  assert.notEqual(state().trades[0]!.id, first);
  await news(desk, 'Ravi made a counter-offer');
  await shoot(desk, 'incoming-desktop');
  await click(desk, 'Counter');
  await compose(desk, { deeds: ['Jaipur'], cash: 1_800 }, {});
  await sendTo(desk, 'Ravi');

  const before = cash();
  await click(phone, 'Accept');
  await until('Indore changes hands', () => owner(INDORE) === 'Asha');
  assert.deepEqual(cash(), [before[0]! - 1_800, before[1]! + 1_800]);
  assert.equal(owner(JAIPUR), 'Asha');
  await news(desk, 'Ravi accepted your trade');

  // Declined, then withdrawn, then left open until the turn ends.
  const offerJaipur = async (): Promise<void> => {
    await click(desk, 'Trade');
    await compose(desk, { deeds: ['Jaipur'] }, { cash: 900 });
    await sendTo(desk, 'Ravi');
  };
  await offerJaipur();
  await click(phone, 'Decline');
  await news(desk, 'Ravi declined your offer');
  await tray(desk).waitFor({ state: 'detached' });
  await offerJaipur();
  await click(desk, 'Cancel offer');
  await news(phone, 'Asha withdrew the offer');
  await offerJaipur();
  await endTurn(desk);
  await news(phone, 'Asha’s offer lapsed: the turn ended');
  await news(desk, 'Your offer to Ravi lapsed: the turn ended');
  assert.equal(state().trades.length, 0);

  // On Ravi's turn the desktop may still make him an offer, and he one to her. This time he takes the phone sideways.
  await phone.setViewportSize({ width: 844, height: 390 });
  await assertReachable(phone, 'Roll dice');
  await shoot(phone, 'landscape-roll');
  await visit(phone, 1, 3);
  await assertReachable(phone, 'End turn');
  await assertReachable(phone, 'Trade');
  await assertNoSidewaysScroll(phone);
  await click(desk, 'Trade');
  await compose(desk, { cash: 13_000 }, { cash: 1 });
  // Asha cannot promise what she no longer has.
  assert.ok(await desk.getByRole('button', { name: 'Asha does not have that much cash.' }).isDisabled());
  const spendable = cash()[0]! - 100;
  await compose(desk, { cash: spendable }, { cash: 0, deeds: ['Chandigarh'] });
  await sendTo(desk, 'Ravi');
  await tray(phone).getByText('Asha offers you a trade').waitFor();
  for (const name of ['Accept', 'Decline', 'Counter', 'End turn']) await assertReachable(phone, name);
  await phone.waitForTimeout(4_200);
  await shoot(phone, 'landscape-incoming');
  await click(phone, 'Counter');
  await assertReachable(phone, 'Send to Asha');
  await shoot(phone, 'landscape-builder');
  await phone.keyboard.press('Escape');
  await click(phone, 'Accept');
  await until('Asha is nearly broke', () => cash()[0] === 100);
  await endTurn(phone);
  await phone.setViewportSize(PHONE.viewport!);

  // Lucknow + 5 is Chance: pay ₹800. The deeds are already open, so they have to call attention to themselves.
  dice.push(2, 3);
  await click(desk, 'Roll dice');
  await until('Asha is in debt', () => state().pending?.type === 'DEBT_RESOLUTION');
  // Raising cash needs her own deeds, whichever list she was reading.
  await click(desk, /^Available/);
  await desk.locator('[data-unsold]').first().waitFor();
  await click(desk, 'Raise cash');
  await desk.locator('[data-nudged]').waitFor();
  assert.equal(await desk.getByRole('button', { name: 'My deeds' }).getAttribute('aria-pressed'), 'true');
  assert.ok(await desk.evaluate(() => document.activeElement?.hasAttribute('data-deed')), 'a deed should have the focus');
  await shoot(desk, 'raise-cash-desktop', 100);

  assert.deepEqual(game.errors, []);
  console.log('Passed: propose, counter, accept, decline, cancel and lapse between desktop and phone, landscape, raise cash');
  await game.finish();
} catch (error) {
  await game.finish(error);
}
