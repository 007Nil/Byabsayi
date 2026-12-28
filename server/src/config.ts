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
};

export interface RateLimits {
  /** Room create/join/rejoin attempts per client address. */
  roomAttempts: { max: number; windowMs: number };
  /** Chat messages per connection. */
  chat: { max: number; windowMs: number };
  /** Trade offers per player. */
  tradeProposals: { max: number; windowMs: number };
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  roomAttempts: { max: 30, windowMs: 60_000 },
  chat: { max: 5, windowMs: 5_000 },
  tradeProposals: { max: 6, windowMs: 15_000 },
};

export interface EnvConfig {
  port: number;
  corsOrigins: string[];
}

export function readEnv(env: NodeJS.ProcessEnv): EnvConfig {
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid PORT: ${env.PORT}`);
  const corsOrigins = (env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return { port, corsOrigins };
}
