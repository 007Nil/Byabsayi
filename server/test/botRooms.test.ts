import type { GameState } from '@byabsayi/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppOptions } from '../src/app.js';
import { seededRandom } from './invariants.js';
import { Client, diceScript, FAST, startApp, WAIT_MS } from './client.js';

const QUICK_BOTS = { thinkMinMs: 1, thinkMaxMs: 3, offerPatienceMs: 40 };

const seededRng = (seed: number) => {
  const random = seededRandom(seed);
  return { die: () => 1 + Math.floor(random() * 6), int: (max: number) => Math.floor(random() * max) };
};

afterEach(() => vi.restoreAllMocks());

async function tableWithBots(bots: number, options: Partial<AppOptions> = {}, maxPlayers = 6) {
  const { app, url } = await startApp({ botTiming: QUICK_BOTS, botRng: seededRng(3), ...options });
  const host = await new Client(url).create(maxPlayers);
  for (let i = 0; i < bots; i++) expect(await host.tell('room:addBot')).toEqual({ ok: true });
  return { app, url, host };
}

const me = (client: Client, state: GameState = client.state) => state.players.find((p) => p.id === client.seat.playerId)!;

describe('adding bots', () => {
  it('is for the host, in the lobby, up to the seat limit', async () => {
    const { url, host } = await tableWithBots(2, {}, 4);
    const guest = await new Client(url).join(host.seat.roomCode);
    expect(await guest.tell('room:addBot')).toMatchObject({ ok: false, code: 'NOT_HOST' });
    expect(await host.tell('room:addBot')).toMatchObject({ ok: false, code: 'ROOM_FULL' });

    const [bot] = host.state.players.filter((p) => p.isBot);
    expect(await guest.send('room:removeBot', { playerId: bot!.id })).toMatchObject({ code: 'NOT_HOST' });
    expect(await host.send('room:removeBot', { playerId: guest.seat.playerId })).toMatchObject({ code: 'NOT_ALLOWED' });
    expect(await host.raw('room:removeBot', {})).toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(await host.send('room:removeBot', { playerId: bot!.id })).toEqual({ ok: true });
    await host.until((s) => s.players.length === 3);

    expect(await host.tell('room:start')).toEqual({ ok: true });
    expect(await host.tell('room:addBot')).toMatchObject({ code: 'GAME_IN_PROGRESS' });
    expect(await new Client(url).tell('room:addBot')).toMatchObject({ code: 'NOT_IN_ROOM' });
  });

  it('gives nobody a way into a bot\'s seat', async () => {
    const { url, host } = await tableWithBots(1);
    const bot = host.state.players.find((p) => p.isBot)!;
    for (const playerToken of [bot.id, '', 'undefined']) {
      expect(await new Client(url).send('room:rejoin', { roomCode: host.seat.roomCode, playerToken })).toMatchObject({ ok: false });
    }
    expect(host.pushed.join()).not.toMatch(/token/i);
  });
});

describe('playing with bots', () => {
  it('takes a human through several rounds, with bots answering offers, and leaks nothing', async () => {
    const warn = vi.spyOn(console, 'warn');
    const { app, host } = await tableWithBots(3, { rng: seededRng(11), rateLimits: { tradeProposals: { max: 1_000, windowMs: 1_000 } } });
    await host.tell('room:start');
    const { playerId } = host.seat;
    const live = () => app.rooms.get(host.seat.roomCode)!.publicState;
    let myTurns = 0;
    let answered = 0;
    // The human buys everything, passes in auctions and makes one silly offer a turn.
    while (myTurns < 8) {
      await vi.waitFor(() => {
        const { phase, pending, currentPlayerId } = live();
        const auction = pending?.type === 'AUCTION' && pending.auction.bidderIds.includes(playerId) && !pending.auction.passedIds.includes(playerId) && pending.auction.highBidderId !== playerId;
        const mine = currentPlayerId === playerId && phase !== 'MOVING' && pending?.type !== 'CARD' && pending?.type !== 'AUCTION';
        if (phase !== 'GAME_OVER' && !auction && !mine) throw new Error(`Waiting in ${phase}`);
      }, { timeout: WAIT_MS, interval: 1 });
      const state = live();
      expect(state.phase).not.toBe('GAME_OVER');
      if (state.pending?.type === 'AUCTION') await host.send('auction:pass', { tileId: state.pending.auction.tileId });
      else if (state.phase === 'ROLL_DICE') await host.tell('turn:roll');
      else if (state.pending?.type === 'BUY_OR_AUCTION') await host.tell(me(host, state).cash > 5_000 ? 'property:buy' : 'property:decline');
      else if (state.phase === 'MANAGE_PROPERTIES') {
        const target = Object.entries(state.properties).find(([, p]) => p.ownerId && p.ownerId !== playerId && p.buildingLevel === 0);
        if (target) {
          const none = { cash: 0, tileIds: [], jailFreeCards: 0 };
          const offer = { toId: target[1].ownerId!, give: { ...none, cash: 1 }, receive: { ...none, tileIds: [Number(target[0])] } };
          if ((await host.send('trade:propose', offer)).ok) {
            await vi.waitFor(() => expect(live().trades.filter((t) => t.fromId === playerId)).toEqual([]), { timeout: WAIT_MS });
            expect(live().properties[Number(target[0])]?.ownerId).toBe(target[1].ownerId);
            answered += 1;
          }
        }
        for (const trade of live().trades.filter((t) => t.toId === playerId)) await host.send('trade:respond', { tradeId: trade.id, accept: false });
        if (await host.tell('turn:end').then((r) => r.ok)) myTurns += 1;
      } else throw new Error(`The human is stuck in ${state.phase}`);
    }
    expect(answered).toBeGreaterThan(2);
    expect(host.state.players.filter((p) => p.isBot).every((p) => p.connected && !p.isHost)).toBe(true);
    // A bot whose request the server refuses has misjudged the rules.
    expect(warn).not.toHaveBeenCalled();
    expect(host.pushed.join('\n')).not.toMatch(/"(secret|decks|heldJailCards|stepSeq|tradeSeq|stepEndsAt|pausedAt|playerToken|token)"/);
  }, 30_000);

  it('goes on for a human who is out but watching, and waits while they are away', async () => {
    const { app, url, host } = await tableWithBots(2, { rng: seededRng(21) });
    await host.tell('room:start');
    const live = () => app.rooms.get(host.seat.roomCode)!.publicState;
    await loseEverything(host, live);
    expect(me(host, live())).toMatchObject({ bankrupt: true, connected: true, cash: 0 });
    const { turn } = live();
    await vi.waitFor(() => expect(live().turn).toBeGreaterThan(turn + 5), { timeout: WAIT_MS });

    // Closing the page stops the bots; coming back starts them again.
    host.socket.disconnect();
    await vi.waitFor(() => expect(live().deadline).toBeNull(), { timeout: WAIT_MS });
    const { version } = live();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(live().version).toBe(version);
    const again = new Client(url);
    expect(await again.rejoin(host.seat)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(live().version).toBeGreaterThan(version + 20), { timeout: WAIT_MS });

    // Nobody is left to watch, so the room goes at once.
    expect(await again.tell('room:leave')).toEqual({ ok: true });
    expect(app.rooms.size).toBe(0);
  }, 30_000);

  it('cleans up when the last human leaves, or stays away', async () => {
    const quit = await tableWithBots(3, { lifetimes: { idleMs: 100 } });
    await quit.host.tell('room:leave');
    expect(quit.app.rooms.size).toBe(0);

    const left = new Client(quit.url);
    await left.create();
    await left.tell('room:addBot');
    await left.tell('room:start');
    await left.tell('room:leave');
    expect(quit.app.rooms.size).toBe(0);

    const gone = await new Client(quit.url).create();
    await gone.tell('room:addBot');
    await gone.tell('room:start');
    gone.socket.disconnect();
    await vi.waitFor(() => expect(quit.app.rooms.size).toBe(0), { timeout: WAIT_MS });
  });

  it('never lets a bot take over an absent player\'s seat: they still forfeit', async () => {
    const { app, url, host } = await tableWithBots(1, { rng: seededRng(4), durations: { ...FAST, graceMs: 20 } });
    const guest = await new Client(url).join(host.seat.roomCode);
    await host.tell('room:start');
    guest.socket.disconnect();
    const live = () => app.rooms.get(host.seat.roomCode)!.publicState;
    const absent = () => live().players.find((p) => p.id === guest.seat.playerId)!;
    await vi.waitFor(async () => {
      // The host only keeps the game moving.
      const { pending } = live();
      if (pending?.type === 'BUY_OR_AUCTION') await host.tell('property:decline');
      if (pending?.type === 'AUCTION') await host.send('auction:pass', { tileId: pending.auction.tileId });
      await host.tell('debt:settle');
      await host.tell('turn:roll');
      await host.tell('turn:end');
      expect(absent().bankrupt).toBe(true);
    }, { timeout: 10_000, interval: 5 });
    expect(absent()).toMatchObject({ isBot: false, skippedTurns: 3, position: 0 });
  }, 15_000);
});

/** Gives every rupee to a bot each turn until something has to be paid, then declares bankruptcy. */
async function loseEverything(client: Client, live: () => GameState): Promise<void> {
  const { playerId } = client.seat;
  const none = { cash: 0, tileIds: [], jailFreeCards: 0 };
  for (let step = 0; step < 5_000; step++) {
    const state = live();
    const player = me(client, state);
    if (player.bankrupt) return;
    const { pending } = state;
    if (pending?.type === 'DEBT_RESOLUTION' && pending.debts[0]!.debtorId === playerId) await client.tell('debt:bankrupt');
    else if (pending?.type === 'AUCTION' && !pending.auction.passedIds.includes(playerId)) {
      await client.send('auction:pass', { tileId: pending.auction.tileId });
    } else if (state.currentPlayerId === playerId && pending?.type === 'BUY_OR_AUCTION') await client.tell('property:decline');
    else if (state.currentPlayerId === playerId && state.phase === 'ROLL_DICE') await client.tell('turn:roll');
    else if (state.currentPlayerId === playerId && state.phase === 'MANAGE_PROPERTIES') {
      if (player.cash > 500) {
        const toId = state.players.find((p) => p.isBot && !p.bankrupt)!.id;
        await client.send('trade:propose', { toId, give: { ...none, cash: player.cash }, receive: { ...none, cash: 1 } });
        await vi.waitFor(() => expect(me(client, live()).cash).toBe(1), { timeout: WAIT_MS });
      }
      await client.tell('turn:end');
    } else await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('The human never went bankrupt');
}

describe('a bot whose move is refused', () => {
  it('is not asked again, and the deadline moves the game on', async () => {
    // This dice source fails once, exactly when the bot rolls.
    const { dice, rng } = diceScript();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, host } = await tableWithBots(1, { rng, durations: { ...FAST, decisionMs: 250 } });
    await host.tell('room:start');
    dice.push(4, 5);
    await host.tell('turn:roll');
    await host.until((s) => s.phase === 'MANAGE_PROPERTIES');
    await host.tell('turn:end');
    const live = () => app.rooms.get(host.seat.roomCode)!.publicState;
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(error).toHaveBeenCalledTimes(1);
    dice.push(4, 5);
    await vi.waitFor(() => expect(live().turn).toBeGreaterThan(2), { timeout: WAIT_MS });
  });
});

describe('trading over sockets', () => {
  const none = { cash: 0, tileIds: [] as number[], jailFreeCards: 0 };

  it('proposes, counters and accepts between two people, with identities taken from the connection', async () => {
    const { dice, rng } = diceScript();
    const { app, url } = await startApp({ rng, rateLimits: { tradeProposals: { max: 4, windowMs: 60_000 } } });
    const host = await new Client(url).create();
    const guest = await new Client(url).join(host.seat.roomCode);
    await host.tell('room:start');
    dice.push(3, 4);
    await host.tell('turn:roll');
    await host.until((s) => s.pending?.type === 'BUY_OR_AUCTION');
    await host.tell('property:buy');

    const offer = { toId: guest.seat.playerId, give: { ...none, tileIds: [7] }, receive: { ...none, cash: 1_000 } };
    expect(await host.send('trade:propose', offer)).toEqual({ ok: true });
    await guest.until((s) => s.trades.length === 1);
    const original = guest.state.trades[0]!;
    expect(original).toMatchObject({ fromId: host.seat.playerId, toId: guest.seat.playerId });
    expect(await host.send('trade:respond', { tradeId: original.id, accept: true })).toMatchObject({ code: 'NOT_ALLOWED' });
    expect(await guest.send('trade:cancel', { tradeId: original.id })).toMatchObject({ code: 'NOT_ALLOWED' });

    const counter = { toId: host.seat.playerId, give: { ...none, cash: 800 }, receive: { ...none, tileIds: [7] }, counterTo: original.id };
    expect(await guest.send('trade:propose', counter)).toEqual({ ok: true });
    await host.until((s) => s.trades[0]?.fromId === guest.seat.playerId);
    expect(await guest.send('trade:respond', { tradeId: original.id, accept: true })).toMatchObject({ code: 'TRADE_CLOSED' });
    expect(await host.send('trade:respond', { tradeId: host.state.trades[0]!.id, accept: true })).toEqual({ ok: true });
    await guest.until((s) => s.properties[7]?.ownerId === guest.seat.playerId);
    expect(guest.state.players.map((p) => p.cash)).toEqual([15_000 - 1_200 + 800, 14_200]);

    const bad: unknown[] = [
      undefined, {}, { ...offer, give: { ...none, cash: -1 } }, { ...offer, give: { ...none, cash: 1.5 } }, { ...offer, give: { ...none, cash: '5' } },
      { ...offer, give: { ...none, tileIds: [7, 7] } }, { ...offer, give: { ...none, tileIds: [99] } }, { ...offer, give: { cash: 1 } },
      { ...offer, toId: 5 }, { ...offer, receive: { ...none, jailFreeCards: -1 } },
    ];
    for (const payload of bad) expect(await host.raw('trade:propose', payload), JSON.stringify(payload)).toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(await host.raw('trade:respond', { tradeId: 'x' })).toMatchObject({ code: 'INVALID_PAYLOAD' });

    // Refused offers count too, and coming back on a new connection does not reset the count.
    const replies = [];
    for (let i = 0; i < 4; i++) replies.push(await host.send('trade:propose', offer));
    expect(replies.map((r) => !r.ok && r.code)).toEqual(['NOT_OWNER', 'NOT_OWNER', 'NOT_OWNER', 'RATE_LIMITED']);
    const again = new Client(url);
    await again.rejoin(host.seat);
    expect(await again.send('trade:propose', offer)).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await new Client(url).send('trade:propose', offer)).toMatchObject({ code: 'NOT_IN_ROOM' });
    expect(app.rooms.size).toBe(1);
  });
});
