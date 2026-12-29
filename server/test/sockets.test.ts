import { describe, expect, it, vi } from 'vitest';
import { GameRoom } from '../src/rooms/GameRoom.js';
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

describe('room limits', () => {
  it('answers SERVER_BUSY when there are too many rooms', async () => {
    const { app, url } = await startApp({ maxRooms: 1 });
    const host = await new Client(url).create();
    await expect(new Client(url).create()).rejects.toThrow('Every room is in use');
    await host.tell('room:leave');
    await new Client(url).create();
    expect(app.rooms.size).toBe(1);
  });

  it('opens four rooms by default, and two per address', async () => {
    const { app, url } = await startApp({ trustProxyHops: 1 });
    const from = (address: string) => new Client(url, { 'X-Forwarded-For': address });
    for (const address of ['9.9.9.1', '9.9.9.2']) {
      await from(address).create();
      await from(address).create();
      await expect(from(address).create()).rejects.toThrow('Too many rooms');
    }
    await expect(from('9.9.9.3').create()).rejects.toThrow('Every room is in use');
    expect(app.rooms.size).toBe(4);
  });

  it('closes a lobby that never starts, telling its players, but not a game', async () => {
    const { app, url } = await startApp({ lifetimes: { lobbyMs: 300 }, connectionLimits: { seatlessMs: 200 } });
    const { host: playing } = await startedPair(url);
    const host = await new Client(url).create();
    const guest = await new Client(url).join(host.seat.roomCode);
    const reasons: string[] = [];
    for (const client of [host, guest]) client.socket.on('room:closed', (reason) => reasons.push(reason));
    await vi.waitFor(() => expect(reasons).toEqual(['LOBBY_EXPIRED', 'LOBBY_EXPIRED']), { timeout: WAIT_MS });
    expect(app.rooms.get(host.seat.roomCode)).toBeUndefined();
    // They may start again on the same connection, but not sit on it.
    expect(await host.create()).toBe(host);
    await vi.waitFor(() => expect(guest.socket.connected).toBe(false), { timeout: WAIT_MS });
    expect(app.rooms.get(playing.seat.roomCode)).toBeDefined();
    expect(playing.pushed.join()).not.toContain('room:closed');
  });

  it('allows a number of open rooms per address, counting those the creator has left', async () => {
    const { app, url } = await startApp({ trustProxyHops: 1, maxRoomsPerAddress: 2 });
    const from = (address: string) => new Client(url, { 'X-Forwarded-For': address });
    const first = await from('9.9.9.1').create();
    const guest = await from('9.9.9.2').join(first.seat.roomCode);
    await first.tell('room:leave');
    const second = await from('9.9.9.1').create();
    await expect(from('9.9.9.1').create()).rejects.toThrow('Too many rooms are open from your network. Close one, or try again later.');
    // Playing in someone else's room does not count against the guest.
    await guest.tell('room:leave');
    await guest.create();
    await from('9.9.9.2').create();
    await expect(from('9.9.9.2').create()).rejects.toThrow('Too many rooms');
    await from('9.9.9.1').create();
    expect([app.rooms.size, app.rooms.creators]).toEqual([4, 2]);
    expect([...first.pushed, ...second.pushed, ...guest.pushed].join()).not.toContain('9.9.9.');
  });

  it('counts a room no more once it is gone, however it ended', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, url } = await startApp({ maxRoomsPerAddress: 1, lifetimes: { idleMs: 60, finishedMs: 60, lobbyMs: 400 } });
    const gone = () => vi.waitFor(() => expect([app.rooms.size, app.rooms.creators]).toEqual([0, 0]), { timeout: WAIT_MS });

    // Empty.
    const solo = await new Client(url).create();
    await solo.tell('room:leave');
    await gone();
    // Failed creation.
    const join = vi.spyOn(GameRoom.prototype, 'join').mockImplementationOnce(() => {
      throw new Error('boom');
    });
    await expect(solo.create()).rejects.toThrow('Something went wrong');
    join.mockRestore();
    await gone();
    // Idle.
    (await new Client(url).create()).socket.disconnect();
    await gone();
    // Finished.
    const { guest } = await startedPair(url);
    await guest.tell('room:leave');
    await gone();
    // Never started.
    await solo.create();
    await gone();
    // Shutdown.
    await solo.create();
    app.rooms.closeAll();
    await gone();
    // Freed once each time, or this would allow a second.
    await solo.create();
    await expect(new Client(url).create()).rejects.toThrow('Too many rooms');
  });

  it('leaves no room or seat behind when entering fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, url } = await startApp();
    const host = await new Client(url).create();
    const profile = { name: 'Ravi', avatar: 'kite', color: 'blue' } as const;
    const settings = { startingCash: 15000, maxPlayers: 4 } as const;
    const stranger = new Client(url);
    const create = () => stranger.send('room:create', { ...profile, settings });

    // Refused by the rules, broken before the player is seated, and broken after.
    const join = vi.spyOn(GameRoom.prototype, 'join');
    join.mockReturnValueOnce({ error: { code: 'ROOM_FULL', message: 'Full' } });
    expect(await create()).toMatchObject({ code: 'ROOM_FULL' });
    join.mockImplementationOnce(() => {
      throw new Error('broken');
    });
    expect(await create()).toMatchObject({ code: 'INTERNAL' });
    join.mockRestore();
    const breakNextState = () => vi.spyOn(GameRoom.prototype, 'publicState', 'get').mockImplementationOnce(() => {
      throw new Error('broken');
    });
    breakNextState();
    expect(await create()).toMatchObject({ code: 'INTERNAL' });
    expect(app.rooms.size).toBe(1);

    breakNextState();
    expect(await stranger.send('room:join', { ...profile, roomCode: host.seat.roomCode })).toMatchObject({ code: 'INTERNAL' });
    expect(app.rooms.get(host.seat.roomCode)!.publicState.players).toHaveLength(1);
    vi.restoreAllMocks();
    await stranger.join(host.seat.roomCode);
  });

  it('refuses a name already in the room, with the reason', async () => {
    const { url } = await startApp();
    const host = await new Client(url).create();
    await expect(new Client(url).join(host.seat.roomCode, 'ａsha')).rejects.toThrow('Someone in this room already has that name');
  });
});

describe('hostile input', () => {
  it('cannot act as another player through a payload', async () => {
    const { dice, rng } = diceScript();
    const { url } = await startApp({ rng });
    const { host, guest } = await startedPair(url);
    dice.push(3, 4);
    await host.tell('turn:roll');
    await host.until((s) => s.pending?.type === 'BUY_OR_AUCTION');
    await host.tell('property:buy');
    const side = { cash: 0, tileIds: [], jailFreeCards: 0 };
    const offer = { toId: host.seat.playerId, give: { ...side, cash: 100 }, receive: { ...side, cash: 1 } };
    expect(await guest.raw('trade:propose', { ...offer, playerId: host.seat.playerId, type: 'FORFEIT' })).toEqual({ ok: true });
    await guest.until((s) => s.trades.length === 1);
    const [trade] = guest.state.trades;
    expect(trade).toMatchObject({ fromId: guest.seat.playerId, toId: host.seat.playerId });
    // Only the host may accept, whoever the guest claims to be.
    expect(await guest.raw('trade:respond', { tradeId: trade!.id, accept: true, playerId: host.seat.playerId })).toMatchObject({ ok: false });
    expect(await host.raw('trade:respond', { tradeId: trade!.id, accept: true, playerId: guest.seat.playerId })).toEqual({ ok: true });
  });

  it('survives a failure while a player disconnects', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { url } = await startApp();
    const { host, guest } = await startedPair(url);
    vi.spyOn(GameRoom.prototype, 'disconnect').mockImplementationOnce(() => {
      throw new Error('broken');
    });
    guest.socket.disconnect();
    await vi.waitFor(() => expect(logged).toHaveBeenCalledOnce());
    expect(await host.send('chat:send', { text: 'hello' })).toEqual({ ok: true });
    vi.restoreAllMocks();
  });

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
    const { url } = await startApp({ rateLimits: { chat: { max: 2, windowMs: 60_000 }, rejoin: { max: 2, windowMs: 60_000 } } });
    const host = await new Client(url).create();
    expect(await host.send('chat:send', { text: 'one' })).toEqual({ ok: true });
    expect(await host.send('chat:send', { text: 'two' })).toEqual({ ok: true });
    expect(await host.send('chat:send', { text: 'three' })).toMatchObject({ code: 'RATE_LIMITED' });

    const guesses = [];
    for (let i = 0; i < 3; i++) guesses.push(await new Client(url).rejoin({ ...host.seat, playerToken: `guess${i}` }));
    expect(guesses.map((g) => !g.ok && g.code)).toEqual(['INVALID_TOKEN', 'INVALID_TOKEN', 'RATE_LIMITED']);
  });
});
