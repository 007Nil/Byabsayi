/**
 * The host, on a phone and then on a desktop, mutes a player and removes others: from the lobby, in the
 * middle of their turn, and while they are away. Bots play on, and nobody removed can come back.
 */
import assert from 'node:assert/strict';
import type { BrowserContextOptions, Page } from 'playwright-core';
import { assertNoSidewaysScroll, assertReachable, DESKTOP, PHONE, scriptedRng, startGame } from './harness.js';

const NOTICE = /The host removed you from their room/;

async function play(screen: string, hostScreen: BrowserContextOptions, guestScreen: BrowserContextOptions): Promise<void> {
  const { dice, rng } = scriptedRng('chance-14');
  const game = await startGame(
    {
      rng,
      maxRoomsPerAddress: 4,
      botTiming: { thinkMinMs: 300, thinkMaxMs: 400, offerPatienceMs: 1_000 },
      durations: { decisionMs: 600_000, graceMs: 600_000, auctionMs: 600_000, moveBaseMs: 50, moveStepMs: 0, cardMs: 300 },
    },
    `removal-${screen}`,
  );
  const { state, until, shoot } = game;
  const isPhone = (page: Page): boolean => page.viewportSize()!.width < 1024;
  const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
  const player = (name: string) => state().players.find((p) => p.name === name)!;
  const row = (page: Page, name: string) => page.getByRole('list', { name: 'Players' }).first().getByRole('button', { name: new RegExp(`^${name}|${name}`) }).first();
  /** Opens a player's card and confirms their removal with the keyboard alone. */
  const removeInGame = async (page: Page, name: string): Promise<void> => {
    await row(page, name).click();
    await page.getByRole('dialog').getByRole('button', { name: `Remove ${name}` }).focus();
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('dialog', { name: `Remove ${name}?` });
    await confirm.getByText('A bot will play on in their seat').waitFor();
    await shoot(page, `confirm-${name}`);
    await confirm.getByRole('button', { name: 'Remove', exact: true }).focus();
    await page.keyboard.press('Enter');
  };

  try {
    const host = await game.openPage(hostScreen);
    await host.goto(game.url);
    await host.getByLabel('Your name').fill('Asha');
    await host.getByRole('radio', { name: 'Red' }).check({ force: true });
    await click(host, 'Create room');
    const code = (await host.getByTestId('room-code').textContent())!.trim();
    game.setCode(code);
    const enter = async (page: Page, name: string, colour: string): Promise<void> => {
      await page.goto(`${game.url}/?room=${code}`);
      await page.getByLabel('Your name').fill(name);
      await page.getByRole('radio', { name: colour }).check({ force: true });
      await click(page, 'Join room');
    };
    const guests: Page[] = [];
    for (const [name, colour] of [['Ravi', 'Blue'], ['Meera', 'Green'], ['Kabir', 'Yellow']] as const) {
      const page = await game.openPage(guestScreen);
      await enter(page, name, colour);
      await page.getByText('Waiting for Asha').waitFor();
      guests.push(page);
    }
    const [ravi, meera, kabir] = guests as [Page, Page, Page];

    // From the lobby. Changing one's mind is possible until the end.
    assert.equal(await ravi.getByRole('button', { name: /^Remove/ }).count(), 0, 'only the host may remove players');
    await click(host, 'Remove Kabir');
    await host.getByRole('dialog', { name: 'Remove Kabir?' }).getByText('They cannot come back to this room.').waitFor();
    await shoot(host, 'confirm-lobby');
    await host.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    assert.equal(state().players.length, 4);
    await click(host, 'Remove Kabir');
    await host.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await kabir.getByRole('status').filter({ hasText: NOTICE }).waitFor();
    await until('Kabir is out', () => state().players.length === 3);
    await shoot(kabir, 'removed');
    assert.equal(await kabir.getByText('You still have a seat').count(), 0);
    await enter(kabir, 'Kabir again', 'Yellow');
    await kabir.getByRole('alert').filter({ hasText: 'The host removed you from this room' }).waitFor();
    await shoot(kabir, 'refused');
    assert.equal(state().players.length, 3);
    await shoot(host, 'lobby');
    await assertNoSidewaysScroll(host);

    // Muting hides what was said and what follows, for one player only.
    await click(host, 'Start game');
    const say = async (page: Page, text: string): Promise<void> => {
      if ((await page.getByLabel('Message', { exact: true }).count()) === 0) await click(page, /^Chat/);
      await page.getByLabel('Message', { exact: true }).fill(text);
      await page.keyboard.press('Enter');
      await page.getByRole('list', { name: 'Messages' }).getByText(text).waitFor();
    };
    await say(ravi, 'first from Ravi');
    await say(meera, 'first from Meera');
    await host.getByLabel('2 unread').waitFor();
    const { version } = state();
    await row(host, 'Ravi').click();
    await host.getByText('Nobody is told').waitFor();
    await shoot(host, 'player-card');
    await host.getByRole('dialog').getByRole('button', { name: 'Mute Ravi' }).click();
    await host.getByRole('dialog').getByRole('button', { name: 'Unmute Ravi' }).waitFor();
    await host.keyboard.press('Escape');
    await host.getByLabel('1 unread').waitFor();
    await say(ravi, 'second from Ravi');
    await say(meera, 'second from Meera');
    await host.getByLabel('2 unread').waitFor();
    await click(host, /^Chat/);
    const messages = host.getByRole('list', { name: 'Messages' });
    await messages.getByText('second from Meera').waitFor();
    assert.equal(await messages.getByText('from Ravi').count(), 0, 'a muted player is heard');
    await host.getByText('You muted Ravi.').waitFor();
    await shoot(host, 'muted-chat');
    await assertNoSidewaysScroll(host);
    await meera.getByRole('list', { name: 'Messages' }).getByText('second from Ravi').waitFor();
    assert.equal(state().version, version, 'muting must not reach the server');
    // It outlives a reload, which the server's chat does not.
    await host.reload();
    await host.getByTestId('turn').waitFor();
    await say(ravi, 'third from Ravi');
    await click(host, /^Chat/);
    await host.getByText('You muted Ravi.').waitFor();
    assert.equal(await messages.getByText('third from Ravi').count(), 0);
    await click(host, 'Unmute Ravi');
    await messages.getByText('third from Ravi').waitFor();
    for (const page of [host, ravi, meera]) if (isPhone(page)) await click(page, 'Close drawer');

    // In the middle of a turn: Ravi has to decide on Jaipur, and the bot does it for him.
    dice.push(4, 5);
    await click(host, 'Roll dice');
    await until('Asha is on Jail', () => state().phase === 'MANAGE_PROPERTIES');
    await click(host, 'End turn');
    dice.push(3, 4);
    await click(ravi, 'Roll dice');
    await until('Ravi decides', () => state().pending?.type === 'BUY_OR_AUCTION');
    await removeInGame(host, 'Ravi');
    await ravi.getByRole('status').filter({ hasText: NOTICE }).waitFor();
    await meera.getByText('Ravi was removed by the host. A bot plays on.').waitFor();
    await shoot(host, 'taken-over');
    await until('the bot bought Jaipur and ended its turn', () => state().currentPlayerId === player('Meera').id);
    assert.equal(state().properties[7]?.ownerId, player('Ravi').id);
    assert.ok(player('Ravi').isBot);
    await row(host, 'Ravi').click();
    assert.equal(await host.getByRole('button', { name: /^(Remove|Mute) Ravi/ }).count(), 0, 'the bot cannot be removed or muted');
    await host.keyboard.press('Escape');
    await ravi.reload();
    await ravi.getByRole('button', { name: 'Create room' }).waitFor();

    // While away, on her own turn. She hears of it when she returns.
    const address = meera.url();
    await meera.goto('about:blank');
    await until('Meera is away', () => !player('Meera').connected);
    dice.push(4, 5);
    await removeInGame(host, 'Meera');
    await until('the bot ended Meera’s turn', () => state().currentPlayerId === player('Asha').id);
    await meera.goto(address);
    await meera.getByRole('status').filter({ hasText: NOTICE }).waitFor();
    await shoot(meera, 'removed-while-away');

    // The host goes on against the bots.
    await assertReachable(host, 'Roll dice');
    dice.push(4, 5);
    await click(host, 'Roll dice');
    await until('the game goes on', () => state().phase === 'MANAGE_PROPERTIES' && player('Asha').position === 18);
    await assertNoSidewaysScroll(host);
    await shoot(host, 'only-bots-left');

    assert.deepEqual(game.errors, []);
    console.log(`Passed with the host on a ${screen}: removing from the lobby, in a turn and while away, and muting`);
    await game.finish();
  } catch (error) {
    await game.finish(error);
  }
}

await play('phone', PHONE, DESKTOP);
if (!process.exitCode) await play('desktop', DESKTOP, PHONE);
