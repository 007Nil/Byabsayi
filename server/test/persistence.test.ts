import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppOptions } from '../src/app.js';
import { applyAction } from '../src/engine/reducer.js';
import type { Action } from '../src/engine/types.js';
import { GameSaver } from '../src/rooms/persistence.js';
import { parseSavedRoom, type SavedRoom } from '../src/rooms/savedState.js';
import { Client, diceScript, FAST, startApp, startedPair, WAIT_MS } from './client.js';
import { durations, Game } from './helpers.js';
import { savedRoomOf, seededRandom } from './invariants.js';

const NO_CARDS = { cash: 0, tileIds: [] as number[], jailFreeCards: 0 };
/** Long enough that only the pause can explain a clock that did not run out. */
const CLOCKS = { ...FAST, auctionMs: 2_000, auctionExtendMs: 500 };

const folders: string[] = [];
let folder: string;
let saveFile: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'byabsayi-'));
  folders.push(folder);
  saveFile = join(folder, 'games.json');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
// Not after each test, because its servers are still saving then.
afterAll(() => folders.forEach((path) => rmSync(path, { recursive: true, force: true })));

const start = (options: Partial<AppOptions> = {}) => startApp({ saveFile, durations: CLOCKS, ...options });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const contents = () => JSON.parse(readFileSync(saveFile, 'utf8')) as { version: number; savedAt: number; rooms: SavedRoom[] };

/** Takes both seats back on a new server. */
async function bothReturn(url: string, host: Client, guest: Client) {
  const pair = { host: new Client(url), guest: new Client(url) };
  expect(await pair.host.rejoin(host.seat)).toMatchObject({ ok: true });
  expect(await pair.guest.rejoin(guest.seat)).toMatchObject({ ok: true });
  await pair.host.until((s) => s.players.every((p) => p.connected));
  return pair;
}

describe('a restart', () => {
  it('keeps an auction, its bids and its clock, and both seats', async () => {
    const { dice, rng } = diceScript();
    const before = await start({ rng });
    const { host, guest } = await startedPair(before.url);
    dice.push(3, 4);
    await host.tell('turn:roll');
    await host.until((s) => s.pending?.type === 'BUY_OR_AUCTION');
    await host.tell('property:decline');
    expect(await guest.send('auction:bid', { tileId: 7, amount: 300 })).toEqual({ ok: true });
    await host.until((s) => s.pending?.type === 'AUCTION' && s.pending.auction.highBid === 300);
    const { pending, players } = host.state;
    const closed: string[] = [];
    for (const client of [host, guest]) client.socket.on('room:closed', (reason) => closed.push(reason));
    const stoppedAt = Date.now();
    await before.app.close();
    expect(closed).toEqual([]);

    // Longer than the auction had left.
    await pause(2_300);
    const { app, url } = await start({ rng });
    const room = app.rooms.get(host.seat.roomCode)!;
    expect(room.publicState).toMatchObject({ deadline: null, players: [{ connected: false }, { connected: false }] });
    const again = await bothReturn(url, host, guest);
    expect(again.host.state.pending).toMatchObject({ type: 'AUCTION', auction: { tileId: 7, highBid: 300, highBidderId: guest.seat.playerId } });
    expect(again.host.state.players.map((p) => [p.id, p.name, p.cash, p.isHost])).toEqual(players.map((p) => [p.id, p.name, p.cash, p.isHost]));
    const left = pending?.type === 'AUCTION' ? pending.auction.endsAt - stoppedAt : 0;
    const now = again.host.state.deadline!.at - Date.now();
    // Without the pause the two would be more than two seconds apart.
    expect(Math.abs(now - left)).toBeLessThan(1_500);

    // The game goes on, and an outsider still cannot take a seat.
    expect(await again.host.send('auction:pass', { tileId: 7 })).toEqual({ ok: true });
    await again.guest.until((s) => s.properties[7]?.ownerId === guest.seat.playerId);
    expect(await new Client(url).rejoin({ ...host.seat, playerToken: 'x'.repeat(43) })).toMatchObject({ code: 'INVALID_TOKEN' });
  }, 15_000);

  it('keeps an open trade, which can then be accepted', async () => {
    const { dice, rng } = diceScript();
    const before = await start({ rng });
    const { host, guest } = await startedPair(before.url);
    dice.push(3, 4);
    await host.tell('turn:roll');
    await host.until((s) => s.pending?.type === 'BUY_OR_AUCTION');
    await host.tell('property:buy');
    const offer = { toId: guest.seat.playerId, give: { ...NO_CARDS, tileIds: [7] }, receive: { ...NO_CARDS, cash: 900 } };
    expect(await host.send('trade:propose', offer)).toEqual({ ok: true });
    await guest.until((s) => s.trades.length === 1);
    const { trades } = guest.state;
    await before.app.close();

    const again = await bothReturn((await start({ rng })).url, host, guest);
    expect(again.guest.state.trades).toEqual(trades);
    expect(await again.guest.send('trade:respond', { tradeId: trades[0]!.id, accept: true })).toEqual({ ok: true });
    await again.host.until((s) => s.properties[7]?.ownerId === guest.seat.playerId);
  });

  it('keeps a debt, the order of the cards and the mortgages', () => {
    const game = new Game(2).give('p0', [1], { mortgaged: true }).give('p0', [5]).give('p1', [14]).cash('p0', 10).place('p0', 12).roll(1, 1);
    expect(game.debts).toHaveLength(1);
    const saved = savedRoomOf(game.state);
    writeFileSync(saveFile, JSON.stringify({ version: 1, savedAt: Date.now(), rooms: [saved] }));
    const app = createApp({ corsOrigins: [], saveFile });
    const { state } = app.rooms.save()[0]!;
    expect(state).toMatchObject({ pending: game.state.pending, properties: game.state.properties });
    expect(state.secret).toMatchObject({ decks: game.state.secret.decks, heldJailCards: game.state.secret.heldJailCards, stepSeq: game.state.secret.stepSeq });
    expect(state.version).toBeGreaterThan(game.state.version);
    app.rooms.closeAll();
  });

  it('lets bots go on once a person is back', async () => {
    const options = { botTiming: { thinkMinMs: 1, thinkMaxMs: 3, offerPatienceMs: 20 } };
    const before = await start(options);
    const host = await new Client(before.url).create();
    await host.tell('room:addBot');
    await host.tell('room:start');
    await before.app.close();
    const { app, url } = await start(options);
    const live = () => app.rooms.get(host.seat.roomCode)!.publicState;
    const { version } = live();
    await pause(50);
    expect(live().version).toBe(version);
    const again = new Client(url);
    await again.rejoin(host.seat);
    await again.tell('turn:roll');
    await vi.waitFor(async () => {
      const { pending, phase, currentPlayerId } = live();
      if (currentPlayerId === host.seat.playerId && pending?.type === 'BUY_OR_AUCTION') await again.tell('property:buy');
      if (currentPlayerId === host.seat.playerId && phase === 'ROLL_DICE') await again.tell('turn:roll');
      if (currentPlayerId === host.seat.playerId && phase === 'MANAGE_PROPERTIES') await again.tell('turn:end');
      expect(live().turn).toBeGreaterThan(3);
    }, { timeout: 10_000, interval: 5 });
  }, 15_000);

  it('starts the lifetimes over: lobby, idle and finished', async () => {
    const before = await start();
    const lobby = await new Client(before.url).create();
    const finished = await startedPair(before.url);
    await finished.guest.tell('room:leave');
    await before.app.close();

    const { app, url } = await start({ lifetimes: { lobbyMs: 500, idleMs: 60_000, finishedMs: 700 } });
    expect(app.rooms.size).toBe(2);
    const waiting = new Client(url);
    const reasons: string[] = [];
    waiting.socket.on('room:closed', (reason) => reasons.push(reason));
    expect(await waiting.rejoin(lobby.seat)).toMatchObject({ ok: true });
    const winner = new Client(url);
    expect(await winner.rejoin(finished.host.seat)).toMatchObject({ ok: true, data: { state: { phase: 'GAME_OVER', winnerId: finished.host.seat.playerId } } });
    await vi.waitFor(() => expect(reasons).toEqual(['LOBBY_EXPIRED']), { timeout: WAIT_MS });
    await vi.waitFor(() => expect([app.rooms.size, app.rooms.creators]).toEqual([0, 0]), { timeout: WAIT_MS });

    await app.close();
    const third = await start();
    await new Client(third.url).create();
    await third.app.close();
    const fourth = await start({ lifetimes: { idleMs: 100 } });
    expect(fourth.app.rooms.size).toBe(1);
    await vi.waitFor(() => expect(fourth.app.rooms.size).toBe(0), { timeout: WAIT_MS });
    // Empty again, so no token stays behind in the file.
    await fourth.app.close();
    expect(contents().rooms).toEqual([]);
  });

  it('still counts the rooms against whoever created them', async () => {
    const from = (url: string, address: string) => new Client(url, { 'X-Forwarded-For': address });
    const before = await start({ trustProxyHops: 1 });
    await from(before.url, '9.9.9.1').create();
    await from(before.url, '9.9.9.1').create();
    await before.app.close();
    const { app, url } = await start({ trustProxyHops: 1, maxRooms: 3 });
    expect([app.rooms.size, app.rooms.creators]).toEqual([2, 1]);
    await expect(from(url, '9.9.9.1').create()).rejects.toThrow('Too many rooms');
    await from(url, '9.9.9.2').create();
    await expect(from(url, '9.9.9.2').create()).rejects.toThrow('Every room is in use');
  });
});

describe('the save file', () => {
  it('is private, and written some time after a change, so a crash costs little', async () => {
    const { url } = await start({ saveDelayMs: 50 });
    expect(contents().rooms).toEqual([]);
    const { host, guest } = await startedPair(url);
    await vi.waitFor(() => expect(contents().rooms[0]?.state.phase).toBe('ROLL_DICE'), { timeout: WAIT_MS });
    expect(statSync(saveFile).mode & 0o777).toBe(0o600);
    expect(readdirSync(folder)).toEqual(['games.json']);
    // A second server starts from what the first, which never shut down, had saved by then.
    const copy = join(folder, 'copy.json');
    writeFileSync(copy, readFileSync(saveFile));
    await bothReturn((await start({ saveFile: copy })).url, host, guest);
  });

  it('is made private even if a crash left a readable one half written', async () => {
    writeFileSync(`${saveFile}.tmp`, 'half', { mode: 0o644 });
    chmodSync(`${saveFile}.tmp`, 0o644);
    await start();
    expect(statSync(saveFile).mode & 0o777).toBe(0o600);
  });

  it('may be missing, damaged, incomplete or from another version, and none of it is logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await start();
    expect(error).not.toHaveBeenCalled();
    const good = savedRoomOf(new Game(2).state);
    const file = (over: object) => JSON.stringify({ version: 1, savedAt: Date.now(), rooms: [good], ...over });
    for (const text of ['', '{', 'null', '[]', '"SECRET"', file({}).slice(0, -30), file({ version: 2 }), file({ savedAt: 'SECRET' }), file({ rooms: { SECRET: 1 } })]) {
      writeFileSync(saveFile, text);
      const { app, url } = await start();
      expect(app.rooms.size, text.slice(0, 40)).toBe(0);
      expect((await fetch(`${url}/health`)).status).toBe(200);
      expect(readFileSync(`${saveFile}.refused`, 'utf8')).toBe(text);
      expect(statSync(`${saveFile}.refused`).mode & 0o777).toBe(0o600);
    }
    // One bad room does not take the others with it.
    writeFileSync(saveFile, file({ rooms: [{ ...good, state: { ...good.state, roomCode: 'SECRET' } }, null, good, good] }));
    expect((await start()).app.rooms.size).toBe(1);
    const logged = error.mock.calls.flat().join('\n');
    expect(logged).toContain('damaged or from another version');
    expect(logged).toContain('state.roomCode is not valid');
    expect(logged).not.toMatch(/SECRET|test-token|chance-|chest-/);
  });

  it.skipIf(process.getuid?.() === 0)('is kept when it cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const text = JSON.stringify({ version: 1, savedAt: Date.now(), rooms: [savedRoomOf(new Game(2).state)] });
    writeFileSync(saveFile, text);
    chmodSync(saveFile, 0o000);
    const { app, url } = await start();
    expect(error.mock.calls.flat()[0]).toBe('Saved games could not be read: EACCES');
    expect(app.rooms.size).toBe(0);
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect(readFileSync(`${saveFile}.refused`, 'utf8')).toBe(text);
    // Saving goes on in a new file.
    expect(contents().rooms).toEqual([]);
  });

  it('is kept when it is too large', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync(saveFile, 'start');
    // Takes no space on the disk.
    truncateSync(saveFile, 300 * 1024 * 1024);
    await start();
    expect(error.mock.calls.flat()[0]).toContain('too large');
    expect(statSync(`${saveFile}.refused`).size).toBe(300 * 1024 * 1024);
    expect(contents().rooms).toEqual([]);
  });

  it('is never replaced if it cannot be moved aside, and play goes on without saving', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const good = savedRoomOf(new Game(2).state);
    const text = JSON.stringify({ version: 1, savedAt: Date.now(), rooms: [good, null] });
    writeFileSync(saveFile, text);
    // A folder in the way makes the rename fail.
    mkdirSync(`${saveFile}.refused`);
    const { app, url } = await start({ saveDelayMs: 20 });
    // What could be used is still played.
    expect(app.rooms.size).toBe(1);
    const { guest } = await startedPair(url);
    expect(await guest.send('chat:send', { text: 'hello' })).toEqual({ ok: true });
    await pause(100);
    await app.close();
    expect(readFileSync(saveFile, 'utf8')).toBe(text);
    expect(error.mock.calls.flat().join()).toContain('games are NOT saved');
  });

  it('may be impossible to write or read, without breaking play', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const missing = join(folder, 'missing');
    const { url } = await start({ saveFile: join(missing, 'games.json'), saveDelayMs: 20 });
    const { guest } = await startedPair(url);
    await pause(150);
    expect(await guest.send('chat:send', { text: 'still here' })).toEqual({ ok: true });
    // Said once, not at every attempt.
    expect(error.mock.calls.flat()).toEqual(['Games could not be saved: ENOENT. Play goes on, but a restart would lose them']);
    mkdirSync(missing);
    await vi.waitFor(() => expect(existsSync(join(missing, 'games.json'))).toBe(true), { timeout: WAIT_MS });
    // A folder where the file should be cannot be read, and is left alone.
    mkdirSync(saveFile);
    expect((await fetch(`${(await start()).url}/health`)).status).toBe(200);
    expect(statSync(saveFile).isDirectory()).toBe(true);
  });

  it('is refused inside the folder that is served', () => {
    expect(() => createApp({ corsOrigins: [], clientDir: folder, saveFile })).toThrow('must not be in the folder that is served');
    expect(() => createApp({ corsOrigins: [], clientDir: folder, saveFile: join(folder, 'assets', 'games.json') })).toThrow();
  });

  it('ends up with the last state even if an earlier save is still being written', async () => {
    const rooms = [savedRoomOf(new Game(2).state)];
    const saver = new GameSaver(saveFile, () => rooms, 0);
    saver.touch();
    await pause(1);
    rooms.push(savedRoomOf(new Game(3).state));
    await saver.finish();
    expect(contents().rooms).toHaveLength(2);
    // Whatever happens during the rest of the shutdown is not saved.
    rooms.length = 0;
    saver.touch();
    await pause(30);
    expect(contents().rooms).toHaveLength(2);
  });
});

/** Every place in a value that holds something. */
function places(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (typeof value !== 'object' || value === null) return [path];
  return [path, ...Object.entries(value).flatMap(([key, child]) => places(child, [...path, key]))];
}

describe('a saved game that was tampered with', () => {
  it('is refused, or can be played without the engine breaking', () => {
    const random = seededRandom(7);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const auction = new Game(3).place('p0', 4).roll(1, 2);
    const originals = [
      auction.state,
      auction.do({ type: 'DECLINE', playerId: 'p0' }).do({ type: 'BID', playerId: 'p1', tileId: 7, amount: 100 }).state,
      new Game(2).give('p1', [14]).cash('p0', 10).place('p0', 12).roll(1, 1).state,
      new Game(3).give('p0', [1, 3, 4], { buildingLevel: 2 }).drawChance('chance-08').state,
      new Game(2, { started: false }).state,
    ].map(savedRoomOf);
    const junk = [null, 0, -1, 1, 3, 7, 99, 1.5, '', 'p1', 'p9', 'BANK', true, false, [], {}, 'chance-08', 'LOBBY', 'MANAGE_PROPERTIES', 'ROLL_DICE', 'GAME_OVER'];
    let refused = 0;
    let played = 0;
    for (let round = 0; round < 4_000; round++) {
      const saved = structuredClone(pick(originals)) as unknown as Record<string, unknown>;
      const path = pick(places(saved).filter((p) => p.length > 0));
      const parent = path.slice(0, -1).reduce<Record<string, unknown>>((at, key) => at[key] as Record<string, unknown>, saved);
      if (random() < 0.2) delete parent[path.at(-1)!];
      else parent[path.at(-1)!] = pick(junk);

      const parsed = parseSavedRoom(JSON.parse(JSON.stringify(saved)));
      if ('problem' in parsed) {
        refused += 1;
        continue;
      }
      let { state } = parsed.room;
      let now = 1_000_000;
      for (let step = 0; step < 25 && state.phase !== 'GAME_OVER' && state.players.length > 0; step++) {
        const { deadline, currentPlayerId } = state;
        now = Math.max(now + 1, deadline?.at ?? 0);
        const playerId = currentPlayerId ?? state.players[0]!.id;
        const action: Action =
          !deadline || random() < 0.2 ? pick<Action>([
            { type: 'SET_CONNECTED', playerId, connected: random() < 0.7 },
            { type: 'ROLL', playerId }, { type: 'END_TURN', playerId }, { type: 'START', playerId }, { type: 'FORFEIT', playerId },
          ])
          : { type: deadline.kind === 'MOVE' ? 'MOVE_DONE' : deadline.kind === 'CARD' ? 'CARD_DONE' : 'TIMEOUT', deadlineId: deadline.id };
        const rng = { die: () => 1 + Math.floor(random() * 6), int: (max: number) => Math.floor(random() * max) };
        // Throws for anything but an ordinary refusal.
        const result = applyAction(state, action, { rng, now, durations });
        if (!result.error) state = result.state;
      }
      played += 1;
    }
    expect(refused).toBeGreaterThan(1_000);
    expect(played).toBeGreaterThan(300);
  }, 30_000);
});
