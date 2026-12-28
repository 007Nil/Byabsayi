/**
 * One person on a phone fills the room with bots and plays several rounds, auctions included, against
 * the real clock. A desktop window then does the same for a shorter while.
 */
import assert from 'node:assert/strict';
import type { BrowserContextOptions } from 'playwright-core';
import { assertNoSidewaysScroll, assertReachable, DESKTOP, PHONE, startGame } from './harness.js';
import { seededRng } from './policy.js';

const rupees = (amount: number): string => `₹${new Intl.NumberFormat('en-IN').format(amount)}`;

async function play(screen: string, settings: BrowserContextOptions, seed: number, turns: number): Promise<void> {
  const game = await startGame(
    {
      rng: seededRng(seed),
      botRng: seededRng(seed + 1),
      botTiming: { thinkMinMs: 350, thinkMaxMs: 700, offerPatienceMs: 2_000 },
      durations: { moveBaseMs: 1_000, cardMs: 800, auctionMs: 8_000 },
    },
    `bots-${screen}`,
  );
  const { state, until, shoot } = game;
  try {
    const page = await game.openPage(settings);
    const click = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
    await page.goto(game.url);
    await page.getByLabel('Your name').fill('Asha');
    await page.getByRole('radio', { name: 'Red' }).check({ force: true });
    await click('Create room');
    game.setCode((await page.getByTestId('room-code').textContent())!.trim());
    assert.ok(await page.getByRole('button', { name: 'Invite someone, or add a bot' }).isDisabled());
    await click('Add a bot');
    await until('one bot is in', () => state().players.length === 2);
    await click(`Remove ${state().players[1]!.name}`);
    await until('the bot is out', () => state().players.length === 1);
    await click(/^Fill \d seats with bots/);
    const { maxPlayers } = state().settings;
    await until('the room is full', () => state().players.length === maxPlayers);
    await page.getByRole('button', { name: /^Remove/ }).nth(maxPlayers - 2).waitFor();
    assert.equal(new Set(state().players.map((p) => p.name)).size, maxPlayers);
    await assertNoSidewaysScroll(page);
    await assertReachable(page, 'Start game');
    await shoot(page, 'lobby');
    await click('Start game');

    const myId = state().players[0]!.id;
    const seen = { auctions: 0, bids: 0, urgent: false, reset: false, results: 0 };
    let myTurns = 0;
    const tryClick = async (name: string | RegExp): Promise<boolean> => {
      const button = page.getByRole('button', { name, exact: typeof name === 'string' }).first();
      return button.click({ timeout: 1_500 }).then(() => true, () => false);
    };

    /** Bids once, then lets the clock run into its last seconds and bids again, so it has to be extended. */
    async function auction(): Promise<void> {
      const { pending } = state();
      if (pending?.type !== 'AUCTION') return;
      const { tileId } = pending.auction;
      const live = () => {
        const now = state().pending;
        return now?.type === 'AUCTION' && now.auction.tileId === tileId ? now.auction : null;
      };
      const canBid = () => {
        const now = live();
        return now !== null && !now.passedIds.includes(myId) && now.highBidderId !== myId;
      };
      seen.auctions += 1;
      await page.getByRole('timer').waitFor();
      if (!seen.reset) {
        // Quick raises, the custom amount and the pass button are all on screen.
        if (canBid()) {
          for (const name of [/^Bid ₹/, 'Pass']) await assertReachable(page, name).catch((error) => canBid() && Promise.reject(error));
          await page.waitForTimeout(1_500);
          await shoot(page, 'auction', 0);
        }
        await page.locator('[data-urgent]').waitFor({ timeout: 25_000 }).then(() => (seen.urgent = true), () => {});
        await shoot(page, 'auction-last-seconds', 0);
        const now = live();
        if (now && canBid()) {
          const amount = now.highBid + 300;
          await page.getByLabel('Your own amount').fill(String(amount)).catch(() => {});
          await tryClick('Place bid');
          if (state().pending?.type === 'AUCTION' && live()?.bids[myId]) {
            seen.bids += 1;
            seen.reset = await page.getByText('+time').waitFor({ timeout: 1_500 }).then(() => true, () => false);
            await shoot(page, 'auction-reset', 0);
          }
        }
      }
      while (canBid()) if (!(await tryClick('Pass'))) break;
      if (live()) {
        const blocked = page.getByTestId('cannot-bid');
        if (await blocked.isVisible()) await shoot(page, 'auction-cannot-bid', 0);
      }
      await until('the auction ends', () => live() === null, 30_000);
      if (await page.getByRole('status').filter({ hasText: / won | bid for / }).first().waitFor({ timeout: 2_000 }).then(() => true, () => false)) {
        seen.results += 1;
        await shoot(page, 'auction-result', 0);
      }
    }

    const mineToMove = (): boolean => {
      const { phase, pending, currentPlayerId } = state();
      if (pending?.type === 'DEBT_RESOLUTION') return pending.debts[0]?.debtorId === myId;
      return currentPlayerId === myId && phase !== 'MOVING' && pending?.type !== 'CARD';
    };
    while (myTurns < turns) {
      await until('the human is needed', () => state().pending?.type === 'AUCTION' || state().trades.some((t) => t.toId === myId) || mineToMove(), 90_000);
      const { phase, pending, version, trades } = state();
      if (pending?.type === 'AUCTION') await auction();
      else if (trades.some((t) => t.toId === myId)) {
        await shoot(page, 'bot-offer');
        await tryClick('Decline');
      } else if (pending?.type === 'DEBT_RESOLUTION') throw new Error('The human ran out of money; pick another seed');
      else if (pending?.type === 'BUY_OR_AUCTION') {
        await page.getByRole('button', { name: 'Send to auction' }).waitFor();
        await click(seen.reset ? /^Buy for/ : 'Send to auction');
        await until('the choice counts', () => state().version > version);
      } else if (phase === 'ROLL_DICE') {
        await assertReachable(page, /^Roll/);
        await click(/^Roll/);
        await until('the roll counts', () => state().version > version);
      } else if (phase === 'MANAGE_PROPERTIES') {
        await assertReachable(page, /^(End turn|Roll again)$/);
        if (myTurns === turns - 1) await shoot(page, 'game');
        await click(/^(End turn|Roll again)$/);
        await until('the turn moves on', () => state().version > version);
        myTurns += 1;
      }
    }
    assert.ok(seen.auctions > 0 && seen.urgent && seen.results > 0, `not every part of an auction was seen: ${JSON.stringify(seen)}`);
    assert.ok(seen.reset && seen.bids > 0, `the clock was never extended: ${JSON.stringify(seen)}`);
    const deeds = Object.values(state().properties).filter((p) => p.ownerId && p.ownerId !== myId).length;
    assert.ok(deeds > 0, 'the bots bought nothing');
    // Screens agree with the server about money.
    const label = page.getByRole('list', { name: 'Players' }).first();
    const me = state().players[0]!;
    await label.getByText(rupees(me.cash)).first().waitFor();
    if (screen === 'phone') {
      await page.setViewportSize({ width: 844, height: 390 });
      await assertNoSidewaysScroll(page);
      await shoot(page, 'landscape-game');
    }
    assert.deepEqual(game.errors, []);
    console.log(`Passed on ${screen}: ${maxPlayers - 1} bots, ${myTurns} turns, ${seen.auctions} auctions`);
    await game.finish();
  } catch (error) {
    await game.finish(error);
  }
}

await play('phone', PHONE, 5, 5);
if (!process.exitCode) await play('desktop', DESKTOP, 8, 3);
