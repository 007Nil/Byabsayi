import { SHORT_GAME_ROUNDS, wealthOf } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { Client, startApp } from './client.js';
import { durations, Game } from './helpers.js';
import { checkInvariants, checkSavable } from './invariants.js';

const LIMIT = SHORT_GAME_ROUNDS;
const short = (players = 3) => new Game(players, { roundLimit: LIMIT });
const away = (playerId: string) => ({ type: 'SET_CONNECTED', playerId, connected: false }) as const;

/** The start of the last round, with p0 to roll. */
const lastRound = (players = 3) => short(players).arrange((s) => Object.assign(s, { round: LIMIT, turn: (LIMIT - 1) * players + 1 }));

/** A turn that ends on Jail, where nothing happens. */
const quietTurn = (game: Game) => game.place(game.current.id, 6).roll(1, 2).endTurn();

describe('rounds', () => {
  it('begin when the turn comes back to the first seat still in the game', () => {
    const game = short();
    expect(game.state.round).toBe(1);
    const rounds: number[] = [];
    for (let i = 0; i < 7; i++) rounds.push(quietTurn(game).state.round);
    expect(rounds).toEqual([1, 1, 2, 2, 2, 3, 3]);
  });

  it('do not count extra rolls, but do count turns missed by a player who is away', () => {
    const game = short(2).place('p0', 5).roll(2, 2).endTurn();
    expect(game.state).toMatchObject({ round: 1, currentPlayerId: 'p0', phase: 'ROLL_DICE' });
    quietTurn(game).do(away('p1')).expire();
    expect(game.eventTypes()).toContain('TURN_SKIPPED');
    expect(game.state).toMatchObject({ round: 2, currentPlayerId: 'p0' });
  });

  it('are shorter once somebody is out, also in the middle of their turn', () => {
    // p0 leaves during their own turn in round 2, so round 3 begins with p1.
    const game = short();
    for (let i = 0; i < 3; i++) quietTurn(game);
    game.do({ type: 'FORFEIT', playerId: 'p0' });
    expect(game.state).toMatchObject({ round: 2, currentPlayerId: 'p1' });
    quietTurn(quietTurn(game));
    expect(game.state).toMatchObject({ round: 3, currentPlayerId: 'p1' });
    // The last seat goes out on its own turn, which ends the round.
    quietTurn(game).do({ type: 'ROLL', playerId: 'p2' }, 1, 2);
    expect(new Game(3).do({ type: 'FORFEIT', playerId: 'p2' }).state.round).toBe(1);
  });

  it('are counted in a normal game too, which never ends by them', () => {
    const game = new Game(2).arrange((s) => Object.assign(s, { round: LIMIT, turn: 2 * LIMIT - 1 }));
    quietTurn(quietTurn(game));
    expect(game.state).toMatchObject({ round: LIMIT + 1, phase: 'ROLL_DICE' });
    expect(game.eventTypes()).not.toContain('ROUND_STARTED');
  });
});

describe('the end of a short game', () => {
  it('comes after everyone’s last turn, and ranks the players by wealth', () => {
    const game = short().arrange((s) => Object.assign(s, { round: LIMIT - 1, turn: 3 * (LIMIT - 1) }));
    game.arrange((s) => void (s.currentPlayerId = 'p2'));
    quietTurn(game);
    expect(game.events).toContainEqual({ type: 'ROUND_STARTED', round: LIMIT });
    expect(game.state.log.at(-1)!.text).toBe('The last round begins. The richest player at its end wins.');
    game.cash('p0', 100).give('p0', [1, 3, 4], { buildingLevel: 5 }).cash('p1', 3_000).cash('p2', 3_100);
    quietTurn(quietTurn(game));
    expect(game.state.phase).toBe('ROLL_DICE');
    quietTurn(game);
    expect(game.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p0', round: LIMIT, pending: null, deadline: null });
    expect(game.state.players.map((p) => p.place)).toEqual([1, 3, 2]);
    expect(game.state.players.every((p) => !p.bankrupt)).toBe(true);
    expect(game.events).toContainEqual({ type: 'GAME_OVER', winnerId: 'p0' });
    expect(game.state.log.at(-1)!.text).toBe(`20 rounds are over. p0 wins with ₹${wealthOf(game.state, 'p0').total.toLocaleString('en-IN')}!`);
    checkInvariants(game.state);
    expect(game.rejects({ type: 'ROLL', playerId: 'p0' })).toBe('WRONG_PHASE');
  });

  it('waits for the extra roll, the auction and the debt of the last turn', () => {
    const game = quietTurn(lastRound(2)).give('p0', [14]);
    // Doubles, to Jaipur, which goes to auction.
    game.place('p1', 5).roll(1, 1).do({ type: 'DECLINE', playerId: 'p1' });
    game.do({ type: 'BID', playerId: 'p0', tileId: 7, amount: 100 });
    expect(game.do({ type: 'PASS', playerId: 'p1', tileId: 7 }).endTurn().state.phase).toBe('ROLL_DICE');
    // Then rent they cannot pay without mortgaging.
    game.give('p1', [5]).cash('p1', 1).place('p1', 11).roll(1, 2);
    expect(game.debts[0]).toMatchObject({ debtorId: 'p1', creditorId: 'p0' });
    game.do({ type: 'MORTGAGE', playerId: 'p1', tileId: 5 }).do({ type: 'SETTLE_DEBT', playerId: 'p1' });
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
    game.endTurn();
    expect(game.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p0', properties: { 7: { ownerId: 'p0' }, 5: { mortgaged: true } } });
    checkInvariants(game.state);
  });

  it('lets open offers lapse', () => {
    const game = quietTurn(lastRound(2)).place('p1', 6).roll(1, 2);
    const nothing = { cash: 0, tileIds: [], jailFreeCards: 0 };
    game.give('p1', [7]).do({ type: 'TRADE_PROPOSE', playerId: 'p1', toId: 'p0', give: { ...nothing, tileIds: [7] }, receive: { ...nothing, cash: 5 } });
    game.endTurn();
    expect(game.state).toMatchObject({ phase: 'GAME_OVER', trades: [], properties: { 7: { ownerId: 'p1' } } });
    expect(game.events).toContainEqual(expect.objectContaining({ type: 'TRADE_CANCELLED', reason: 'TURN_ENDED' }));
    checkInvariants(game.state);
  });

  it('comes at once if the last to move goes bankrupt, or leaves, or is away', () => {
    const bankrupt = quietTurn(quietTurn(lastRound())).give('p0', [14]).cash('p2', 1).place('p2', 12).roll(1, 1);
    bankrupt.do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p2' });
    expect(bankrupt.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p0' });
    expect(bankrupt.state.players.map((p) => p.place)).toEqual([1, 2, 3]);
    checkInvariants(bankrupt.state);

    const left = quietTurn(quietTurn(lastRound())).do({ type: 'FORFEIT', playerId: 'p2' });
    // Equal in everything else, so the later seat is ahead.
    expect(left.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p1' });
    checkInvariants(left.state);

    const gone = quietTurn(quietTurn(lastRound())).do(away('p2')).expire();
    // Somebody who missed the last turn is still ranked.
    expect(gone.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p2' });
    checkInvariants(gone.state);
  });

  it('comes early if only one player is left', () => {
    const game = short(2).do({ type: 'FORFEIT', playerId: 'p1' });
    expect(game.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p0', round: 1 });
    expect(game.state.log.at(-1)!.text).toBe('p0 wins the game!');
    checkInvariants(game.state);
  });

  it('leads back to a lobby that keeps the setting', () => {
    const game = quietTurn(quietTurn(lastRound(2)));
    game.do({ type: 'REMATCH', playerId: 'p0' });
    expect(game.state).toMatchObject({ phase: 'LOBBY', round: 0, settings: { roundLimit: LIMIT } });
    checkSavable(game.state);
    expect(game.do({ type: 'START', playerId: 'p0' }).state).toMatchObject({ round: 1, turn: 1 });
    // A player who came second is not left out for not being bankrupt.
    expect(game.state.players.map((p) => p.place)).toEqual([null, null]);
  });

  it('gives a host who then goes away the usual grace period', () => {
    const game = quietTurn(quietTurn(lastRound(2))).do(away('p0'));
    expect(game.state.deadline).toMatchObject({ kind: 'LOBBY_GRACE', at: game.now + durations.graceMs });
    expect(game.expire().player('p1').isHost).toBe(true);
  });
});

describe('choosing the length', () => {
  it('is for the host, in the lobby', () => {
    const game = new Game(2, { started: false });
    expect(game.state.settings.roundLimit).toBeNull();
    const choose = (playerId: string, roundLimit: typeof LIMIT | null) => ({ type: 'SET_ROUND_LIMIT', playerId, roundLimit }) as const;
    expect(game.rejects(choose('p1', LIMIT))).toBe('NOT_HOST');
    expect(game.do(choose('p0', LIMIT)).state.settings.roundLimit).toBe(LIMIT);
    expect(game.do(choose('p0', null)).state.settings.roundLimit).toBeNull();
    expect(game.do({ type: 'START', playerId: 'p0' }).rejects(choose('p0', LIMIT))).toBe('GAME_IN_PROGRESS');
  });

  it('works over sockets, with nothing but the two lengths accepted', async () => {
    const { url } = await startApp({ rateLimits: { hostActions: { max: 3, windowMs: 60_000 } } });
    const host = await new Client(url).create();
    const guest = await new Client(url).join(host.seat.roomCode);
    for (const payload of [undefined, null, {}, { roundLimit: 19 }, { roundLimit: '20' }, { roundLimit: -1 }, { roundLimit: 1e9 }]) {
      expect(await host.raw('room:setRoundLimit', payload), JSON.stringify(payload)).toMatchObject({ code: 'INVALID_PAYLOAD' });
    }
    expect(await guest.send('room:setRoundLimit', { roundLimit: LIMIT })).toMatchObject({ code: 'NOT_HOST' });
    expect(await host.send('room:setRoundLimit', { roundLimit: LIMIT })).toEqual({ ok: true });
    await guest.until((s) => s.settings.roundLimit === LIMIT);
    await host.tell('room:start');
    await guest.until((s) => s.round === 1);
    expect(await host.send('room:setRoundLimit', { roundLimit: null })).toMatchObject({ code: 'GAME_IN_PROGRESS' });
    await host.send('room:setRoundLimit', { roundLimit: null });
    expect(await host.send('room:setRoundLimit', { roundLimit: null })).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await new Client(url).send('room:setRoundLimit', { roundLimit: null })).toMatchObject({ code: 'NOT_IN_ROOM' });
  });
});
