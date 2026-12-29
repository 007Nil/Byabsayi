import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Client, startApp, startedPair, WAIT_MS } from './client.js';
import { durations, Game } from './helpers.js';
import { checkInvariants, checkSavable } from './invariants.js';

const HOST = 'p0';
const away = (playerId: string) => ({ type: 'SET_CONNECTED', playerId, connected: false }) as const;

/** p0 has won against `others` players and a bot, with something of everything left over. */
function finished(others = 2): Game {
  const game = new Game(1 + others, { started: false }).do({ type: 'ADD_BOT', playerId: HOST, botId: 'bot' }).do({ type: 'START', playerId: HOST });
  game.give(HOST, [1, 3, 4], { buildingLevel: 2 }).stack('chance-08').place(HOST, 12).roll(1, 2).expire();
  expect(game.player(HOST).jailFreeCards).toBe(1);
  for (const { id } of game.state.players.slice(1)) {
    game.arrange((s) => {
      s.phase = 'ACTION_REQUIRED';
      s.pending = { type: 'DEBT_RESOLUTION', debts: [{ debtorId: id, creditorId: 'BANK', amount: 99_999, reason: 'TAX' }], resume: { kind: 'MANAGE' } };
    });
    game.do({ type: 'DECLARE_BANKRUPTCY', playerId: id });
  }
  expect(game.state).toMatchObject({ phase: 'GAME_OVER', winnerId: HOST });
  checkInvariants(game.state);
  return game;
}

describe('playing again', () => {
  it('returns the same group to a clean lobby, from which a whole new game can start', () => {
    const game = finished();
    const before = game.state;
    game.do({ type: 'REMATCH', playerId: HOST });
    const fresh = new Game(3, { started: false }).do({ type: 'ADD_BOT', playerId: HOST, botId: 'bot' }).state;
    const { version, log, secret, ...rest } = game.state;
    const { version: _version, log: _log, secret: freshSecret, ...expected } = fresh;
    expect(rest).toEqual(expected);
    expect(secret).toEqual({ ...freshSecret, stepSeq: before.secret.stepSeq + 1, tradeSeq: before.secret.tradeSeq });
    expect(version).toBe(before.version + 1);
    expect(log.at(-1)).toMatchObject({ id: before.log.at(-1)!.id + 1, text: 'p0 set up another game.' });
    expect(game.eventTypes()).toEqual(['LOBBY_REOPENED']);
    checkSavable(game.state);

    game.add('p3');
    game.do({ type: 'START', playerId: HOST });
    checkInvariants(game.state);
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', turn: 1 });
    expect(game.state.secret.stepSeq).toBeGreaterThan(before.secret.stepSeq + 1);
  });

  it('is only for the host, and only once the game is over', () => {
    const game = finished();
    expect(game.rejects({ type: 'REMATCH', playerId: 'p1' })).toBe('NOT_HOST');
    expect(game.rejects({ type: 'REMATCH', playerId: 'stranger' })).toBe('NOT_ALLOWED');
    game.do({ type: 'REMATCH', playerId: HOST });
    expect(game.rejects({ type: 'REMATCH', playerId: HOST })).toBe('WRONG_PHASE');
    expect(new Game(2).rejects({ type: 'REMATCH', playerId: HOST })).toBe('WRONG_PHASE');
  });

  it('drops whoever left or stayed away, and gives the rest of the grace period to whoever just lost connection', () => {
    const game = finished(4);
    game.do({ type: 'FORFEIT', playerId: 'p1' }).do(away('p2'));
    game.now += durations.graceMs;
    game.do(away('p3'));
    const { graceEndsAt } = game.player('p3');
    game.now += 10;
    game.do({ type: 'REMATCH', playerId: HOST });
    expect(game.state.players.map((p) => p.id)).toEqual([HOST, 'p3', 'p4', 'bot']);
    expect(game.state.deadline).toMatchObject({ kind: 'LOBBY_GRACE', at: graceEndsAt });
    expect(game.expire().state.players.map((p) => p.id)).toEqual([HOST, 'p4', 'bot']);
  });

  it('passes to another player when the host leaves, or stays away after winning', () => {
    const left = finished().do({ type: 'FORFEIT', playerId: HOST });
    expect(left.player('p1').isHost).toBe(true);
    expect(left.do({ type: 'REMATCH', playerId: 'p1' }).state.players.map((p) => p.id)).toEqual(['p1', 'p2', 'bot']);

    const gone = finished().do(away(HOST));
    checkInvariants(gone.state);
    expect(gone.rejects({ type: 'REMATCH', playerId: 'p1' })).toBe('NOT_HOST');
    gone.expire();
    expect(gone.state).toMatchObject({ phase: 'GAME_OVER', deadline: null });
    expect(gone.player('p1').isHost).toBe(true);

    // With nobody there to take over, nothing happens until somebody returns.
    const empty = finished(1).do(away(HOST)).do(away('p1'));
    expect(empty.state.deadline).toBeNull();
  });

  it('works over sockets with the same room code, and starts the room\'s lifetimes over', async () => {
    const { app, url } = await startApp({ lifetimes: { finishedMs: 600, lobbyMs: 2_500, idleMs: 60_000 } });
    const { host, guest } = await startedPair(url);
    expect(await host.tell('room:rematch')).toMatchObject({ code: 'WRONG_PHASE' });
    await guest.tell('room:leave');
    await host.until((s) => s.phase === 'GAME_OVER');
    expect(await host.tell('room:rematch')).toEqual({ ok: true });
    await host.until((s) => s.phase === 'LOBBY');
    expect(host.state.players.map((p) => p.id)).toEqual([host.seat.playerId]);
    // The dropped player may come back as anybody else, but not with the old seat.
    expect(await new Client(url).rejoin(guest.seat)).toMatchObject({ code: 'INVALID_TOKEN' });
    const again = await new Client(url).join(host.seat.roomCode);
    await again.until((s) => s.players.length === 2);

    // Longer than a finished room lasts, and then too long for a lobby.
    const reasons: string[] = [];
    host.socket.on('room:closed', (reason) => reasons.push(reason));
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(app.rooms.size).toBe(1);
    await vi.waitFor(() => expect(reasons).toEqual(['LOBBY_EXPIRED']), { timeout: WAIT_MS });
    expect(app.rooms.size).toBe(0);
  }, 15_000);

  it('works after a restart, also when the other player is slower to return', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'byabsayi-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const saveFile = join(folder, 'games.json');
    const before = await startApp({ saveFile });
    const { host, guest } = await startedPair(before.url);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    onTestFinished(() => void vi.restoreAllMocks());
    await before.app.close();
    // As if the guest had gone bankrupt before the restart, and stayed.
    const [saved] = JSON.parse(readFileSync(saveFile, 'utf8')).rooms;
    const game = new Game(2);
    game.state = saved.state;
    game.now = Date.now();
    game.arrange((s) => {
      s.phase = 'ACTION_REQUIRED';
      s.pending = { type: 'DEBT_RESOLUTION', debts: [{ debtorId: guest.seat.playerId, creditorId: 'BANK', amount: 99_999, reason: 'TAX' }], resume: { kind: 'MANAGE' } };
    });
    game.do({ type: 'DECLARE_BANKRUPTCY', playerId: guest.seat.playerId });
    writeFileSync(saveFile, JSON.stringify({ version: 1, savedAt: Date.now(), rooms: [{ ...saved, state: game.state }] }));

    const { url } = await startApp({ saveFile });
    const back = new Client(url);
    expect(await back.rejoin(host.seat)).toMatchObject({ ok: true, data: { state: { phase: 'GAME_OVER' } } });
    expect(await back.tell('room:rematch')).toEqual({ ok: true });
    const slower = new Client(url);
    expect(await slower.rejoin(guest.seat)).toMatchObject({ ok: true, data: { state: { phase: 'LOBBY' } } });
    expect(await back.tell('room:start')).toEqual({ ok: true });
    await slower.until((s) => s.phase === 'ROLL_DICE' && s.players.every((p) => p.connected && !p.bankrupt));
  });
});
