/**
 * A load test against the built server, run the way it is in production, on this machine only.
 * Run with `npm run test:load`; it takes about ten minutes. LOAD_SECONDS sets how long each step is measured.
 *
 * Every simulated player has an address of its own through X-Forwarded-For, with one trusted proxy, so
 * the production limits all apply. Attackers run in a separate process, so that the work of attacking
 * does not show up in the players' latency.
 */
import assert from 'node:assert/strict';
import { fork, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { cpus, release, totalmem } from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  AVATARS,
  PLAYER_COLORS,
  type AckResult,
  type ClientToServerEvents,
  type GameState,
  type SeatCredentials,
  type ServerToClientEvents,
} from '@byabsayi/shared';
import { io as connect, type Socket } from 'socket.io-client';
import type { PlayerIntent } from '../server/src/engine/types.js';
import { RawSocket } from '../server/test/rawSocket.js';
import type { ProbeReport } from './loadProbe.js';
import { nextIntent } from './policy.js';

const STEP_SECONDS = Number(process.env.LOAD_SECONDS ?? 45);
const HUMAN_ROOMS = 50;
const PLAYERS_PER_ROOM = 4;
const ROOM_CAP = 500;
const WINDOW_MS = 10_000;

type AttackKind = 'flood' | 'reconnect' | 'slow';
interface AttackReport {
  connections: number;
  /** Connections the server refused or dropped before they could be used. */
  refused: number;
  frames: number;
  /** Seconds each connection lasted once the attack on it began. */
  lasted: number[];
}

// ---------------------------------------------------------------------------------------------------
// Attackers

/** One address each, so that what one attack uses up does not hold back the next. */
const from = (kind: AttackKind) => ({ 'X-Forwarded-For': { flood: '198.51.100.66', reconnect: '198.51.100.67', slow: '198.51.100.68' }[kind] });

/** Sends unknown events as fast as the connection takes them, returning a second after each closing, which keeps it under the limit on new connections. */
async function flood(url: string, report: AttackReport): Promise<never> {
  for (;;) {
    const raw = await RawSocket.open(url, from('flood')).enter();
    report.connections += 1;
    const start = performance.now();
    while (!raw.isClosed) {
      for (let i = 0; i < 100; i++) raw.event('nonsense', i);
      report.frames += 100;
      await sleep(0);
    }
    report.lasted.push((performance.now() - start) / 1_000);
    await sleep(1_100);
  }
}

/** Fifty loops, as many as one address may have connections, that connect, enter and hang up. Nearly all are refused. */
async function reconnect(url: string, report: AttackReport): Promise<void> {
  const loop = async (): Promise<never> => {
    for (;;) {
      const raw = RawSocket.open(url, from('reconnect'));
      await raw.enter().then(() => (report.connections += 1), () => (report.refused += 1));
      raw.tcp.destroy();
    }
  };
  await Promise.all(Array.from({ length: 50 }, loop));
}

/**
 * Plays against bots, then stops reading but answers heartbeats blindly and keeps asking for its whole
 * state, slowly enough for every other limit. The operating system holds the first few megabytes, which
 * at this rate lasts longer than the test, so the server is expected to stay unharmed rather than to
 * close the connection. connections.test.ts sends enough to see it closed.
 */
async function slow(url: string, report: AttackReport): Promise<void> {
  const raw = await RawSocket.open(url, from('slow')).enter();
  report.connections += 1;
  const ask = (id: number, name: string, payload?: unknown): void => raw.packet(`42${id}${JSON.stringify(payload === undefined ? [name] : [name, payload])}`);
  ask(1, 'room:create', { name: 'Slow', avatar: 'kite', color: 'blue', settings: { startingCash: 15000, maxPlayers: 6 } });
  await raw.until('"playerToken"');
  const { data: seat } = JSON.parse(/431\[(\{.*?\}\})\]/.exec(raw.received)![1]!) as { data: SeatCredentials };
  for (let i = 0; i < 5; i++) raw.event('room:addBot');
  raw.event('room:start');
  await raw.until('GAME_STARTED');
  raw.tcp.pause();
  const start = performance.now();
  for (let i = 0; !raw.isClosed; i++) {
    if (i % 10 === 0) raw.packet('3');
    raw.event('room:rejoin', { roomCode: seat.roomCode, playerToken: seat.playerToken });
    report.frames += 1;
    await sleep(550);
  }
  report.lasted.push((performance.now() - start) / 1_000);
}

if (process.argv[2] === 'attack') {
  const [, , , kind, url] = process.argv as [string, string, string, AttackKind, string];
  const report: AttackReport = { connections: 0, refused: 0, frames: 0, lasted: [] };
  process.on('message', () => process.send?.(report));
  process.on('disconnect', () => process.exit(0));
  await { flood, reconnect, slow }[kind](url, report);
  // Stay to be asked for the report.
  await new Promise(() => {});
}

async function startAttack(kind: AttackKind, url: string) {
  const child = fork(fileURLToPath(import.meta.url), ['attack', kind, url], { stdio: 'inherit' });
  return {
    async stop(): Promise<AttackReport> {
      child.send('report');
      const [report] = (await once(child, 'message')) as [AttackReport];
      child.kill();
      return report;
    },
  };
}

// ---------------------------------------------------------------------------------------------------
// The server

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

class LoadedServer {
  readonly url: string;
  readonly #child: ChildProcess;

  private constructor(url: string, child: ChildProcess) {
    this.url = url;
    this.#child = child;
    child.once('exit', (code) => {
      if (code !== 0) console.error(`The server exited with code ${code}`);
    });
  }

  static async start(): Promise<LoadedServer> {
    const port = await freePort();
    const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
    const child = spawn(process.execPath, ['--import', new URL('./loadProbe.ts', import.meta.url).href, file('../server/dist/index.js')], {
      env: { PATH: process.env.PATH, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), TRUST_PROXY_HOPS: '1', MAX_ROOMS: String(ROOM_CAP) },
      stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    });
    await once(child.stdout!, 'data');
    return new LoadedServer(`http://127.0.0.1:${port}`, child);
  }

  async probe(request: 'read' | 'reset'): Promise<ProbeReport> {
    this.#child.send(request);
    return ((await once(this.#child, 'message')) as [ProbeReport])[0];
  }

  /** Reports how many seconds a normal shutdown took. */
  async stop(): Promise<number> {
    const start = performance.now();
    this.#child.kill('SIGTERM');
    if (this.#child.exitCode === null) await once(this.#child, 'exit');
    return (performance.now() - start) / 1_000;
  }
}

// ---------------------------------------------------------------------------------------------------
// Players

const stats = {
  latencies: [] as number[],
  refusals: new Map<string, number>(),
  disconnects: new Map<string, number>(),
  timeouts: 0,
  busiestWindow: 0,
  updates: 0,
};
const tally = (counts: Map<string, number>, key: string): void => void counts.set(key, (counts.get(key) ?? 0) + 1);

const EVENT_OF = {
  ROLL: 'turn:roll', END_TURN: 'turn:end', JAIL_PAY: 'jail:pay', JAIL_USE_CARD: 'jail:useCard', BUY: 'property:buy',
  DECLINE: 'property:decline', BUILD: 'property:build', SELL_BUILDING: 'property:sellBuilding', MORTGAGE: 'property:mortgage',
  UNMORTGAGE: 'property:unmortgage', BID: 'auction:bid', PASS: 'auction:pass', SETTLE_DEBT: 'debt:settle',
  DECLARE_BANKRUPTCY: 'debt:bankrupt',
} as const satisfies Partial<Record<PlayerIntent['type'], keyof ClientToServerEvents>>;

let addresses = 0;

class Player {
  readonly #socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  readonly #index: number;
  readonly #sentAt: number[] = [];
  #state: GameState | null = null;
  #timer: NodeJS.Timeout | undefined;
  #chat: NodeJS.Timeout | undefined;
  #closing = false;
  seat!: SeatCredentials;

  constructor(url: string, index: number) {
    this.#index = index;
    addresses += 1;
    const address = `10.${addresses >> 16}.${(addresses >> 8) & 255}.${addresses & 255}`;
    this.#socket = connect(url, { transports: ['websocket'], reconnection: false, forceNew: true, extraHeaders: { 'X-Forwarded-For': address } });
    this.#socket.on('connect_error', (error) => tally(stats.disconnects, `connect: ${error.message}`));
    this.#socket.on('connect', () => this.#socket.io.engine.on('packetCreate', () => this.#countPacket()));
    this.#socket.on('disconnect', (reason) => {
      if (!this.#closing) tally(stats.disconnects, reason);
    });
    this.#socket.on('game:update', ({ state }) => {
      stats.updates += 1;
      this.#state = state;
      this.#think();
    });
  }

  #countPacket(): void {
    const now = Date.now();
    this.#sentAt.push(now);
    while (this.#sentAt[0]! <= now - WINDOW_MS) this.#sentAt.shift();
    stats.busiestWindow = Math.max(stats.busiestWindow, this.#sentAt.length);
  }

  async request(event: string, ...payload: unknown[]): Promise<AckResult<unknown>> {
    const start = performance.now();
    const raw = this.#socket.timeout(10_000) as unknown as { emitWithAck(event: string, ...args: unknown[]): Promise<AckResult<unknown>> };
    try {
      const result = await raw.emitWithAck(event, ...payload);
      stats.latencies.push(performance.now() - start);
      if (!result.ok) tally(stats.refusals, `${event} ${result.code}`);
      return result;
    } catch {
      if (!this.#closing) stats.timeouts += 1;
      return { ok: false, code: 'INTERNAL', message: 'No answer' };
    }
  }

  async enter(event: 'room:create' | 'room:join', payload: object): Promise<AckResult<unknown>> {
    const profile = { name: `Player ${this.#index}`, avatar: AVATARS[this.#index], color: PLAYER_COLORS[this.#index] };
    const result = await this.request(event, { ...profile, ...payload });
    if (result.ok) {
      this.seat = result.data as SeatCredentials;
      this.#chat = setInterval(() => void this.request('chat:send', { text: 'Your turn, hurry up!' }), 20_000 + Math.random() * 20_000);
    }
    return result;
  }

  /** Answers offers and makes the moves that are this player's, after a person's pause for thought. */
  #think(): void {
    const state = this.#state!;
    if (this.#timer || state.phase === 'LOBBY' || state.phase === 'GAME_OVER') return;
    const move = this.#nextMove(state);
    if (!move) return;
    this.#timer = setTimeout(async () => {
      this.#timer = undefined;
      const current = this.#nextMove(this.#state!);
      if (current) await this.request(...current);
    }, 400 + Math.random() * 800);
  }

  #nextMove(state: GameState): [event: string, ...payload: unknown[]] | null {
    const me = state.players.find((p) => p.id === this.seat?.playerId);
    if (!me || me.bankrupt || state.phase === 'MOVING' || state.phase === 'GAME_OVER' || state.pending?.type === 'CARD') return null;
    const offer = state.trades.find((trade) => trade.toId === me.id);
    if (offer) return ['trade:respond', { tradeId: offer.id, accept: false }];
    if (state.pending?.type === 'AUCTION' && !this.#maySpeak(state.pending.auction, me.id)) return null;
    const intent = nextIntent(state);
    if (!intent || intent.playerId !== me.id) return null;
    const { type, playerId: _playerId, ...payload } = intent;
    const event = EVENT_OF[type as keyof typeof EVENT_OF];
    return Object.keys(payload).length > 0 ? [event, payload] : [event];
  }

  #maySpeak({ bidderIds, passedIds, highBidderId }: { bidderIds: string[]; passedIds: string[]; highBidderId: string | null }, id: string): boolean {
    return bidderIds.includes(id) && !passedIds.includes(id) && highBidderId !== id;
  }

  leave(): void {
    this.#closing = true;
    clearTimeout(this.#timer);
    clearInterval(this.#chat);
    this.#socket.disconnect();
  }
}

const players: Player[] = [];

async function openRoom(url: string, humans: number, bots: number): Promise<AckResult<unknown>> {
  const room = Array.from({ length: humans }, (_, i) => new Player(url, i));
  const [host, ...guests] = room as [Player, ...Player[]];
  const created = await host.enter('room:create', { settings: { startingCash: 15000, maxPlayers: humans + bots } });
  if (!created.ok) {
    room.forEach((player) => player.leave());
    return created;
  }
  players.push(...room);
  for (const guest of guests) await guest.enter('room:join', { roomCode: host.seat.roomCode });
  for (let i = 0; i < bots; i++) await host.request('room:addBot');
  return host.request('room:start');
}

async function openRooms(url: string, count: number, humans: number, bots: number): Promise<void> {
  for (let opened = 0; opened < count; ) {
    const batch = Math.min(10, count - opened);
    const results = await Promise.all(Array.from({ length: batch }, () => openRoom(url, humans, bots)));
    for (const result of results) assert.ok(result.ok, `A room could not be opened: ${JSON.stringify(result)}`);
    opened += batch;
    // Rooms that start together would also move together.
    await sleep(150);
  }
}

// ---------------------------------------------------------------------------------------------------
// Measuring

const generatorDelay = monitorEventLoopDelay({ resolution: 10 });
generatorDelay.enable();
const rows: Record<string, string | number>[] = [];

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] ?? NaN;
}

async function measure(server: LoadedServer, step: string, seconds = STEP_SECONDS): Promise<void> {
  await server.probe('reset');
  generatorDelay.reset();
  stats.latencies = [];
  stats.updates = 0;
  stats.busiestWindow = 0;
  stats.timeouts = 0;
  stats.disconnects.clear();
  stats.refusals.clear();
  let peakRss = 0;
  const end = Date.now() + seconds * 1_000;
  while (Date.now() < end) {
    await sleep(1_000);
    peakRss = Math.max(peakRss, (await server.probe('read')).rssMb);
  }
  const report = await server.probe('read');
  const latencies = stats.latencies.sort((a, b) => a - b);
  const total = (counts: Map<string, number>): number => [...counts.values()].reduce((sum, count) => sum + count, 0);
  const row = {
    step,
    'loop p50': report.p50.toFixed(1),
    'loop p99': report.p99.toFixed(1),
    'loop max': report.max.toFixed(1),
    'CPU %': report.cpuPercent.toFixed(0),
    'RSS peak MB': peakRss.toFixed(0),
    'heap MB': report.heapMb.toFixed(0),
    acks: latencies.length,
    'ack p50': percentile(latencies, 50).toFixed(1),
    'ack p99': percentile(latencies, 99).toFixed(1),
    'ack max': (latencies.at(-1) ?? NaN).toFixed(1),
    'no ack': stats.timeouts,
    disconnects: total(stats.disconnects),
    'updates/s': (stats.updates / seconds).toFixed(0),
    'most packets/10s': stats.busiestWindow,
    'tester p99': (generatorDelay.percentile(99) / 1e6).toFixed(1),
  };
  rows.push(row);
  console.log(JSON.stringify(row));
  if (stats.disconnects.size > 0) console.log('  disconnects', Object.fromEntries(stats.disconnects));
  if (stats.refusals.size > 0) console.log('  refusals', Object.fromEntries(stats.refusals));
}

function printTable(): void {
  const columns = Object.keys(rows[0]!);
  console.log(`\n| ${columns.join(' | ')} |\n|${columns.map(() => ' --- ').join('|')}|`);
  for (const row of rows) console.log(`| ${columns.map((column) => row[column]).join(' | ')} |`);
}

async function endAll(server: LoadedServer): Promise<void> {
  players.splice(0).forEach((player) => player.leave());
  await sleep(500);
  console.log(`Shut down in ${(await server.stop()).toFixed(1)}s`);
}

console.log(`Node ${process.version}, Linux ${release()}, ${cpus()[0]?.model.trim()} (${cpus().length} threads), ${(totalmem() / 2 ** 30).toFixed(0)} GB`);
console.log(`Times in ms. Each step is measured for ${STEP_SECONDS}s\n`);

const summarise = ({ connections, refused, frames, lasted }: AttackReport): string => {
  const longest = lasted.length > 0 ? `${Math.max(...lasted).toFixed(2)}s at most` : 'never closed';
  return `  attacker: ${connections} connections, ${refused} refused, ${frames} messages sent, closed after: ${longest}`;
};

const attacked = await LoadedServer.start();
await measure(attacked, 'idle server', 5);
await openRooms(attacked.url, HUMAN_ROOMS, PLAYERS_PER_ROOM, 0);
await measure(attacked, `a. ${HUMAN_ROOMS} rooms, ${HUMAN_ROOMS * PLAYERS_PER_ROOM} players`);
for (const [kind, name, seconds] of [
  ['flood', 'b1. plus a flooding client', STEP_SECONDS],
  ['reconnect', 'b2. plus a reconnect flood', STEP_SECONDS],
  ['slow', 'c. plus a client that stops reading', Math.max(STEP_SECONDS, 150)],
] as const) {
  const attack = await startAttack(kind, attacked.url);
  await measure(attacked, name, seconds);
  console.log(summarise(await attack.stop()));
}
await measure(attacked, 'after the attacks');
await endAll(attacked);

const ramped = await LoadedServer.start();
await openRooms(ramped.url, HUMAN_ROOMS, PLAYERS_PER_ROOM, 0);
for (let total = 100; total <= ROOM_CAP; total += 100) {
  await openRooms(ramped.url, total === 100 ? total - HUMAN_ROOMS : 100, 1, 5);
  await measure(ramped, `d. ${total} rooms, ${total - HUMAN_ROOMS} with bots, ${players.length} players`);
}
const refused = await openRoom(ramped.url, 1, 5);
console.log(`Room ${ROOM_CAP + 1}: ${refused.ok ? 'opened' : refused.code}`);
const attack = await startAttack('reconnect', ramped.url);
await measure(ramped, `d. ${ROOM_CAP} rooms plus a reconnect flood`);
console.log(summarise(await attack.stop()));
await endAll(ramped);
printTable();
process.exit(0);
