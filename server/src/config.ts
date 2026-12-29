import { isAbsolute } from 'node:path';
import type { Durations } from './engine/types.js';
import type { BotTiming } from './rooms/GameRoom.js';
import type { RoomLifetimes } from './rooms/RoomManager.js';

export const DEFAULT_DURATIONS: Durations = {
  decisionMs: 90_000,
  graceMs: 60_000,
  auctionMs: 15_000,
  auctionExtendMs: 5_000,
  moveBaseMs: 1_200,
  moveStepMs: 250,
  cardMs: 3_000,
};

/** The shortest pause outlasts three doubles and the walk to jail, which take 1,150ms on screen. */
export const DEFAULT_BOT_TIMING: BotTiming = { thinkMinMs: 1_300, thinkMaxMs: 2_500, offerPatienceMs: 30_000 };

export const DEFAULT_LIFETIMES: RoomLifetimes = {
  idleMs: 10 * 60_000,
  finishedMs: 10 * 60_000,
  lobbyMs: 30 * 60_000,
};

/** Small on purpose: the game is open to the internet and meant for a few groups of friends. MAX_ROOMS changes it. */
export const DEFAULT_MAX_ROOMS = 4;
/** Rooms open at once per address of whoever created them. Below the total, so that one address cannot take every room. */
export const DEFAULT_MAX_ROOMS_PER_ADDRESS = 2;

/** How long after a change the games are saved, which is about how much play a crash can cost. */
export const DEFAULT_SAVE_DELAY_MS = 30_000;

export interface RateLimit {
  max: number;
  windowMs: number;
}

export interface RateLimits {
  /** Attempts per client address, each counted separately. */
  create: RateLimit;
  join: RateLimit;
  rejoin: RateLimit;
  /** Chat messages per connection. */
  chat: RateLimit;
  /** Trade offers per player. */
  tradeProposals: RateLimit;
  /** Players removed and changes of the game's length, together, per host. */
  hostActions: RateLimit;
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  create: { max: 10, windowMs: 60_000 },
  join: { max: 30, windowMs: 60_000 },
  rejoin: { max: 120, windowMs: 60_000 },
  chat: { max: 5, windowMs: 5_000 },
  tradeProposals: { max: 6, windowMs: 15_000 },
  hostActions: { max: 20, windowMs: 10_000 },
};

export interface ConnectionLimits {
  /** New connections per client address, refused ones included. */
  attempts: RateLimit;
  /** Open connections in all, and per client address. */
  total: number;
  perAddress: number;
  /** Everything a connection sends, whatever it is. A connection that sends more is closed. */
  packets: RateLimit;
  /** What may wait for a slow reader before its connection is closed: packets not yet handed to TCP, and bytes that are. */
  backlogPackets: number;
  backlogBytes: number;
  /** How long a connection may stay open without a seat in a room. */
  seatlessMs: number;
}

export const DEFAULT_CONNECTION_LIMITS: ConnectionLimits = {
  attempts: { max: 60, windowMs: 60_000 },
  total: 2_000,
  perAddress: 50,
  packets: { max: 60, windowMs: 10_000 },
  backlogPackets: 100,
  backlogBytes: 1024 * 1024,
  seatlessMs: 2 * 60_000,
};

export interface EnvConfig {
  port: number;
  /** Address to listen on. Only this machine unless HOST says otherwise. */
  host: string;
  corsOrigins: string[];
  /** Where players open the game, such as https://game.example. */
  publicOrigin: string | undefined;
  /** How many reverse proxies stand between players and this server. */
  trustProxyHops: number;
  /** How many rooms may exist at once. */
  maxRooms: number;
  /** Where games are kept while the server restarts. Undefined keeps them in memory only. */
  saveFile: string | undefined;
}

const MAX_PROXY_HOPS = 10;

function readPublicOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.href !== `${url.origin}/`) {
    throw new Error(`Invalid PUBLIC_ORIGIN: ${value}. Use a form like https://game.example`);
  }
  return url.origin;
}

export function readEnv(env: NodeJS.ProcessEnv): EnvConfig {
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid PORT: ${env.PORT}`);
  const hops = env.TRUST_PROXY_HOPS?.trim() || '0';
  if (!/^\d+$/.test(hops) || Number(hops) > MAX_PROXY_HOPS) throw new Error(`Invalid TRUST_PROXY_HOPS: ${env.TRUST_PROXY_HOPS}`);
  const maxRooms = env.MAX_ROOMS?.trim() || String(DEFAULT_MAX_ROOMS);
  if (!/^[1-9]\d{0,3}$/.test(maxRooms)) throw new Error(`Invalid MAX_ROOMS: ${env.MAX_ROOMS}`);
  const saveFile = env.SAVE_FILE?.trim() || undefined;
  if (saveFile && !isAbsolute(saveFile)) throw new Error(`Invalid SAVE_FILE: ${saveFile}. Use a full path like /var/lib/byabsayi/games.json`);
  // Vite's development server. In production only what is listed may connect from elsewhere.
  const defaultOrigins = env.NODE_ENV === 'production' ? '' : 'http://localhost:5173';
  const corsOrigins = (env.CORS_ORIGIN ?? defaultOrigins)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return {
    port,
    host: env.HOST?.trim() || '127.0.0.1',
    corsOrigins,
    publicOrigin: readPublicOrigin(env.PUBLIC_ORIGIN?.trim()),
    trustProxyHops: Number(hops),
    maxRooms: Number(maxRooms),
    saveFile,
  };
}
