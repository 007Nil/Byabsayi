import { describe, expect, it, vi } from 'vitest';
import type { App } from '../src/app.js';
import { DEFAULT_CONNECTION_LIMITS, type ConnectionLimits } from '../src/config.js';
import { Client, MANY_ATTEMPTS, startApp, startedPair, WAIT_MS } from './client.js';
import { RawSocket } from './rawSocket.js';

const from = (address: string) => ({ 'X-Forwarded-For': address });
const settled = (app: App) => vi.waitFor(() => expect(app.connections).toMatchObject({ total: 0, addresses: 0 }), { timeout: WAIT_MS });
const isConnected = (client: Client) => vi.waitFor(() => expect(client.socket.connected).toBe(true), { timeout: WAIT_MS });
const refusal = (client: Client) => new Promise<string>((resolve) => client.socket.once('connect_error', (error) => resolve(error.message)));

describe('attempts per address', () => {
  const missing = { roomCode: 'ZZZZZ', playerToken: 'x', name: 'R', avatar: 'kite', color: 'blue' } as const;

  it('are counted separately for create, join and rejoin', async () => {
    const one = { max: 1, windowMs: 60_000 };
    const { url } = await startApp({ rateLimits: { create: one, join: one, rejoin: one } });
    const client = await new Client(url).create();
    expect(await client.tell('room:leave')).toEqual({ ok: true });
    expect(await client.send('room:join', missing)).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    expect(await client.send('room:rejoin', missing)).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    expect(await client.send('room:join', missing)).toMatchObject({ code: 'RATE_LIMITED' });
    expect(await client.send('room:rejoin', missing)).toMatchObject({ code: 'RATE_LIMITED' });
    await expect(client.create()).rejects.toThrow(/Too many attempts/);
  });

  it('follow the address the trusted proxies report', async () => {
    const attempts = async (trustProxyHops: number, ...addresses: string[]) => {
      const { url } = await startApp({ trustProxyHops, rateLimits: { ...MANY_ATTEMPTS, join: { max: 1, windowMs: 60_000 } } });
      const codes = [];
      for (const address of addresses) codes.push(await new Client(url, from(address)).send('room:join', missing));
      return codes.map((result) => !result.ok && result.code);
    };
    // Spoofing: the leftmost entry changes, the one the proxy added does not.
    expect(await attempts(0, '1.1.1.1', '2.2.2.2')).toEqual(['ROOM_NOT_FOUND', 'RATE_LIMITED']);
    expect(await attempts(1, '1.1.1.1, 9.9.9.9', '2.2.2.2, 9.9.9.9')).toEqual(['ROOM_NOT_FOUND', 'RATE_LIMITED']);
    expect(await attempts(1, '9.9.9.8', '9.9.9.9')).toEqual(['ROOM_NOT_FOUND', 'ROOM_NOT_FOUND']);
    expect(await attempts(2, '1.1.1.1, 9.9.9.9, 10.0.0.1', '2.2.2.2, 9.9.9.9, 10.0.0.2')).toEqual(['ROOM_NOT_FOUND', 'RATE_LIMITED']);
    expect(await attempts(1, '2001:db8::1', '2001:db8::ffff:2')).toEqual(['ROOM_NOT_FOUND', 'RATE_LIMITED']);
  });
});

describe('new connections per address', () => {
  const attempts = { max: 3, windowMs: 400 };

  it('are limited before a WebSocket opens, counting refused ones, until the window ends', async () => {
    const { app, url } = await startApp({ trustProxyHops: 1, connectionLimits: { attempts, perAddress: 1 } });
    const seated = new Client(url, from('9.9.9.1'));
    await isConnected(seated);
    // Refused for having a connection open and for its origin, which count as well.
    const evil = RawSocket.open(url, { ...from('9.9.9.1'), Origin: 'https://evil.example' });
    const second = RawSocket.open(url, from('9.9.9.1'));
    await Promise.all([evil.closed, second.closed]);
    expect(evil.received).toMatch(/Origin not allowed$/);
    expect(second.received).toMatch(/Too many connections$/);
    seated.socket.disconnect();
    await settled(app);

    const third = RawSocket.open(url, from('9.9.9.1'));
    await third.closed;
    expect(third.received).toMatch(/^HTTP\/1\.1 400[^]*Too many attempts$/);
    expect(app.connections.total).toBe(0);
    await isConnected(new Client(url, from('9.9.9.2')));
    await vi.waitFor(async () => (await RawSocket.open(url, from('9.9.9.1')).enter()).tcp.destroy(), { timeout: WAIT_MS, interval: 150 });
  });

  it('leave room for a player who keeps reconnecting', async () => {
    const { app, url } = await startApp();
    const { host, guest } = await startedPair(url);
    let current = guest;
    for (let i = 0; i < 20; i++) {
      current.socket.disconnect();
      current = new Client(url);
      expect(await current.rejoin(guest.seat)).toMatchObject({ ok: true });
    }
    await host.until((s) => s.players[1]?.connected === true);
    expect(app.connections.total).toBe(2);
  });
});

describe('open connections', () => {
  it('are limited per address and in all, and freed when closed', async () => {
    const { app, url } = await startApp({ trustProxyHops: 1, connectionLimits: { perAddress: 2, total: 3 } });
    const [first, second] = [new Client(url, from('9.9.9.1')), new Client(url, from('9.9.9.1'))];
    await Promise.all([isConnected(first), isConnected(second)]);
    expect(await refusal(new Client(url, from('9.9.9.1')))).toBeTruthy();
    const third = new Client(url, from('9.9.9.2'));
    await isConnected(third);
    expect(await refusal(new Client(url, from('9.9.9.3')))).toBeTruthy();
    expect(app.connections).toMatchObject({ total: 3, addresses: 2 });

    first.socket.disconnect();
    await vi.waitFor(() => expect(app.connections.total).toBe(2));
    await isConnected(new Client(url, from('9.9.9.3')));
    for (const client of [second, third]) client.socket.disconnect();
    await vi.waitFor(() => expect(app.connections).toMatchObject({ total: 1, addresses: 1 }));
  });

  it('return to zero however they end', async () => {
    const { app, url } = await startApp();
    const failing = [
      RawSocket.open(url, { 'Sec-WebSocket-Key': 'bad' }),
      RawSocket.open(url, { 'Sec-WebSocket-Version': '99' }),
      RawSocket.open(url, {}, '/socket.io/?EIO=3&transport=websocket'),
      RawSocket.open(url, { Origin: 'https://evil.example' }),
      RawSocket.open(url, {}, '/socket.io/?EIO=4&transport=websocket&sid=nobody'),
      RawSocket.open(url, {}, '/elsewhere'),
    ];
    // The refusals above must not depend on the client hanging up.
    for (const raw of failing.slice(3)) await raw.closed;
    for (const raw of failing) raw.tcp.end();
    await settled(app);

    const abrupt = await RawSocket.open(url).enter();
    const garbage = await RawSocket.open(url).enter();
    const polite = new Client(url);
    await isConnected(polite);
    expect(app.connections.total).toBe(3);
    abrupt.tcp.resetAndDestroy();
    garbage.tcp.write(Buffer.alloc(64, 0xff));
    await garbage.closed;
    polite.socket.disconnect();
    await settled(app);
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });

  it('cannot be multiplied by asking to upgrade an existing one', async () => {
    const { app, url } = await startApp();
    const owner = await RawSocket.open(url).enter();
    const sid = /0\{"sid":"([^"]+)"/.exec(owner.received)![1]!;
    const extra = RawSocket.open(url, {}, `/socket.io/?EIO=4&transport=websocket&sid=${encodeURIComponent(sid)}`);
    await extra.closed;
    expect(extra.received).toMatch(/^HTTP\/1\.1 400/);
    expect(app.connections.total).toBe(1);
    expect(owner.isClosed).toBe(false);
  });

  it('are closed after a while without a seat, and only then', async () => {
    const { app, url } = await startApp({ connectionLimits: { seatlessMs: 150 } });
    const seated = await new Client(url).create();
    const leaver = await new Client(url).join(seated.seat.roomCode);
    const reasons: string[] = [];
    const idle = new Client(url);
    for (const client of [leaver, idle, seated]) client.socket.on('disconnect', (reason) => reasons.push(reason));
    await vi.waitFor(() => expect(idle.socket.connected).toBe(false), { timeout: WAIT_MS });
    await vi.waitFor(() => expect(reasons).toEqual(['io server disconnect']));
    expect(leaver.socket.connected).toBe(true);

    await leaver.tell('room:leave');
    await vi.waitFor(() => expect(leaver.socket.connected).toBe(false), { timeout: WAIT_MS });
    expect(seated.socket.connected).toBe(true);
    await vi.waitFor(() => expect(app.connections.total).toBe(1));
    // Pressing Join again connects again.
    leaver.socket.connect();
    await leaver.join(seated.seat.roomCode);
  });
});

describe('a connection that sends too much', () => {
  const connectionLimits = { packets: { max: 30, windowMs: 10_000 } };

  it('is closed for events, unknown events, pings and traffic before joining, while others play on', async () => {
    const { app, url } = await startApp({ connectionLimits });
    const { host, guest } = await startedPair(url);
    const senders: ((raw: RawSocket) => void)[] = [
      (raw) => raw.event('nonsense', { a: 1 }),
      (raw) => raw.event('turn:roll'),
      (raw) => raw.ping(),
      (raw) => raw.packet('3'),
    ];
    for (const send of senders) {
      const raw = await RawSocket.open(url).enter();
      for (let i = 0; i < 200; i++) send(raw);
      await raw.closed;
    }
    const early = RawSocket.open(url);
    await early.until('0{"sid"');
    for (let i = 0; i < 200; i++) early.packet('3');
    await early.closed;

    await vi.waitFor(() => expect(app.connections.total).toBe(2));
    expect(await guest.send('chat:send', { text: 'still here' })).toEqual({ ok: true });
    expect(await host.tell('turn:end')).toMatchObject({ code: 'WRONG_PHASE' });
    expect(host.state.players.every((p) => p.connected)).toBe(true);
  });

  it('counts per window', async () => {
    const { url } = await startApp({ connectionLimits: { packets: { max: 10, windowMs: 100 } } });
    const client = await new Client(url).create();
    for (let i = 0; i < 20; i++) {
      await client.tell('turn:roll');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(client.socket.connected).toBe(true);
  });

  it('loses its seat like any other dropped player', async () => {
    const { url } = await startApp({ connectionLimits });
    const { host, guest } = await startedPair(url);
    for (let i = 0; i < 40; i++) (guest.socket as unknown as { emit(event: string): void }).emit('nonsense');
    await host.until((s) => s.players[1]?.connected === false);
    const again = new Client(url);
    expect(await again.rejoin(guest.seat)).toMatchObject({ ok: true });
    await host.until((s) => s.players[1]?.connected === true);
  });
});

describe('a connection that stops reading', () => {
  const packets = { max: 1e6, windowMs: 10_000 };

  async function tableWithSlowReader(limits: Partial<ConnectionLimits>) {
    const { app, url } = await startApp({ connectionLimits: { packets, ...limits } });
    const host = await new Client(url).create(6);
    const slow = await RawSocket.open(url).enter();
    slow.event('room:join', { name: 'Slow', avatar: 'kite', color: 'blue', roomCode: host.seat.roomCode });
    await host.until((s) => s.players.length === 2);
    slow.tcp.pause();
    const isGone = () => host.state.players.find((p) => p.name === 'Slow')?.connected === false;
    /** Sends everyone two updates at a time. The operating system takes a few megabytes before any wait in the server. */
    async function update(times: number): Promise<void> {
      for (let i = 0; i < times && !isGone(); i++) {
        await host.tell('room:addBot');
        await host.send('room:removeBot', { playerId: host.state.players.find((p) => p.isBot)!.id });
      }
    }
    async function expectOnlySlowGone(): Promise<void> {
      expect(isGone()).toBe(true);
      await vi.waitFor(() => expect(app.connections.total).toBe(1));
      expect(await host.send('chat:send', { text: 'still here' })).toEqual({ ok: true });
    }
    return { slow, isGone, update, expectOnlySlowGone };
  }

  it('is closed when too many packets wait for it, while the room plays on', async () => {
    const { update, expectOnlySlowGone } = await tableWithSlowReader({ backlogPackets: 20, backlogBytes: 1e9 });
    await update(6_000);
    await expectOnlySlowGone();
  }, 40_000);

  it('is closed when it reads just enough for a large batch to be handed to TCP', async () => {
    const { slow, isGone, update, expectOnlySlowGone } = await tableWithSlowReader({ backlogPackets: 1e9, backlogBytes: 1024 * 1024 });
    await update(3_000);
    expect(isGone()).toBe(false);
    slow.tcp.resume();
    await new Promise((resolve) => setTimeout(resolve, 5));
    slow.tcp.pause();
    await update(3_000);
    await expectOnlySlowGone();
  }, 40_000);
});

describe('the origin of a connection', () => {
  const connects = async (url: string, origin: string, host?: string) => {
    const raw = RawSocket.open(url, { Origin: origin, ...(host ? { Host: host } : {}) });
    const accepted = await raw.enter().then(() => true, () => false);
    if (!accepted) expect(raw.received).toMatch(/^HTTP\/1\.1 400/);
    raw.tcp.destroy();
    return accepted;
  };

  it('has to match the host or be listed', async () => {
    const { url } = await startApp({ corsOrigins: ['https://friend.example'], publicOrigin: 'https://game.example' });
    const { host } = new URL(url);
    expect(await connects(url, `http://${host}`)).toBe(true);
    expect(await connects(url, 'http://192.168.1.5:3001', '192.168.1.5:3001')).toBe(true);
    expect(await connects(url, 'https://lan.example', 'LAN.example:443')).toBe(true);
    expect(await connects(url, 'https://friend.example')).toBe(true);
    expect(await connects(url, 'https://game.example')).toBe(true);
    for (const origin of ['https://evil.example', 'null', '', 'garbage', `http://${host}.evil.example`, 'http://127.0.0.1:1', 'http://localhost:5173', `ftp://${host}`]) {
      expect(await connects(url, origin), origin).toBe(false);
    }
  });

  it('may be missing, which no browser does', async () => {
    const { url } = await startApp();
    await (await RawSocket.open(url).enter()).tcp.destroy();
  });
});

it('the default limits are the ones agreed', () => {
  expect(DEFAULT_CONNECTION_LIMITS).toEqual({
    attempts: { max: 60, windowMs: 60_000 },
    total: 2_000, perAddress: 50, packets: { max: 60, windowMs: 10_000 }, backlogPackets: 100, backlogBytes: 1_048_576, seatlessMs: 120_000,
  });
});
