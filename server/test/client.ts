import type { AddressInfo } from 'node:net';
import type {
  Ack,
  AckResult,
  ClientToServerEvents,
  GameState,
  GameUpdate,
  PlayerColor,
  SeatCredentials,
  ServerToClientEvents,
} from '@byabsayi/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, expect, vi } from 'vitest';
import { createApp, type App, type AppOptions } from '../src/app.js';
import type { Rng } from '../src/engine/types.js';
import { RawSocket } from './rawSocket.js';

export const FAST = { decisionMs: 5_000, graceMs: 5_000, auctionMs: 300, auctionExtendMs: 100, moveBaseMs: 5, moveStepMs: 0, cardMs: 5 };
export const WAIT_MS = 3_000;
const PLENTY = { max: 1_000, windowMs: 60_000 };
/** Every test client shares one address. */
export const MANY_ATTEMPTS = { create: PLENTY, join: PLENTY, rejoin: PLENTY };

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  // They never answer a polite close, which would hold up the server's.
  RawSocket.destroyAll();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Dice are appended by the test as the game goes along. */
export function diceScript() {
  const dice: number[] = [];
  const rng: Rng = {
    die: () => {
      const next = dice.shift();
      if (next === undefined) throw new Error('Scripted dice ran out');
      return next;
    },
    int: () => 0,
  };
  return { dice, rng };
}

export async function startApp(options: Partial<AppOptions> = {}): Promise<{ app: App; url: string }> {
  const app = createApp({
    corsOrigins: [],
    durations: FAST,
    rateLimits: MANY_ATTEMPTS,
    // Tests play far faster than people do.
    connectionLimits: { packets: { max: 100_000, windowMs: 10_000 } },
    ...options,
  });
  await new Promise<void>((resolve) => app.http.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => app.close());
  return { app, url: `http://127.0.0.1:${(app.http.address() as AddressInfo).port}` };
}

type PayloadEvent = { [E in keyof ClientToServerEvents]: Parameters<ClientToServerEvents[E]>['length'] extends 2 ? E : never }[keyof ClientToServerEvents];
type BareEvent = Exclude<keyof ClientToServerEvents, PayloadEvent>;
type ResultOf<E extends keyof ClientToServerEvents> =
  Parameters<ClientToServerEvents[E]> extends [...unknown[], infer A] ? (A extends (result: infer R) => void ? R : never) : never;

export class Client {
  readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  readonly updates: GameUpdate[] = [];
  /** Every message the server pushed, exactly as received. */
  readonly pushed: string[] = [];
  replaced = 0;
  seat!: SeatCredentials;

  constructor(url: string, headers: Record<string, string> = {}) {
    this.socket = connect(url, { transports: ['websocket'], reconnection: false, forceNew: true, extraHeaders: headers });
    this.socket.onAny((event: string, ...args: unknown[]) => this.pushed.push(JSON.stringify([event, ...args])));
    this.socket.on('game:update', (update) => this.updates.push(update));
    this.socket.on('session:replaced', () => (this.replaced += 1));
    cleanups.push(() => this.socket.disconnect());
  }

  get state(): GameState {
    return this.updates.at(-1)!.state;
  }

  send<E extends PayloadEvent>(event: E, payload: Parameters<ClientToServerEvents[E]>[0]): Promise<ResultOf<E>> {
    return this.raw(event, payload) as Promise<ResultOf<E>>;
  }

  /** Sends an event that has no payload. */
  tell(event: BareEvent): Promise<AckResult> {
    return this.raw(event) as Promise<AckResult>;
  }

  raw(event: string, ...args: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No ack for ${event}`)), WAIT_MS);
      const ack: Ack = (result) => {
        clearTimeout(timer);
        resolve(result);
      };
      (this.socket as unknown as { emit(event: string, ...args: unknown[]): void }).emit(event, ...args, ack);
    });
  }

  until(condition: (state: GameState) => boolean): Promise<void> {
    return vi.waitFor(
      () => {
        if (!this.updates.length || !condition(this.state)) throw new Error(`Still waiting; phase ${this.updates.at(-1)?.state.phase}`);
      },
      { timeout: WAIT_MS, interval: 5 },
    );
  }

  async create(maxPlayers = 4): Promise<this> {
    const result = await this.send('room:create', {
      name: 'Asha', avatar: 'tiger', color: 'red', settings: { startingCash: 15000, maxPlayers },
    });
    if (!result.ok) throw new Error(result.message);
    this.seat = result.data;
    return this;
  }

  /** Asks for blue, or takes any free colour if a bot has it. */
  async join(roomCode: string, name = 'Ravi'): Promise<this> {
    const ask = (color: PlayerColor) => this.send('room:join', { name, avatar: 'kite', color, roomCode });
    let result = await ask('blue');
    if (!result.ok && result.freeColors?.[0]) result = await ask(result.freeColors[0]);
    if (!result.ok) throw new Error(result.message);
    this.seat = result.data;
    return this;
  }

  rejoin(seat: SeatCredentials) {
    this.seat = seat;
    return this.send('room:rejoin', { roomCode: seat.roomCode, playerToken: seat.playerToken });
  }
}

export async function startedPair(url: string) {
  const host = await new Client(url).create();
  const guest = await new Client(url).join(host.seat.roomCode);
  expect(await host.tell('room:start')).toEqual({ ok: true });
  await guest.until((s) => s.phase === 'ROLL_DICE');
  return { host, guest };
}
