import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SeatCredentials } from '@byabsayi/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { PlayerIntent } from '../src/engine/types.js';
import type { SavedRoom } from '../src/rooms/savedState.js';
import { Client, diceScript, FAST, startApp, startedPair, WAIT_MS } from './client.js';
import { durations, Game } from './helpers.js';
import { checkInvariants, checkSavable } from './invariants.js';

const remove = (targetId: string, playerId = 'p0') => ({ type: 'REMOVE_PLAYER', playerId, targetId }) as const satisfies PlayerIntent;
const connect = (playerId: string, connected: boolean) => ({ type: 'SET_CONNECTED', playerId, connected }) as const;
const NOTHING = { cash: 0, tileIds: [] as number[], jailFreeCards: 0 };

/** p1's turn, with p1 owning a full set with houses and a mortgaged deed. */
const p1sTurn = (players = 3) =>
  new Game(players).place('p0', 6).roll(1, 2).endTurn().give('p1', [1, 3, 4], { buildingLevel: 2 }).give('p1', [5], { mortgaged: true }).cash('p1', 4_321).place('p1', 12);

function expectBot(game: Game, playerId: string): void {
  expect(game.player(playerId)).toMatchObject({ isBot: true, isHost: false, connected: true, graceEndsAt: null, bankrupt: false });
  expect(game.events).toContainEqual({ type: 'PLAYER_REMOVED', playerId, takenOver: true });
  checkInvariants(game.state);
  checkSavable(game.state);
}

describe('removing a player', () => {
  it('is only for the host, and only for another person who is still there', () => {
    const game = new Game(3, { started: false }).do({ type: 'ADD_BOT', playerId: 'p0', botId: 'bot' });
    for (const state of [game, game.do({ type: 'START', playerId: 'p0' })]) {
      expect(state.rejects(remove('p2', 'p1'))).toBe('NOT_HOST');
      expect(state.rejects(remove('p0', 'p1'))).toBe('NOT_HOST');
      for (const targetId of ['p0', 'bot', 'stranger']) expect(state.rejects(remove(targetId))).toBe('NOT_ALLOWED');
    }
    expect(game.do({ type: 'FORFEIT', playerId: 'p2' }).rejects(remove('p2'))).toBe('NOT_ALLOWED');
    // Not a second time: the seat is a bot's now.
    expect(game.do(remove('p1')).rejects(remove('p1'))).toBe('NOT_ALLOWED');
  });

  it('frees the seat in the lobby, also for somebody who is away', () => {
    const game = new Game(3, { started: false }).do(connect('p2', false)).do(remove('p2')).do(remove('p1'));
    expect(game.state.players.map((p) => p.id)).toEqual(['p0']);
    expect(game.state.deadline).toBeNull();
    expect(game.events).toEqual([{ type: 'PLAYER_REMOVED', playerId: 'p1', takenOver: false }]);
    game.add('p1');
    expect(game.state.players).toHaveLength(2);
  });

  it('puts a bot in the seat, with all the player had, and leaves the turn where it was', () => {
    const game = p1sTurn();
    const before = game.state;
    game.do(remove('p1'));
    expectBot(game, 'p1');
    const { isBot: _isBot, ...kept } = before.players[1]!;
    expect(game.player('p1')).toMatchObject(kept);
    expect(game.state).toMatchObject({ properties: before.properties, currentPlayerId: 'p1', phase: 'ROLL_DICE', turn: before.turn, round: before.round });
    expect(game.state.log.at(-1)!.text).toBe('p0 removed p1. A bot plays on in that seat.');
  });

  it('works at each point of their turn', () => {
    const buying = p1sTurn().place('p1', 4).roll(1, 2);
    expect(buying.state.pending?.type).toBe('BUY_OR_AUCTION');
    expectBot(buying.do(remove('p1')), 'p1');
    buying.do({ type: 'BUY', playerId: 'p1' });
    expect(buying.state.properties[7]?.ownerId).toBe('p1');

    const moving = p1sTurn().do({ type: 'ROLL', playerId: 'p1' }, 1, 2);
    expectBot(moving.do(remove('p1')), 'p1');
    expect(moving.expire().state.phase).toBe('ACTION_REQUIRED');

    const jailed = p1sTurn().jail('p1', 1);
    expectBot(jailed.do(remove('p1')), 'p1');
    expect(jailed.do({ type: 'JAIL_PAY', playerId: 'p1' }).player('p1').jail.inJail).toBe(false);
  });

  it('keeps their bids in an auction, and lets the bot go on bidding', () => {
    const game = p1sTurn().place('p1', 4).roll(1, 2).do({ type: 'DECLINE', playerId: 'p1' }).do({ type: 'BID', playerId: 'p1', tileId: 7, amount: 500 });
    const { auction } = game;
    game.do(remove('p1'));
    expectBot(game, 'p1');
    expect(game.auction).toEqual(auction);
    game.do({ type: 'BID', playerId: 'p2', tileId: 7, amount: 600 }).do({ type: 'BID', playerId: 'p1', tileId: 7, amount: 700 });
    game.do({ type: 'PASS', playerId: 'p2', tileId: 7 }).do({ type: 'PASS', playerId: 'p0', tileId: 7 });
    expect(game.state.properties[7]?.ownerId).toBe('p1');
  });

  it('ends the offers they made and were made, and no others', () => {
    const game = p1sTurn(4).give('p0', [7]).roll(1, 5);
    game.arrange((s) => Object.assign(s, { phase: 'MANAGE_PROPERTIES', pending: null }));
    const offer = (playerId: string, toId: string) => ({ type: 'TRADE_PROPOSE', playerId, toId, give: { ...NOTHING, cash: 10 }, receive: { ...NOTHING, cash: 20 } }) as const;
    game.do(offer('p1', 'p0')).do(offer('p2', 'p1')).do(offer('p3', 'p1'));
    const kept = structuredClone(game.state);
    game.do(remove('p2'));
    expect(game.state.trades.map((t) => t.fromId)).toEqual(['p1', 'p3']);
    game.state = kept;
    game.do(remove('p1'));
    expect(game.state.trades).toEqual([]);
    const reasons = game.events.flatMap((e) => (e.type === 'TRADE_CANCELLED' ? [e.reason] : []));
    expect(reasons).toEqual(['PLAYER_LEFT', 'PLAYER_LEFT', 'PLAYER_LEFT']);
    expectBot(game, 'p1');
    // The bot may trade from now on, as itself.
    expect(game.do(offer('p0', 'p1')).state.trades).toHaveLength(1);
  });

  it('leaves the bot with their debt, whoever it is owed to', () => {
    const game = p1sTurn().give('p2', [14]).cash('p1', 5).roll(1, 1);
    expect(game.debts[0]).toMatchObject({ debtorId: 'p1', creditorId: 'p2' });
    const { debts } = game;
    game.do(remove('p1'));
    expectBot(game, 'p1');
    expect(game.debts).toEqual(debts);
    // And still pays one who is removed while waiting for the money.
    game.do(remove('p2'));
    expectBot(game, 'p2');
    game.do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p1' });
    expect(game.state.properties[5]?.ownerId).toBe('p2');
  });

  it('gives the bot a full decision when it is waited for, even if the player had overrun the time', () => {
    const game = p1sTurn();
    game.now = game.state.deadline!.at - 10;
    // Their grace period reaches beyond the end of the step.
    game.do(connect('p1', false));
    game.now += 1_000;
    game.do(remove('p1'));
    expect(game.state.deadline).toMatchObject({ kind: 'DECISION', at: game.now + durations.decisionMs });
    // Anybody else's time stays as it is.
    const { deadline } = game.state;
    game.now += 500;
    expect(game.do(remove('p2')).state.deadline).toEqual(deadline);
  });

  it('starts the clock again if the game only waited for them', () => {
    // The host is out and watches, and the last person playing is away.
    const game = p1sTurn(2).do({ type: 'FORFEIT', playerId: 'p1' });
    expect(game.state.phase).toBe('GAME_OVER');
    const paused = new Game(2, { started: false }).do({ type: 'ADD_BOT', playerId: 'p0', botId: 'bot' }).do({ type: 'START', playerId: 'p0' }).give('bot', [14]).cash('p0', 1).place('p0', 12).roll(1, 1);
    paused.do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' }).do(connect('p1', false));
    expect(paused.player('p0').isHost).toBe(true);
    expect(paused.state.deadline).toBeNull();
    paused.now += 100_000;
    paused.do(remove('p1'));
    expectBot(paused, 'p1');
    // Only bots are left, and play on because the host watches.
    expect(paused.state.deadline!.at).toBeGreaterThanOrEqual(paused.now + durations.decisionMs);
    expect(paused.do(connect('p0', false)).state.deadline).toBeNull();
  });

  it('sends away somebody who is out of the game, or whose game is over, without a bot', () => {
    const game = p1sTurn().give('p0', [14]).cash('p1', 5).roll(1, 1).do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p1' });
    game.do(remove('p1'));
    expect(game.player('p1')).toMatchObject({ isBot: false, connected: false, graceEndsAt: null, bankrupt: true, place: 3 });
    expect(game.events).toContainEqual({ type: 'PLAYER_REMOVED', playerId: 'p1', takenOver: false });
    checkInvariants(game.state);

    game.do({ type: 'FORFEIT', playerId: 'p2' });
    const over = new Game(3).do({ type: 'FORFEIT', playerId: 'p1' });
    over.arrange((s) => Object.assign(s.players[2]!, { bankrupt: true, place: 2 })).arrange((s) => Object.assign(s, { phase: 'GAME_OVER', winnerId: 'p0' }));
    over.arrange((s) => void (s.players[0]!.place = 1)).do(remove('p2'));
    expect(over.state).toMatchObject({ phase: 'GAME_OVER', winnerId: 'p0' });
    expect(over.do({ type: 'REMATCH', playerId: 'p0' }).state.players.map((p) => p.id)).toEqual(['p0']);
  });

  it('is up to the new host once the host has changed, and never makes the bot host', () => {
    const game = new Game(3).do(connect('p0', false));
    game.now += durations.graceMs;
    game.expire();
    expect(game.player('p1').isHost).toBe(true);
    game.do(connect('p0', true));
    expect(game.rejects(remove('p1'))).toBe('NOT_HOST');
    expectBot(game.do(remove('p0', 'p1')), 'p0');
    game.do({ type: 'FORFEIT', playerId: 'p1' });
    expect(game.player('p2').isHost).toBe(true);
    expect(game.do({ type: 'FORFEIT', playerId: 'p2' }).state.phase).toBe('GAME_OVER');
    expect(game.state).toMatchObject({ winnerId: 'p0' });
    checkInvariants(game.state);
  });

  it('keeps the bot for the next game', () => {
    const game = new Game(3).do(remove('p1')).do({ type: 'FORFEIT', playerId: 'p2' }).do({ type: 'FORFEIT', playerId: 'p1' });
    expect(game.do({ type: 'REMATCH', playerId: 'p0' }).state.players.map((p) => p.id)).toEqual(['p0']);
    const played = new Game(2).do(remove('p1')).cash('p0', 1).give('p1', [14]).place('p0', 12).roll(1, 1).do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    expect(played.do({ type: 'REMATCH', playerId: 'p0' }).state.players.map((p) => [p.id, p.isBot])).toEqual([['p0', false], ['p1', true]]);
  });
});

const BROWSER = { host: 'a'.repeat(32), guest: 'b'.repeat(32), other: 'c'.repeat(32) };
const PROFILE = { name: 'Ravi', avatar: 'kite', color: 'blue' } as const;

/** Keeps the reasons for which the server took this client's room away. */
function reasonsOf(client: Client): string[] {
  const reasons: string[] = [];
  client.socket.on('room:closed', (reason) => reasons.push(reason));
  return reasons;
}

async function enter(client: Client, roomCode: string, browserId?: string, name: string = PROFILE.name) {
  const result = await client.send('room:join', { ...PROFILE, name, roomCode, browserId });
  if (result.ok) client.seat = result.data;
  return result;
}

const rejoin = (client: Client, seat: SeatCredentials, browserId?: string) =>
  client.send('room:rejoin', { roomCode: seat.roomCode, playerToken: seat.playerToken, browserId });

describe('a removed player', () => {
  it('loses the seat at once, hears why, and cannot come back with the same browser', async () => {
    const { app, url } = await startApp();
    const host = await new Client(url).create();
    const { roomCode } = host.seat;
    const guest = new Client(url);
    expect(await enter(guest, roomCode, BROWSER.guest)).toMatchObject({ ok: true });
    await host.until((s) => s.players.length === 2);
    const reasons = reasonsOf(guest);
    const { length } = guest.updates;
    expect(await guest.send('room:removePlayer', { playerId: host.seat.playerId })).toMatchObject({ code: 'NOT_HOST' });
    expect(await host.send('room:removePlayer', { playerId: guest.seat.playerId })).toEqual({ ok: true });
    await vi.waitFor(() => expect(reasons).toEqual(['REMOVED']), { timeout: WAIT_MS });
    await host.until((s) => s.players.length === 1);

    // The same connection has no seat, and gets nothing more from the room.
    expect(await guest.send('chat:send', { text: 'hello?' })).toMatchObject({ code: 'NOT_IN_ROOM' });
    await host.send('chat:send', { text: 'gone' });
    expect(guest.updates).toHaveLength(length);
    expect(guest.pushed.join()).not.toContain('gone');
    // Nor is there a way back by the old seat or a new one.
    const back = new Client(url);
    expect(await rejoin(back, guest.seat, BROWSER.guest)).toMatchObject({ code: 'REMOVED' });
    expect(await rejoin(back, guest.seat)).toMatchObject({ code: 'INVALID_TOKEN' });
    expect(await enter(back, roomCode, BROWSER.guest, 'Someone else')).toMatchObject({ code: 'REMOVED' });
    expect(app.rooms.get(roomCode)!.publicState.players).toHaveLength(1);
    // Everybody else may take the seat, and the removed player may play elsewhere.
    expect(await enter(new Client(url), roomCode, BROWSER.other)).toMatchObject({ ok: true });
    await guest.create();
  });

  it('is replaced by a bot that plays, and never sees the game it lost', async () => {
    const { dice, rng } = diceScript();
    const { app, url } = await startApp({ rng, botTiming: { thinkMinMs: 1, thinkMaxMs: 2, offerPatienceMs: 20 } });
    const { host, guest } = await startedPair(url);
    dice.push(3, 4, 1, 3);
    await host.tell('turn:roll');
    await host.until((s) => s.pending?.type === 'BUY_OR_AUCTION');
    await host.tell('property:buy');
    await host.tell('turn:end');
    await guest.until((s) => s.currentPlayerId === guest.seat.playerId);
    const { length } = guest.updates;
    expect(await host.send('room:removePlayer', { playerId: guest.seat.playerId })).toEqual({ ok: true });
    // The bot rolls, moves, decides, and ends the turn.
    await host.until((s) => s.currentPlayerId === host.seat.playerId && s.turn === 3);
    expect(host.state.players[1]).toMatchObject({ name: 'Ravi', isBot: true, position: 4 });
    expect(guest.updates).toHaveLength(length);
    expect(await guest.tell('turn:roll')).toMatchObject({ code: 'NOT_IN_ROOM' });

    // Closing the page late changes nothing, and with the host gone the room is too.
    guest.socket.disconnect();
    expect(await host.send('chat:send', { text: 'hi' })).toEqual({ ok: true });
    expect(host.state.players[1]?.connected).toBe(true);
    const everything = [...host.pushed, ...guest.pushed].join('\n');
    for (const { seat } of [host, guest]) expect(everything).not.toContain(seat.playerToken);
    expect(everything).not.toMatch(/browser|removed"/);
    await host.tell('room:leave');
    expect(app.rooms.size).toBe(0);
  });

  it('is recognised after being away, by a page that never said who it was before', async () => {
    const { url } = await startApp();
    const { host, guest } = await startedPair(url);
    // As after an update: the seat is older than browser ids, and the page brings one when it returns.
    guest.socket.disconnect();
    const back = new Client(url);
    expect(await rejoin(back, guest.seat, BROWSER.guest)).toMatchObject({ ok: true });
    back.socket.disconnect();
    await host.until((s) => s.players[1]?.connected === false);
    expect(await host.send('room:removePlayer', { playerId: guest.seat.playerId })).toEqual({ ok: true });
    expect(await rejoin(new Client(url), guest.seat, BROWSER.guest)).toMatchObject({ code: 'REMOVED' });
  });

  it('stays removed after a restart and in the next game, but the file never gives them away', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'byabsayi-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const saveFile = join(folder, 'games.json');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    onTestFinished(() => void vi.restoreAllMocks());
    const before = await startApp({ saveFile });
    const host = await new Client(before.url).create();
    const { roomCode } = host.seat;
    const guest = new Client(before.url);
    await enter(guest, roomCode, BROWSER.guest);
    const third = new Client(before.url);
    await third.send('room:join', { name: 'Meera', avatar: 'tiger', color: 'green', roomCode, browserId: BROWSER.other });
    await host.tell('room:start');
    await host.send('room:removePlayer', { playerId: guest.seat.playerId });
    await before.app.close();

    const [saved] = (JSON.parse(readFileSync(saveFile, 'utf8')) as { rooms: SavedRoom[] }).rooms;
    expect(saved!.removed).toEqual([BROWSER.guest]);
    expect(Object.keys(saved!.tokens)).toHaveLength(2);
    expect(Object.values(saved!.browsers)).toEqual([BROWSER.other]);
    const { url } = await startApp({ saveFile, durations: FAST });
    const again = new Client(url);
    expect(await again.rejoin(host.seat)).toMatchObject({ ok: true, data: { state: { players: [{}, { isBot: true }, {}] } } });
    expect(await rejoin(new Client(url), guest.seat, BROWSER.guest)).toMatchObject({ code: 'REMOVED' });
    expect(await enter(new Client(url), roomCode, BROWSER.guest)).toMatchObject({ code: 'REMOVED' });
    expect(again.pushed.join()).not.toContain(BROWSER.guest);
    expect(log.mock.calls.join()).not.toContain(BROWSER.guest);
  });

  it('cannot be removed by a flood or by nonsense', async () => {
    const { url } = await startApp({ rateLimits: { hostActions: { max: 2, windowMs: 60_000 } } });
    const { host, guest } = await startedPair(url);
    for (const payload of [undefined, null, {}, { playerId: 5 }, { playerId: '' }, { playerId: 'x'.repeat(41) }]) {
      expect(await host.raw('room:removePlayer', payload)).toMatchObject({ code: 'INVALID_PAYLOAD' });
    }
    expect(await host.send('room:removePlayer', { playerId: 'stranger' })).toMatchObject({ code: 'NOT_ALLOWED' });
    expect(await host.send('room:removePlayer', { playerId: host.seat.playerId })).toMatchObject({ code: 'NOT_ALLOWED' });
    expect(await host.send('room:removePlayer', { playerId: guest.seat.playerId })).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await new Client(url).send('room:removePlayer', { playerId: guest.seat.playerId })).toMatchObject({ code: 'NOT_IN_ROOM' });
    // Nobody can claim to be the host.
    expect(await guest.raw('room:removePlayer', { playerId: host.seat.playerId, hostId: host.seat.playerId })).toMatchObject({ code: 'NOT_HOST' });
    for (const browserId of ['', 'x', 'A'.repeat(32), 'a'.repeat(33), 7]) {
      expect(await new Client(url).raw('room:join', { ...PROFILE, roomCode: host.seat.roomCode, browserId })).toMatchObject({ code: 'INVALID_PAYLOAD' });
    }
  });
});
