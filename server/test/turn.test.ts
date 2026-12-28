import type { Avatar, PlayerColor } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { durations, Game } from './helpers.js';

describe('lobby', () => {
  it('lets only the host start, with at least two players', () => {
    const game = new Game(1, { started: false });
    expect(game.rejects({ type: 'START', playerId: 'p0' })).toBe('NOT_ENOUGH_PLAYERS');
    game.add('p1');
    expect(game.rejects({ type: 'START', playerId: 'p1' })).toBe('NOT_HOST');
    game.do({ type: 'START', playerId: 'p0' });
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p0' });
  });

  it('rejects taken colours, full rooms and late joiners', () => {
    const add = { type: 'ADD_PLAYER', playerId: 'x', name: 'x', avatar: 'kite' } as const;
    const game = new Game(2, { started: false });
    expect(game.rejects({ ...add, color: 'red' })).toBe('COLOR_TAKEN');
    game.arrange((s) => void (s.settings.maxPlayers = 2));
    expect(game.rejects({ ...add, color: 'pink' })).toBe('ROOM_FULL');
    game.do({ type: 'START', playerId: 'p0' });
    expect(game.rejects({ ...add, color: 'pink' })).toBe('GAME_IN_PROGRESS');
  });

  it('gives everyone a different avatar, keeping the one asked for when it is free', () => {
    const join = (playerId: string, avatar: Avatar, color: PlayerColor, name = playerId) => ({ type: 'ADD_PLAYER', playerId, name, avatar, color }) as const;
    const game = new Game(0, { started: false }).do(join('a', 'elephant', 'red')).do(join('b', 'kite', 'blue'));
    const avatars = () => game.state.players.map((p) => p.avatar);
    expect(avatars()).toEqual(['elephant', 'kite']);
    game.do(join('c', 'kite', 'green')).do(join('d', 'lotus', 'yellow'));
    expect(avatars()).toEqual(['elephant', 'kite', 'tiger', 'lotus']);

    const before = structuredClone(game.state.players);
    expect(game.rejects(join('e', 'kite', 'pink', 'a'))).toBe('NAME_TAKEN');
    expect(game.rejects(join('e', 'kite', 'red'))).toBe('COLOR_TAKEN');
    expect(game.state.players).toEqual(before);
    game.do(join('e', 'kite', 'pink')).do(join('f', 'kite', 'teal'));
    expect(new Set(avatars()).size).toBe(6);
  });

  it('frees a disconnected seat after the grace period and moves the host', () => {
    const game = new Game(2, { started: false }).do({ type: 'SET_CONNECTED', playerId: 'p0', connected: false });
    expect(game.state.deadline).toMatchObject({ kind: 'LOBBY_GRACE', at: game.now + durations.graceMs });
    game.expire();
    expect(game.state.players.map((p) => [p.id, p.isHost])).toEqual([['p1', true]]);
    expect(game.state.deadline).toBeNull();
  });
});

describe('turn flow', () => {
  it('moves, pays for Start on passing and on landing, and passes the dice', () => {
    const game = new Game().place('p0', 34).roll(1, 3);
    expect(game.player('p0')).toMatchObject({ position: 2, cash: 17000 });

    const landing = new Game().place('p0', 33).roll(1, 2);
    expect(landing.player('p0')).toMatchObject({ position: 0, cash: 17000 });
    landing.endTurn();
    expect(landing.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1', dice: null });
  });

  it('updates the position immediately and times MOVING from the steps', () => {
    const game = new Game().do({ type: 'ROLL', playerId: 'p0' }, 3, 4);
    expect(game.player('p0').position).toBe(7);
    expect(game.state.phase).toBe('MOVING');
    expect(game.state.deadline?.at).toBe(game.now + durations.moveBaseMs + 7 * durations.moveStepMs);
    expect(game.rejects({ type: 'ROLL', playerId: 'p0' })).toBe('WRONG_PHASE');
  });

  it('rejects actions out of turn and out of phase', () => {
    const game = new Game();
    expect(game.rejects({ type: 'ROLL', playerId: 'p1' })).toBe('NOT_YOUR_TURN');
    expect(game.rejects({ type: 'END_TURN', playerId: 'p0' })).toBe('WRONG_PHASE');
    expect(game.rejects({ type: 'BUY', playerId: 'p0' })).toBe('WRONG_PHASE');
    expect(game.rejects({ type: 'ROLL', playerId: 'stranger' })).toBe('NOT_ALLOWED');
  });

  it('buys at the listed price, and refuses without the cash', () => {
    const game = new Game().roll(3, 4).do({ type: 'BUY', playerId: 'p0' });
    expect(game.player('p0').cash).toBe(13800);
    expect(game.state.properties[7]?.ownerId).toBe('p0');
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');

    const poor = new Game().give('p0', [5]).cash('p0', 1000).roll(3, 4);
    expect(poor.rejects({ type: 'BUY', playerId: 'p0' })).toBe('INSUFFICIENT_FUNDS');
    expect(poor.rejects({ type: 'MORTGAGE', playerId: 'p0', tileId: 5 })).toBe('WRONG_PHASE');
  });

  it('charges tax', () => {
    expect(new Game().roll(2, 4).player('p0').cash).toBe(13000);
  });
});

describe('doubles', () => {
  it('grants another roll after the tile is resolved', () => {
    const game = new Game().place('p0', 14).roll(2, 2).endTurn();
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p0', doublesCount: 1 });
    game.roll(4, 5);
    expect(game.state.doublesCount).toBe(0);
  });

  it('sends the third consecutive double to jail and ends the turn without moving', () => {
    const game = new Game().place('p0', 14).roll(2, 2).endTurn().place('p0', 14).roll(2, 2).endTurn();
    expect(game.state.doublesCount).toBe(2);
    game.place('p0', 34).roll(3, 3);
    expect(game.player('p0')).toMatchObject({ position: 9, cash: 15000, jail: { inJail: true, attempts: 0 } });
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1', doublesCount: 0 });
  });

  it('gives no extra roll when doubles land on Go to Jail', () => {
    const game = new Game().place('p0', 23).roll(2, 2);
    expect(game.player('p0').jail.inJail).toBe(true);
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
    expect(game.endTurn().state.currentPlayerId).toBe('p1');
  });
});

describe('jail', () => {
  it('can be left by paying, after which the roll is normal', () => {
    const game = new Game().jail('p0').do({ type: 'JAIL_PAY', playerId: 'p0' });
    expect(game.player('p0')).toMatchObject({ cash: 14500, jail: { inJail: false } });
    expect(game.state.phase).toBe('ROLL_DICE');
    expect(game.roll(1, 1).state.doublesCount).toBe(1);
  });

  it('can be left with a card, which returns to its own deck', () => {
    const game = new Game().drawChance('chance-08').expire();
    expect(game.player('p0').jailFreeCards).toBe(1);
    expect(game.state.secret.decks.CHANCE).not.toContain('chance-08');
    game.arrange((s) => void (s.phase = 'ROLL_DICE')).jail('p0').do({ type: 'JAIL_USE_CARD', playerId: 'p0' });
    expect(game.player('p0')).toMatchObject({ jailFreeCards: 0, jail: { inJail: false } });
    expect(game.state.secret.decks.CHANCE.at(-1)).toBe('chance-08');
    expect(game.state.log.map((entry) => entry.text)).toContain(`${game.player('p0').name} left jail with a jail-free card.`);
    expect(game.rejects({ type: 'JAIL_USE_CARD', playerId: 'p0' })).toBe('NOT_ALLOWED');
  });

  it('refuses to use a card you do not have, or to pay without cash', () => {
    const game = new Game().jail('p0').cash('p0', 499);
    expect(game.rejects({ type: 'JAIL_USE_CARD', playerId: 'p0' })).toBe('NOT_ALLOWED');
    expect(game.rejects({ type: 'JAIL_PAY', playerId: 'p0' })).toBe('INSUFFICIENT_FUNDS');
  });

  it('is left by rolling doubles, which move the player but grant no extra roll', () => {
    const game = new Game().jail('p0').give('p0', [13]).roll(2, 2);
    expect(game.player('p0')).toMatchObject({ position: 13, cash: 15000, jail: { inJail: false } });
    expect(game.endTurn().state.currentPlayerId).toBe('p1');
  });

  it('logs how the player got out, and the fine whether chosen or forced', () => {
    const logged = (game: Game) => game.state.log.map((entry) => entry.text);
    const { name } = new Game().player('p0');
    const fine = `${name} paid the bank ₹500 for the jail fine.`;

    const chosen = logged(new Game().jail('p0').do({ type: 'JAIL_PAY', playerId: 'p0' }));
    expect(chosen.filter((text) => text === fine)).toHaveLength(1);
    expect(chosen).toContain(`${name} left jail.`);

    const forced = logged(new Game().jail('p0', 2).give('p0', [12]).roll(1, 2));
    expect(forced.filter((text) => text === fine)).toHaveLength(1);

    expect(logged(new Game().jail('p0').give('p0', [13]).roll(2, 2))).toContain(`${name} left jail by rolling doubles.`);
  });

  it('keeps the player in after a failed attempt', () => {
    const game = new Game().jail('p0').roll(1, 2);
    expect(game.player('p0')).toMatchObject({ position: 9, jail: { inJail: true, attempts: 1 } });
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
  });

  it('forces the fine after the third failed attempt, then moves by that roll', () => {
    const game = new Game().jail('p0', 2).give('p0', [12]).roll(1, 2);
    expect(game.player('p0')).toMatchObject({ position: 12, cash: 14500, jail: { inJail: false, attempts: 0 } });
  });

  it('makes a player short of the fine raise it, then moves by the same roll', () => {
    const game = new Game().jail('p0', 2).give('p0', [12]).cash('p0', 100).roll(1, 2);
    expect(game.debts).toEqual([{ debtorId: 'p0', creditorId: 'BANK', amount: 500, reason: 'JAIL_FINE' }]);
    expect(game.player('p0').jail.inJail).toBe(true);
    game.do({ type: 'MORTGAGE', playerId: 'p0', tileId: 12 }).do({ type: 'SETTLE_DEBT', playerId: 'p0' });
    expect(game.state.phase).toBe('MOVING');
    expect(game.player('p0')).toMatchObject({ position: 12, cash: 400, jail: { inJail: false } });
  });
});

describe('deadlines and connections', () => {
  const disconnect = (playerId: string) => ({ type: 'SET_CONNECTED', playerId, connected: false }) as const;
  const reconnect = (playerId: string) => ({ type: 'SET_CONNECTED', playerId, connected: true }) as const;

  it('ignores a stale timeout but honours one that survived unrelated updates', () => {
    const game = new Game();
    const first = game.state.deadline!.id;
    game.do(disconnect('p2'));
    expect(game.state.deadline!.id).toBe(first);
    game.roll(3, 4);
    const before = game.state;
    game.do({ type: 'TIMEOUT', deadlineId: first });
    expect(game.state).toBe(before);
    expect(game.events).toEqual([]);
  });

  it('rolls for a connected player who runs out of time', () => {
    const game = new Game().expire(3, 4);
    expect(game.player('p0').position).toBe(7);
  });

  it('gives a disconnected player their grace period, and does not restart the clock on reconnect', () => {
    const game = new Game();
    const original = game.state.deadline!;
    game.now += 40_000;
    game.do(disconnect('p0'));
    expect(game.state.deadline!.at).toBe(game.now + durations.graceMs);
    game.now += 20_000;
    game.do(reconnect('p0'));
    expect(game.state.deadline).toEqual(original);
  });

  it('skips a disconnected player at once when their grace is already over', () => {
    const game = new Game().do(disconnect('p1'));
    game.now += durations.graceMs + 1;
    game.arrange((s) => void (s.phase = 'MANAGE_PROPERTIES')).endTurn();
    expect(game.state.currentPlayerId).toBe('p1');
    expect(game.state.deadline!.at).toBeLessThanOrEqual(game.now);
    game.expire();
    expect(game.state.currentPlayerId).toBe('p2');
    expect(game.player('p1').skippedTurns).toBe(1);
  });

  it('forfeits after three consecutive skipped turns', () => {
    const game = new Game().give('p0', [1]).do(disconnect('p0'));
    for (let turn = 1; turn <= 3; turn++) {
      game.expire();
      expect(game.player('p0').skippedTurns).toBe(turn);
      if (turn < 3) game.arrange((s) => void (s.currentPlayerId = 'p2')).arrange((s) => void (s.phase = 'MANAGE_PROPERTIES')).endTurn();
    }
    expect(game.player('p0').bankrupt).toBe(true);
    expect(game.state.properties[1]?.ownerId).toBeNull();
    expect(game.state.currentPlayerId).toBe('p1');
  });

  it('resets the skip count on reconnect', () => {
    const game = new Game().do(disconnect('p0')).expire().do(reconnect('p0'));
    expect(game.player('p0')).toMatchObject({ skippedTurns: 0, connected: true, graceEndsAt: null });
  });

  it('declines a purchase and ends the turn on timeout', () => {
    const game = new Game().roll(3, 4).expire();
    expect(game.auction.tileId).toBe(7);
    game.expire();
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
    expect(game.expire().state.currentPlayerId).toBe('p1');
  });

  it('does not let connection changes affect movement, card or auction clocks', () => {
    const moving = new Game().do({ type: 'ROLL', playerId: 'p0' }, 3, 4);
    const card = new Game().drawChance('chance-01');
    const auction = new Game().roll(3, 4).do({ type: 'DECLINE', playerId: 'p0' });
    for (const game of [moving, card, auction]) {
      const before = game.state.deadline;
      expect(game.do(disconnect('p0')).state.deadline).toEqual(before);
    }
  });

  it('passes the host role on when the grace period lapses mid-game', () => {
    const game = new Game().place('p0', 14).roll(1, 3).endTurn().do(disconnect('p0'));
    expect(game.player('p0').isHost).toBe(true);
    game.now += durations.graceMs;
    game.roll(1, 2);
    expect(game.state.players.map((p) => p.isHost)).toEqual([false, true, false]);
  });

  it('pauses while nobody is connected, then resumes with the time that was left', () => {
    const game = new Game(2);
    const original = game.state.deadline!.at;
    game.do(disconnect('p1'));
    game.now += 10_000;
    game.do(disconnect('p0'));
    expect(game.state.deadline).toBeNull();

    game.now += 5 * 60_000;
    game.do(reconnect('p0'));
    expect(game.state.deadline!.at).toBe(original + 5 * 60_000);
    // p1 had 50 of 60 seconds left when the outage began.
    expect(game.player('p1').graceEndsAt).toBe(game.now + durations.graceMs - 10_000);
    expect(game.player('p0')).toMatchObject({ isHost: true, skippedTurns: 0 });
  });

  it('freezes a live auction during an outage', () => {
    const game = new Game(2).roll(3, 4).do({ type: 'DECLINE', playerId: 'p0' });
    const left = game.auction.endsAt - game.now;
    game.do(disconnect('p0')).do(disconnect('p1'));
    game.now += 120_000;
    game.do(reconnect('p1'));
    expect(game.auction.endsAt - game.now).toBe(left);
    expect(game.state.deadline).toMatchObject({ kind: 'AUCTION', at: game.auction.endsAt });
    game.do({ type: 'BID', playerId: 'p1', tileId: 7, amount: 100 });
  });

  it('does not let a bankrupt spectator keep the clock running', () => {
    const game = new Game(3).arrange((s) => void (s.players[2]!.bankrupt = true));
    game.do(disconnect('p0')).do(disconnect('p1'));
    expect(game.state.deadline).toBeNull();
  });
});
