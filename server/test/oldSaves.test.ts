import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EngineState } from '../src/engine/types.js';
import { parseSavedRoom, type SavedRoom } from '../src/rooms/savedState.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client, startApp } from './client.js';
import { Game } from './helpers.js';
import { checkInvariants, savedRoomOf } from './invariants.js';

/**
 * Written by the code of commit e11bd1e, the last before rounds and removals, with made-up players and
 * tokens. Never write it again with newer code: that is the point of it.
 */
const FIXTURE = fileURLToPath(new URL('./fixtures/games-e11bd1e.json', import.meta.url));
const { rooms, version } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { version: number; rooms: SavedRoom[] };
const room = (code: string): SavedRoom => rooms.find((r) => r.state.roomCode === code)!;

function restored(code: string): SavedRoom {
  const parsed = parseSavedRoom(structuredClone(room(code)));
  if ('problem' in parsed) throw new Error(parsed.problem);
  return parsed.room;
}

describe('a save file from before rounds and removals', () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'byabsayi-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(folder, { recursive: true, force: true });
  });

  it('really has none of the new fields', () => {
    expect(version).toBe(1);
    expect(rooms.map((r) => r.state.roomCode)).toEqual(['QUEUE', 'AUCTN', 'DEBTS', 'TRADE', 'PAUSE', 'FNSHD']);
    for (const { state, ...rest } of rooms) {
      expect(Object.keys(rest).sort()).toEqual(['creator', 'tokens']);
      expect(state).not.toHaveProperty('round');
      expect(state.settings).not.toHaveProperty('roundLimit');
    }
  });

  it.each(rooms.map((r) => r.state.roomCode))('comes back as an ordinary game with nothing changed: %s', (code) => {
    const { state, ...rest } = restored(code);
    const { state: old, ...oldRest } = room(code);
    const round = { QUEUE: 0, PAUSE: 2 }[code] ?? 1;
    expect(state).toEqual({ ...old, round, settings: { ...old.settings, roundLimit: null } });
    expect(rest).toEqual({ ...oldRest, browsers: {}, removed: [] });
    if (code !== 'QUEUE') checkInvariants(state);
  });

  it('can be played on by a real server, which then saves it in the new form', async () => {
    const saveFile = join(folder, 'games.json');
    copyFileSync(FIXTURE, saveFile);
    const { app, url } = await startApp({ saveFile, maxRooms: 10 });
    expect(app.rooms.size).toBe(rooms.length);
    expect(existsSync(`${saveFile}.refused`)).toBe(false);

    const { tokens } = room('AUCTN');
    const seat = (playerId: string) => ({ roomCode: 'AUCTN', playerId, playerToken: tokens[playerId]! });
    const [host, second, third] = ['p0', 'p1', 'p2'].map((id) => ({ client: new Client(url), seat: seat(id) }));
    for (const { client, seat: own } of [host!, second!, third!]) expect(await client.rejoin(own)).toMatchObject({ ok: true });
    // New rules apply to the old game: the host removes the high bidder, whose bid stands.
    expect(await host!.client.send('room:removePlayer', { playerId: 'p1' })).toEqual({ ok: true });
    await third!.client.until((s) => s.players[1]!.isBot && s.pending?.type === 'AUCTION' && s.pending.auction.highBidderId === 'p1');
    await host!.client.send('auction:pass', { tileId: 7 });
    await third!.client.send('auction:pass', { tileId: 7 });
    await third!.client.until((s) => s.properties[7]?.ownerId === 'p1');
    await app.close();
    const saved = (JSON.parse(readFileSync(saveFile, 'utf8')) as { rooms: SavedRoom[] }).rooms;
    expect(saved).toHaveLength(rooms.length);
    for (const { state } of saved) expect(state.settings.roundLimit).toBeNull();
  });

  it('can start a short game in a lobby from the old file', () => {
    const game = new Game(2, { started: false });
    game.state = restored('QUEUE').state;
    game.do({ type: 'SET_ROUND_LIMIT', playerId: 'p0', roundLimit: 20 }).do({ type: 'START', playerId: 'p0' });
    expect(game.state).toMatchObject({ round: 1, settings: { roundLimit: 20 } });
  });
});

describe('a saved short game', () => {
  const problemWith = (edit: (state: EngineState) => unknown, base = new Game(3, { roundLimit: 20 })): string | null => {
    const parsed = parseSavedRoom(JSON.parse(JSON.stringify(savedRoomOf(base.arrange((s) => void edit(s)).state))));
    return 'problem' in parsed ? parsed.problem : null;
  };

  it('is refused if its rounds cannot be right', () => {
    expect(problemWith(() => {})).toBeNull();
    expect(problemWith((s) => Object.assign(s, { round: 20, turn: 60 }))).toBeNull();
    for (const round of [0, 2, 21]) expect(problemWith((s) => Object.assign(s, { round }))).toBe('the round does not fit the turn');
    expect(problemWith((s) => Object.assign(s, { round: 1, turn: 4 }))).toBe('the round does not fit the turn');
    expect(problemWith((s) => Object.assign(s, { round: 21, turn: 61 }))).toBe('the game went on after its last round');
    expect(problemWith((s) => Object.assign(s, { round: 1 }), new Game(2, { started: false }))).toBe('the round does not fit the turn');
    for (const roundLimit of [0, 19, '20', -1]) expect(problemWith((s) => Object.assign(s.settings, { roundLimit }))).toContain('is not valid');
    for (const round of [-1, 1.5, '1', null]) expect(problemWith((s) => Object.assign(s, { round }))).toContain('is not valid');
  });

  it('may end with several players left only after its last round', () => {
    const over = { phase: 'GAME_OVER', winnerId: 'p1' };
    expect(problemWith((s) => Object.assign(s, over, { round: 20, turn: 60 }))).toBeNull();
    expect(problemWith((s) => Object.assign(s, over))).toBe('the game ended with several players left');
    expect(problemWith((s) => Object.assign(s, over, { round: 20, turn: 60 }), new Game(3))).toBe('the game ended with several players left');
  });

  it('is refused with damaged browser ids', () => {
    const good = savedRoomOf(new Game(2).state);
    for (const damage of [{ browsers: { p0: 'x' } }, { browsers: { stranger: 'a'.repeat(32) } }, { removed: ['x'] }, { removed: Array(51).fill('a'.repeat(32)) }]) {
      expect(parseSavedRoom({ ...good, ...damage }), JSON.stringify(damage).slice(0, 60)).toHaveProperty('problem');
    }
  });
});
