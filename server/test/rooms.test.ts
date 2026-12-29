import { ROOM_CODE_ALPHABET } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_BOT_TIMING, DEFAULT_LIFETIMES, readEnv } from '../src/config.js';
import { cryptoRng } from '../src/rng.js';
import { RoomManager } from '../src/rooms/RoomManager.js';
import { toPublicState } from '../src/rooms/serialize.js';
import { durations, Game } from './helpers.js';

const settings = { startingCash: 15000, maxPlayers: 4 } as const;
const manager = (generateCode?: () => string, maxRoomsPerAddress = 10) =>
  new RoomManager({
    rng: cryptoRng, botRng: cryptoRng, botTiming: DEFAULT_BOT_TIMING, durations, lifetimes: DEFAULT_LIFETIMES, maxRooms: 10, maxRoomsPerAddress, onUpdate: () => {}, onDelete: () => {},
    ...(generateCode ? { generateCode } : {}),
  });

describe('room codes', () => {
  it('use five unambiguous characters', () => {
    expect(manager().create(settings, 'someone')?.code).toMatch(new RegExp(`^[${ROOM_CODE_ALPHABET}]{5}$`));
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it('are retried on collision, giving up eventually', () => {
    const codes = ['AAAAA', 'AAAAA', 'BBBBB'];
    const rooms = manager(() => codes.shift() ?? 'AAAAA');
    expect(rooms.create(settings, 'someone')?.code).toBe('AAAAA');
    expect(rooms.create(settings, 'someone')?.code).toBe('BBBBB');
    expect(rooms.create(settings, 'someone')).toBeNull();
  });
});

describe('the number of rooms', () => {
  it('is limited, and a deleted room makes space', () => {
    const rooms = manager();
    const codes = Array.from({ length: 10 }, () => rooms.create(settings, 'someone')!.code);
    expect(rooms.create(settings, 'someone')).toBeNull();
    rooms.delete(codes[0]!);
    expect(rooms.create(settings, 'someone')).not.toBeNull();
    rooms.closeAll();
  });

  it('is limited per creator too, and deleting a room twice frees one', () => {
    const rooms = manager(undefined, 2);
    const codes = ['a', 'a', 'b'].map((creator) => rooms.create(settings, creator)!.code);
    expect(rooms.create(settings, 'a')).toBeNull();
    expect([rooms.hasTooManyOpen('a'), rooms.hasTooManyOpen('b')]).toEqual([true, false]);
    rooms.delete(codes[0]!);
    rooms.delete(codes[0]!);
    expect(rooms.create(settings, 'a')).not.toBeNull();
    expect(rooms.create(settings, 'a')).toBeNull();
    rooms.closeAll();
    expect([rooms.size, rooms.creators]).toEqual([0, 0]);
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
    expect(readEnv({})).toEqual({
      port: 3001, host: '127.0.0.1', corsOrigins: ['http://localhost:5173'], publicOrigin: undefined, trustProxyHops: 0, maxRooms: 4, saveFile: undefined,
    });
    expect(readEnv({ PORT: '8080', CORS_ORIGIN: 'https://a.test, https://b.test' })).toEqual({
      port: 8080, host: '127.0.0.1', corsOrigins: ['https://a.test', 'https://b.test'], publicOrigin: undefined, trustProxyHops: 0, maxRooms: 4, saveFile: undefined,
    });
    expect(() => readEnv({ PORT: 'abc' })).toThrow(/Invalid PORT/);
  });

  it('reads the address, proxies and public origin, refusing bad ones', () => {
    expect(readEnv({ HOST: '127.0.0.1', TRUST_PROXY_HOPS: '1', PUBLIC_ORIGIN: 'https://Game.example/' })).toMatchObject({
      host: '127.0.0.1', trustProxyHops: 1, publicOrigin: 'https://game.example',
    });
    expect(readEnv({ HOST: '', TRUST_PROXY_HOPS: '', PUBLIC_ORIGIN: '' })).toMatchObject({ host: '127.0.0.1', trustProxyHops: 0, publicOrigin: undefined });
    for (const hops of ['-1', '1.5', 'yes', '11', '1e0']) expect(() => readEnv({ TRUST_PROXY_HOPS: hops }), hops).toThrow(/Invalid TRUST_PROXY_HOPS/);
    for (const origin of ['game.example', 'ftp://game.example', 'https://game.example/play', 'https://user@game.example']) {
      expect(() => readEnv({ PUBLIC_ORIGIN: origin }), origin).toThrow(/Invalid PUBLIC_ORIGIN/);
    }
  });

  it('reads the number of rooms, refusing bad ones', () => {
    expect(readEnv({ MAX_ROOMS: '20' }).maxRooms).toBe(20);
    expect(readEnv({ MAX_ROOMS: '' }).maxRooms).toBe(4);
    for (const rooms of ['0', '-1', '1.5', 'many', '10000']) expect(() => readEnv({ MAX_ROOMS: rooms }), rooms).toThrow(/Invalid MAX_ROOMS/);
  });

  it('reads the save file, which needs a full path', () => {
    expect(readEnv({ SAVE_FILE: ' /var/lib/byabsayi/games.json ' }).saveFile).toBe('/var/lib/byabsayi/games.json');
    expect(readEnv({ SAVE_FILE: '' }).saveFile).toBeUndefined();
    expect(() => readEnv({ SAVE_FILE: 'games.json' })).toThrow(/Invalid SAVE_FILE/);
  });

  it('allows the development origin only outside production', () => {
    expect(readEnv({ NODE_ENV: 'production' }).corsOrigins).toEqual([]);
    expect(readEnv({ NODE_ENV: 'production', CORS_ORIGIN: 'https://a.test' }).corsOrigins).toEqual(['https://a.test']);
  });
});
