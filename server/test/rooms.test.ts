import { ROOM_CODE_ALPHABET } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BOT_TIMING, DEFAULT_LIFETIMES, readEnv } from '../src/config.js';
import { cryptoRng } from '../src/rng.js';
import { RoomManager } from '../src/rooms/RoomManager.js';
import { toPublicState } from '../src/rooms/serialize.js';
import { durations, Game } from './helpers.js';

const settings = { startingCash: 15000, maxPlayers: 4 } as const;
const manager = (generateCode?: () => string) =>
  new RoomManager({
    rng: cryptoRng, botRng: cryptoRng, botTiming: DEFAULT_BOT_TIMING, durations, lifetimes: DEFAULT_LIFETIMES, onUpdate: () => {}, onDelete: () => {},
    ...(generateCode ? { generateCode } : {}),
  });

describe('room codes', () => {
  it('use five unambiguous characters', () => {
    expect(manager().create(settings)?.code).toMatch(new RegExp(`^[${ROOM_CODE_ALPHABET}]{5}$`));
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it('are retried on collision, giving up eventually', () => {
    const codes = ['AAAAA', 'AAAAA', 'BBBBB'];
    const rooms = manager(() => codes.shift() ?? 'AAAAA');
    expect(rooms.create(settings)?.code).toBe('AAAAA');
    expect(rooms.create(settings)?.code).toBe('BBBBB');
    expect(rooms.create(settings)).toBeNull();
  });
});

describe('public state', () => {
  it('contains only allowlisted fields, at every level', () => {
    const game = new Game().arrange((s) => {
      Object.assign(s, { leakedTop: 1 });
      Object.assign(s.players[0]!, { leakedPlayer: 1 });
      Object.assign(s.properties[1]!, { leakedProperty: 1 });
    });
    const json = JSON.stringify(toPublicState(game.state));
    expect(json).not.toMatch(/leaked|secret|decks|heldJailCards/);
    const { secret: _secret, ...expected } = new Game().state;
    expect(toPublicState(new Game().state)).toEqual(expected);
  });
});

describe('production dice', () => {
  it('stay within 1-6 and reach every face', () => {
    const faces = new Set(Array.from({ length: 1_000 }, () => cryptoRng.die()));
    expect([...faces].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('environment', () => {
  it('has local defaults, reads overrides and rejects a bad port', () => {
    expect(readEnv({})).toEqual({ port: 3001, corsOrigins: ['http://localhost:5173'] });
    expect(readEnv({ PORT: '8080', CORS_ORIGIN: 'https://a.test, https://b.test' })).toEqual({
      port: 8080, corsOrigins: ['https://a.test', 'https://b.test'],
    });
    expect(() => readEnv({ PORT: 'abc' })).toThrow(/Invalid PORT/);
  });
});
