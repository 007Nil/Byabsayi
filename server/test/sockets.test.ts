import { describe, expect, it, vi } from 'vitest';
import { Client, diceScript, FAST, startApp, startedPair, WAIT_MS } from './client.js';

describe('a complete game over sockets', () => {
  it('reaches GAME_OVER with a mid-turn reconnect, leaking nothing secret', async () => {
    const { dice, rng } = diceScript();
    const { url } = await startApp({ rng });
    const { host, guest } = await startedPair(url);
    const clients = [host, guest];

    // Host buys Jaipur.
    dice.push(3, 4);
    expect(await host.tell('turn:roll')).toEqual({ ok: true });
    await host.until((s) => s.pending?.type === 'BUY_OR_AUCTION');

    // Mid-decision the host's connection drops and a new one takes the seat back.
    const before = host.state;
    host.socket.disconnect();
    await guest.until((s) => s.players[0]?.connected === false);
    const hostAgain = new Client(url);
    clients.push(hostAgain);
    const rejoined = await hostAgain.rejoin(host.seat);
    expect(rejoined).toMatchObject({ ok: true, data: { playerId: host.seat.playerId } });
    await hostAgain.until(() => true);
    expect(hostAgain.updates[0]?.events).toEqual([]);
    expect(hostAgain.state).toMatchObject({ pending: before.pending, currentPlayerId: before.currentPlayerId, deadline: before.deadline });
    await guest.until((s) => s.players[0]?.connected === true);

    expect(await hostAgain.tell('property:buy')).toEqual({ ok: true });
    expect(await hostAgain.tell('turn:end')).toEqual({ ok: true });

    // The guest declines Indore, and the host wins it at auction.
    dice.push(3, 5);
    await guest.tell('turn:roll');
    await guest.until((s) => s.pending?.type === 'BUY_OR_AUCTION');
    await guest.tell('property:decline');
    expect(await hostAgain.send('auction:bid', { tileId: 8, amount: 100 })).toEqual({ ok: true });
    expect(await guest.send('auction:pass', { tileId: 8 })).toEqual({ ok: true });
    await guest.until((s) => s.phase === 'MANAGE_PROPERTIES');
    expect(guest.state.properties[8]?.ownerId).toBe(host.seat.playerId);
    await guest.tell('turn:end');

    // The host draws a card, so deck handling is on the wire too.
    dice.push(3, 5);
    await hostAgain.until((s) => s.phase === 'ROLL_DICE' && s.currentPlayerId === host.seat.playerId);
    await hostAgain.tell('turn:roll');
    await hostAgain.until((s) => s.log.some((entry) => entry.text.includes(' drew: ')));

    // The guest gives up, which ends a two-player game.
    expect(await guest.tell('room:leave')).toEqual({ ok: true });
    await hostAgain.until((s) => s.phase === 'GAME_OVER');
    expect(hostAgain.state).toMatchObject({ winnerId: host.seat.playerId, pending: null, deadline: null });

    const allPushed = clients.flatMap((c) => c.pushed).join('\n');
    for (const { seat } of clients) expect(allPushed).not.toContain(seat.playerToken);
    expect(allPushed).not.toMatch(/"(secret|decks|heldJailCards|stepSeq|stepEndsAt|playerToken|token)"/);
    // The only cards that may appear are those already drawn.
    const cardIds = new Set(allPushed.match(/(chance|chest)-\d+/g));
    expect(cardIds.size).toBeLessThanOrEqual(1);
  });
});

describe('seat replacement', () => {
  it('gives the seat to the newest connection and ignores the old one disconnecting late', async () => {
    const { url } = await startApp();
    const { host, guest } = await startedPair(url);
    const newer = new Client(url);
    expect(await newer.rejoin(host.seat)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(host.replaced).toBe(1));
    expect(await host.tell('turn:roll')).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });

    host.socket.disconnect();
    // A round trip after the disconnect proves the server has had the chance to process it.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await newer.send('chat:send', { text: 'still here' })).toEqual({ ok: true });
    expect(guest.updates.every((u) => u.state.players[0]?.connected)).toBe(true);
    expect(newer.state.players[0]?.connected).toBe(true);
  });

  it('rejects a wrong token and allows repeating a rejoin on the same connection', async () => {
    const { url } = await startApp();
    const { host } = await startedPair(url);
    const stranger = new Client(url);
    expect(await stranger.rejoin({ ...host.seat, playerToken: 'nope' })).toMatchObject({ ok: false, code: 'INVALID_TOKEN' });
    expect(await host.rejoin(host.seat)).toMatchObject({ ok: true });
    expect(host.replaced).toBe(0);
  });
});

describe('rooms', () => {
  it('reports free colours, unknown rooms and double joins', async () => {
    const { url } = await startApp();
    const host = await new Client(url).create();
    const guest = new Client(url);
    const clash = await guest.send('room:join', { name: 'R', avatar: 'kite', color: 'red', roomCode: host.seat.roomCode.toLowerCase() });
    expect(clash).toMatchObject({ ok: false, code: 'COLOR_TAKEN' });
    if (!clash.ok) expect(clash.freeColors).toHaveLength(7);
    const missing = host.seat.roomCode === 'AAAAA' ? 'BBBBB' : 'AAAAA';
    expect(await guest.send('room:join', { name: 'R', avatar: 'kite', color: 'blue', roomCode: missing })).toMatchObject({ code: 'ROOM_NOT_FOUND' });
    expect(await host.send('room:join', { name: 'R', avatar: 'kite', color: 'blue', roomCode: host.seat.roomCode })).toMatchObject({ code: 'ALREADY_IN_ROOM' });
    expect(await guest.tell('room:start')).toMatchObject({ code: 'NOT_IN_ROOM' });
  });

  it('are deleted when everyone leaves, when idle, and after finishing', async () => {
    const { app, url } = await startApp({ lifetimes: { idleMs: 100, finishedMs: 100 } });
    const solo = await new Client(url).create();
    expect(app.rooms.size).toBe(1);
    await solo.tell('room:leave');
    expect(app.rooms.size).toBe(0);

    const idle = await startedPair(url);
    idle.host.socket.disconnect();
    idle.guest.socket.disconnect();
    await vi.waitFor(() => expect(app.rooms.size).toBe(0), { timeout: WAIT_MS });

    const finished = await startedPair(url);
    await finished.guest.tell('room:leave');
    expect(app.rooms.size).toBe(1);
    await vi.waitFor(() => expect(app.rooms.size).toBe(0), { timeout: WAIT_MS });
    expect(await finished.host.tell('turn:roll')).toMatchObject({ code: 'NOT_IN_ROOM' });
  });

  it('frees a lobby seat after the grace period', async () => {
    const { url } = await startApp({ durations: { ...FAST, graceMs: 50 } });
    const host = await new Client(url).create();
    const guest = await new Client(url).join(host.seat.roomCode);
    host.socket.disconnect();
    await guest.until((s) => s.players.length === 1);
    expect(guest.state.players[0]?.isHost).toBe(true);
    expect(await new Client(url).rejoin(host.seat)).toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('advance an abandoned turn with their own timer', async () => {
    const { url } = await startApp({ durations: { ...FAST, graceMs: 50 } });
    const { host, guest } = await startedPair(url);
    host.socket.disconnect();
    await guest.until((s) => s.currentPlayerId === guest.seat.playerId);
    expect(guest.state.players[0]?.skippedTurns).toBe(1);
  });
});

describe('hostile input', () => {
  it('is rejected without harming the server', async () => {
    const { url } = await startApp();
    const { host, guest } = await startedPair(url);
    const bad: [string, ...unknown[]][] = [
      ['room:create'],
      ['room:create', null],
      ['room:join', { roomCode: 12345 }],
      ['room:rejoin', 'x'],
      ['property:build', { tileId: '7' }],
      ['property:mortgage', { tileId: 1.5 }],
      ['auction:bid', { tileId: 7, amount: -100 }],
      ['auction:bid', { tileId: 7, amount: Number.MAX_VALUE }],
      ['chat:send', { text: '   ' }],
      ['chat:send', { text: 'x'.repeat(201) }],
    ];
    for (const [event, ...args] of bad) {
      expect(await host.raw(event, ...args), event).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });
    }
    // Missing acks, stray arguments, and names of internal actions.
    const emitter = host.socket as unknown as { emit(event: string, ...args: unknown[]): void };
    for (const event of ['room:create', 'turn:end', 'room:rejoin', 'auction:pass', 'TIMEOUT', 'MOVE_DONE', 'FORFEIT', 'SET_CONNECTED']) {
      emitter.emit(event);
      emitter.emit(event, { playerId: guest.seat.playerId }, 42, null);
    }
    // A payload cannot claim someone else's identity.
    expect(await guest.raw('turn:roll', { playerId: host.seat.playerId })).toMatchObject({ code: 'NOT_YOUR_TURN' });
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect(guest.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: host.seat.playerId });
  });

  it('is rate limited for chat and room attempts', async () => {
    const { url } = await startApp({ rateLimits: { chat: { max: 2, windowMs: 60_000 }, roomAttempts: { max: 3, windowMs: 60_000 } } });
    const host = await new Client(url).create();
    expect(await host.send('chat:send', { text: 'one' })).toEqual({ ok: true });
    expect(await host.send('chat:send', { text: 'two' })).toEqual({ ok: true });
    expect(await host.send('chat:send', { text: 'three' })).toMatchObject({ code: 'RATE_LIMITED' });

    const guesses = [];
    for (let i = 0; i < 3; i++) guesses.push(await new Client(url).rejoin({ ...host.seat, playerToken: `guess${i}` }));
    expect(guesses.map((g) => !g.ok && g.code)).toEqual(['INVALID_TOKEN', 'INVALID_TOKEN', 'RATE_LIMITED']);
  });
});
