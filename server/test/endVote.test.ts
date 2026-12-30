import { wealthOf, type RoundLimit } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { Client, FAST, startApp } from './client.js';
import { durations, Game } from './helpers.js';
import { checkInvariants, checkSavable } from './invariants.js';

const ask = (playerId: string) => ({ type: 'PROPOSE_END', playerId }) as const;
const agree = (playerId: string) => ({ type: 'ANSWER_END', playerId, agree: true }) as const;
const refuse = (playerId: string) => ({ type: 'ANSWER_END', playerId, agree: false }) as const;
const connect = (playerId: string, connected = true) => ({ type: 'SET_CONNECTED', playerId, connected }) as const;
const leave = (playerId: string) => ({ type: 'FORFEIT', playerId }) as const;

/** A turn that ends on Jail, where nothing happens. */
const quietTurn = (game: Game) => game.place(game.current.id, 6).roll(1, 2).endTurn();

/** `humans` people and one bot, with the game started. */
const withBot = (humans: number, roundLimit: RoundLimit = null) => {
  const game = new Game(humans, { started: false, roundLimit }).do({ type: 'ADD_BOT', playerId: 'p0', botId: 'bot' });
  return game.do({ type: 'START', playerId: 'p0' });
};

function expectEnded(game: Game, winnerId: string): void {
  expect(game.state).toMatchObject({ phase: 'GAME_OVER', winnerId, pending: null, trades: [], endVote: { isAgreed: true } });
  expect(game.events).toContainEqual({ type: 'GAME_OVER', winnerId });
  checkInvariants(game.state);
}

const expectGoingOn = (game: Game): void => {
  expect(game.state.phase).not.toBe('GAME_OVER');
  checkInvariants(game.state);
  checkSavable(game.state);
};

describe('a vote to end the game', () => {
  it('ends it once everyone has agreed, and ranks the players by wealth', () => {
    const game = new Game(3).cash('p0', 100).give('p0', [1, 3, 4], { buildingLevel: 5 }).cash('p1', 3_000).cash('p2', 3_100);
    game.do(ask('p1'));
    expect(game.state.endVote).toEqual({ byId: 'p1', turn: 1, agreedIds: ['p1'], isAgreed: false });
    expect(game.events).toEqual([{ type: 'END_PROPOSED', playerId: 'p1' }]);
    expectGoingOn(game);
    expect(game.do(agree('p2')).events).toEqual([{ type: 'END_ANSWERED', playerId: 'p2', agree: true }]);
    expectGoingOn(game);
    game.do(agree('p0'));
    expectEnded(game, 'p0');
    expect(game.state.players.map((p) => p.place)).toEqual([1, 3, 2]);
    expect(game.state.players.every((p) => !p.bankrupt)).toBe(true);
    const total = wealthOf(game.state, 'p0').total.toLocaleString('en-IN');
    expect(game.state.log.at(-1)!.text).toBe(`The game was ended by agreement. p0 wins with ₹${total}!`);
    for (const late of [ask('p0'), agree('p0'), refuse('p0')]) expect(game.rejects(late)).toBe('WRONG_PHASE');
  });

  it('leaves the turn and its clock alone while it is open', () => {
    const game = new Game(3);
    const { deadline } = game.state;
    game.now += 5_000;
    expect(game.do(ask('p2')).state.deadline).toEqual(deadline);
    expect(quietTurn(game).state).toMatchObject({ currentPlayerId: 'p1', endVote: { byId: 'p2' } });
  });

  it('is closed by anyone who wants to keep playing, also by those who had agreed', () => {
    const game = new Game(3).do(ask('p0')).do(refuse('p1'));
    expect(game.state.endVote).toBeNull();
    expect(game.events).toEqual([{ type: 'END_ANSWERED', playerId: 'p1', agree: false }]);
    expect(game.rejects(agree('p2'))).toBe('WRONG_PHASE');
    // The one who asked, and then one who had agreed.
    expect(game.do(ask('p1')).do(refuse('p1')).state.endVote).toBeNull();
    expect(game.do(ask('p2')).do(agree('p0')).do(refuse('p0')).state.endVote).toBeNull();
    expectGoingOn(game);
  });

  it('counts asking as agreeing while it is open, even for somebody who asked a moment ago', () => {
    const game = new Game(2).do(ask('p0')).do(refuse('p1')).do(ask('p1'));
    expect(game.do(ask('p0')).events[0]).toEqual({ type: 'END_ANSWERED', playerId: 'p0', agree: true });
    expectEnded(game, 'p1');
  });

  it('takes one answer from each player', () => {
    const game = new Game(3).do(ask('p0'));
    for (const again of [ask('p0'), agree('p0')]) expect(game.rejects(again)).toBe('NOT_ALLOWED');
    expect(game.rejects(ask('stranger'))).toBe('NOT_ALLOWED');
  });

  it('lapses after about one round, and only then may the same player ask again', () => {
    const game = new Game(3).do(ask('p0')).do(agree('p1'));
    quietTurn(quietTurn(game));
    expect(game.state.endVote).not.toBeNull();
    quietTurn(game);
    expect(game.state).toMatchObject({ turn: 4, endVote: null });
    expect(game.events).toContainEqual({ type: 'END_LAPSED' });
    expect(game.do(ask('p0')).state.endVote).toMatchObject({ byId: 'p0', turn: 4 });

    game.do(refuse('p1'));
    expect(game.rejects(ask('p0'))).toBe('NOT_ALLOWED');
    // Others may ask in the meantime.
    game.do(ask('p2')).do(refuse('p1'));
    quietTurn(quietTurn(game));
    expect(game.rejects(ask('p0'))).toBe('NOT_ALLOWED');
    expect(quietTurn(game).do(ask('p0')).state.endVote).toMatchObject({ byId: 'p0', turn: 7 });
  });

  it('ends the game at once when there is nobody else to ask', () => {
    const game = withBot(1).cash('bot', 20_000).do(ask('p0'));
    expect(game.eventTypes()).toEqual(['END_PROPOSED', 'GAME_OVER']);
    // Bots do not vote, but they can win.
    expectEnded(game, 'bot');

    // Not even a recent request stands in the way once the others are gone.
    const left = withBot(2).do(ask('p0')).do(refuse('p1')).do(leave('p1'));
    expectGoingOn(left);
    expectEnded(left.do(ask('p0')), 'bot');
  });

  it('is only for people who are in the game, and only during it', () => {
    expect(new Game(2, { started: false }).rejects(ask('p0'))).toBe('WRONG_PHASE');
    const game = withBot(3).do(leave('p2'));
    for (const id of ['p2', 'bot']) expect(game.rejects(ask(id))).toBe('NOT_ALLOWED');
    expect(game.rejects(agree('p0'))).toBe('WRONG_PHASE');
    game.do(ask('p0'));
    for (const id of ['p2', 'bot']) for (const answer of [agree(id), refuse(id)]) expect(game.rejects(answer)).toBe('NOT_ALLOWED');
  });
});

describe('a vote while players are away', () => {
  it('waits for somebody within their grace period', () => {
    const game = new Game(3).do(connect('p2', false));
    game.now += durations.graceMs - 1;
    game.do(ask('p0')).do(agree('p1'));
    expectGoingOn(game);
    expect(game.do(connect('p2')).state.endVote).toMatchObject({ isAgreed: false });
    expectEnded(game.do(agree('p2')), 'p2');
  });

  it('does without whoever is away for longer, who is still ranked and can win', () => {
    const game = new Game(3).cash('p2', 20_000).do(connect('p2', false));
    game.now += durations.graceMs;
    game.do(ask('p0'));
    expectGoingOn(game);
    expectEnded(game.do(agree('p1')), 'p2');
  });

  it('ends the game when the last one it waits for has been away too long', () => {
    // p1 has the turn, so the end of their grace period is also when they miss it.
    const game = quietTurn(new Game(2)).do(ask('p0')).do(connect('p1', false));
    expectGoingOn(game);
    game.expire();
    expect(game.eventTypes()).toContain('TURN_SKIPPED');
    expectEnded(game, 'p1');
  });

  it('cannot be decided alone by the first to return after everyone was gone', () => {
    const game = new Game(3).do(connect('p1', false));
    game.now += 10_000;
    game.do(connect('p2', false)).do(connect('p0', false));
    expect(game.state.deadline).toBeNull();
    // Far longer than anybody's grace period, which stood still meanwhile.
    game.now += 5 * durations.graceMs;
    game.do(connect('p0')).do(ask('p0'));
    expectGoingOn(game);
    expect(game.player('p1').graceEndsAt).toBe(game.now + durations.graceMs - 10_000);

    // p1 has less left than p2.
    game.now += durations.graceMs - 10_000;
    game.do({ type: 'ROLL', playerId: 'p0' }, 1, 2);
    expect(game.state.endVote).toMatchObject({ isAgreed: false });
    game.now += 10_000;
    game.expire();
    expectEnded(game, 'p2');
  });

  it('stays undecided if it was open when everyone left', () => {
    const game = new Game(3).do(ask('p0')).do(connect('p1', false)).do(connect('p2', false)).do(connect('p0', false));
    game.now += 5 * durations.graceMs;
    expect(game.do(connect('p0')).state.endVote).toMatchObject({ agreedIds: ['p0'], isAgreed: false });
    expectGoingOn(game);
    game.do(connect('p1')).do(connect('p2')).do(agree('p1'));
    expectEnded(game.do(agree('p2')), 'p2');
  });

  it('stands still when only somebody who is out returns', () => {
    const game = new Game(4).give('p1', [14]).cash('p0', 1).place('p0', 12).roll(1, 1).do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    game.do(ask('p1'));
    for (const id of ['p0', 'p1', 'p2', 'p3']) game.do(connect(id, false));
    game.now += 5 * durations.graceMs;
    game.do(connect('p0'));
    expect(game.state).toMatchObject({ deadline: null, endVote: { byId: 'p1', isAgreed: false } });
    expect(game.do(connect('p1')).state.endVote).toMatchObject({ isAgreed: false });
    expectGoingOn(game);
  });
});

describe('a vote when a voter goes', () => {
  it('needs only those who remain, when somebody leaves', () => {
    const game = new Game(3).do(ask('p0')).do(agree('p1')).do(leave('p2'));
    expectEnded(game, 'p1');
    expect(game.state.players.map((p) => p.place)).toEqual([2, 1, 3]);
  });

  it('goes on without the one who asked', () => {
    const game = new Game(4).do(ask('p0')).do(leave('p0'));
    expect(game.state.endVote).toMatchObject({ byId: 'p0', isAgreed: false });
    expectGoingOn(game);
    expectEnded(game.do(agree('p1')).do(agree('p2')).do(agree('p3')), 'p3');
  });

  it('needs only those who remain, when somebody goes bankrupt', () => {
    const game = new Game(3).give('p1', [14]).cash('p0', 1).do(ask('p1')).do(agree('p2'));
    game.place('p0', 12).roll(1, 1);
    expect(game.debts).toHaveLength(1);
    game.do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    expectEnded(game, 'p1');
  });

  it('gives no say to the bot that takes over a seat', () => {
    const game = new Game(3).do(ask('p0')).do(agree('p1')).do({ type: 'REMOVE_PLAYER', playerId: 'p0', targetId: 'p2' });
    expectEnded(game, 'p2');
  });

  it('lapses when only bots are left to play', () => {
    const game = new Game(2, { started: false });
    for (const botId of ['bot0', 'bot1']) game.do({ type: 'ADD_BOT', playerId: 'p0', botId });
    game.do({ type: 'START', playerId: 'p0' }).do(ask('p0')).do(leave('p1'));
    expectEnded(game, 'bot1');

    const watched = new Game(2, { started: false });
    for (const botId of ['bot0', 'bot1']) watched.do({ type: 'ADD_BOT', playerId: 'p0', botId });
    watched.do({ type: 'START', playerId: 'p0' }).do(ask('p1')).do(leave('p1'));
    watched.give('bot0', [14]).cash('p0', 1).place('p0', 12).roll(1, 1).do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    expect(watched.state.endVote).toBeNull();
    expect(watched.events).toContainEqual({ type: 'END_LAPSED' });
    expectGoingOn(watched);
  });
});

describe('after everyone agreed', () => {
  const bothAgree = (game: Game) => game.do(ask('p0')).do(agree('p1'));
  const expectFinal = (game: Game): void => {
    expect(game.state.endVote).toMatchObject({ isAgreed: true });
    expectGoingOn(game);
    for (const late of [ask('p0'), agree('p1'), refuse('p0')]) expect(game.rejects(late)).toBe('NOT_ALLOWED');
  };

  it('the game ends at once before a roll and while managing', () => {
    expectEnded(bothAgree(new Game(2)), 'p1');
    expectEnded(bothAgree(new Game(2).place('p0', 6).roll(1, 2)), 'p1');
    // Also when doubles have earned another roll.
    expectEnded(bothAgree(new Game(2).place('p0', 5).roll(2, 2)), 'p1');
  });

  it('a deed that could still be bought stays unsold', () => {
    const game = new Game(2).place('p0', 4).roll(1, 2);
    expect(game.state.pending?.type).toBe('BUY_OR_AUCTION');
    expectEnded(bothAgree(game), 'p1');
    expect(game.state.properties[7]!.ownerId).toBeNull();
  });

  it('open offers lapse', () => {
    const nothing = { cash: 0, tileIds: [], jailFreeCards: 0 };
    const game = new Game(2).place('p0', 6).roll(1, 2).give('p0', [7]);
    game.do({ type: 'TRADE_PROPOSE', playerId: 'p0', toId: 'p1', give: { ...nothing, tileIds: [7] }, receive: { ...nothing, cash: 5 } });
    expect(game.do(ask('p0')).state.trades).toHaveLength(1);
    expectEnded(game.do(agree('p1')), 'p0');
    expect(game.events).toContainEqual(expect.objectContaining({ type: 'TRADE_CANCELLED', reason: 'TURN_ENDED' }));
  });

  it('a token that is moving lands first, and pays the rent', () => {
    const game = new Game(2).give('p1', [14]).place('p0', 12).do({ type: 'ROLL', playerId: 'p0' }, 1, 1);
    expect(game.state.phase).toBe('MOVING');
    const stale = { type: 'MOVE_DONE', deadlineId: game.state.deadline!.id } as const;
    expectFinal(bothAgree(game));
    game.expire();
    expect(game.events).toContainEqual(expect.objectContaining({ type: 'MONEY', from: 'p0', to: 'p1', reason: 'RENT' }));
    expectEnded(game, 'p1');
    // Nothing left over from before the end does anything.
    const { state } = game;
    expect(game.do(stale).state).toBe(state);
    expect(state.deadline).toBeNull();
  });

  it('a card is carried out first', () => {
    const game = new Game(2).drawChance('chance-08');
    expectFinal(bothAgree(game));
    game.expire();
    expect(game.player('p0').jailFreeCards).toBe(1);
    expectEnded(game, 'p1');
  });

  it('an auction is finished first', () => {
    const game = new Game(2).place('p0', 4).roll(1, 2).do({ type: 'DECLINE', playerId: 'p0' });
    game.do({ type: 'BID', playerId: 'p0', tileId: 7, amount: 100 });
    expectFinal(bothAgree(game));
    game.do({ type: 'PASS', playerId: 'p1', tileId: 7 });
    expect(game.state.properties[7]!.ownerId).toBe('p0');
    expectEnded(game, 'p0');
  });

  it('a debt is settled first', () => {
    const game = new Game(2).give('p1', [14]).give('p0', [5]).cash('p0', 1).place('p0', 12).roll(1, 1);
    expectFinal(bothAgree(game));
    expectFinal(game.do({ type: 'MORTGAGE', playerId: 'p0', tileId: 5 }));
    expectEnded(game.do({ type: 'SETTLE_DEBT', playerId: 'p0' }), 'p1');
  });

  it('a fine paid to leave jail is followed by the move it was for, and no more', () => {
    const game = new Game(2).give('p0', [5]).cash('p0', 1).jail('p0', 2).do({ type: 'ROLL', playerId: 'p0' }, 1, 3);
    expect(game.debts[0]).toMatchObject({ reason: 'JAIL_FINE' });
    bothAgree(game).do({ type: 'MORTGAGE', playerId: 'p0', tileId: 5 }).do({ type: 'SETTLE_DEBT', playerId: 'p0' });
    expect(game.state.phase).toBe('MOVING');
    expectFinal(game);
    while (game.state.phase !== 'GAME_OVER') game.expire();
    expect(game.eventTypes()).not.toContain('DICE_ROLLED');
    expect(game.player('p0').position).toBe(13);
    expectEnded(game, 'p1');
  });

  it('a bankruptcy that leaves one player makes them the winner, as ever', () => {
    const game = new Game(2).give('p1', [14]).cash('p0', 1).place('p0', 12).roll(1, 1);
    bothAgree(game).do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    expectEnded(game, 'p1');
    expect(game.state.log.at(-1)!.text).toBe('p1 wins the game!');
  });

  it('a bankruptcy that leaves several does not start the next turn', () => {
    const game = new Game(3).give('p1', [14]).cash('p0', 1).place('p0', 12).roll(1, 1);
    game.do(ask('p0')).do(agree('p1')).do(agree('p2')).do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    expectEnded(game, 'p1');
    expect(game.state.players.map((p) => p.place)).toEqual([3, 1, 2]);
  });

  it('the outcome stands when players lose their connection, and waits if all of them do', () => {
    const game = new Game(2).place('p0', 4).roll(1, 2).do({ type: 'DECLINE', playerId: 'p0' });
    bothAgree(game).do(connect('p0', false)).do(connect('p1', false));
    game.now += 5 * durations.graceMs;
    expectGoingOn(game);
    game.do(connect('p1'));
    expect(game.state.pending?.type).toBe('AUCTION');
    expectEnded(game.expire(), 'p1');
  });

  it('settles a tie as at the end of a short game', () => {
    // Equal in everything, so the later seat; then more cash for the same wealth.
    expectEnded(bothAgree(new Game(2)), 'p1');
    const game = new Game(2).give('p1', [5]);
    const deed = wealthOf(game.state, 'p1').deeds;
    expectEnded(bothAgree(game.cash('p0', 5_000 + deed).cash('p1', 5_000)), 'p0');
  });
});

describe('ending a short game early', () => {
  it('does not wait for its last round', () => {
    const game = new Game(2, { roundLimit: 20 }).cash('p0', 16_000).do(ask('p0')).do(agree('p1'));
    expectEnded(game, 'p0');
    expect(game.state.round).toBe(1);
    expect(game.state.log.at(-1)!.text).toContain('ended by agreement');
  });

  it('drops an open vote when the rounds are over', () => {
    const game = new Game(2, { roundLimit: 20 }).arrange((s) => Object.assign(s, { round: 20, turn: 40, currentPlayerId: 'p1' }));
    quietTurn(game.do(ask('p0')));
    expect(game.state).toMatchObject({ phase: 'GAME_OVER', endVote: null });
    expect(game.state.log.at(-1)!.text).toContain('20 rounds are over.');
    checkInvariants(game.state);
  });
});

it('playing again starts with no vote, and anyone may ask', () => {
  const game = new Game(2).do(ask('p0')).do(agree('p1')).do({ type: 'REMATCH', playerId: 'p0' });
  expect(game.state).toMatchObject({ phase: 'LOBBY', endVote: null, secret: { endAsked: {} } });
  checkSavable(game.state);
  expect(game.do({ type: 'START', playerId: 'p0' }).do(ask('p0')).state.endVote).toMatchObject({ byId: 'p0', turn: 1 });
});

it('works over sockets, and never tells anyone who asked when', async () => {
  const { url } = await startApp({ durations: { ...FAST, decisionMs: 60_000 } });
  const host = await new Client(url).create();
  const guest = await new Client(url).join(host.seat.roomCode);
  expect(await host.tell('game:proposeEnd')).toMatchObject({ code: 'WRONG_PHASE' });
  await host.tell('room:start');
  await guest.until((s) => s.phase === 'ROLL_DICE');

  expect(await host.tell('game:proposeEnd')).toEqual({ ok: true });
  await guest.until((s) => s.endVote?.byId === host.seat.playerId);
  for (const payload of [undefined, null, {}, { agree: 'yes' }, { agree: 1 }]) {
    expect(await guest.raw('game:answerEnd', payload), JSON.stringify(payload)).toMatchObject({ code: 'INVALID_PAYLOAD' });
  }
  expect(await guest.send('game:answerEnd', { agree: false })).toEqual({ ok: true });
  await host.until((s) => s.endVote === null);
  expect(await host.tell('game:proposeEnd')).toMatchObject({ code: 'NOT_ALLOWED' });
  expect(await guest.tell('game:proposeEnd')).toEqual({ ok: true });
  expect(await host.send('game:answerEnd', { agree: true })).toEqual({ ok: true });
  for (const client of [host, guest]) await client.until((s) => s.phase === 'GAME_OVER' && s.winnerId === guest.seat.playerId && s.endVote?.isAgreed === true);
  expect(await new Client(url).tell('game:proposeEnd')).toMatchObject({ code: 'NOT_IN_ROOM' });
  expect([...host.pushed, ...guest.pushed].join()).not.toMatch(/endAsked|"secret"/);
});
