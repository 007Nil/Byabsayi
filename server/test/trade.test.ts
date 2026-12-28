import { type TradeSide } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { Game } from './helpers.js';

const side = (partial: Partial<TradeSide> = {}): TradeSide => ({ cash: 0, tileIds: [], jailFreeCards: 0, ...partial });
const propose = (playerId: string, toId: string, give: Partial<TradeSide>, receive: Partial<TradeSide>, counterTo?: string) =>
  ({ type: 'TRADE_PROPOSE', playerId, toId, give: side(give), receive: side(receive), counterTo }) as const;
const respond = (playerId: string, tradeId: string, accept: boolean) => ({ type: 'TRADE_RESPOND', playerId, tradeId, accept }) as const;
const cancel = (playerId: string, tradeId: string) => ({ type: 'TRADE_CANCEL', playerId, tradeId }) as const;

/** p0 is managing. p0 owns Guwahati and Jaipur, p1 owns Bhubaneswar and Northern Railway. */
const managing = (players = 3) =>
  new Game(players)
    .give('p0', [1, 7])
    .give('p1', [3, 5])
    .arrange((s) => void (s.phase = 'MANAGE_PROPERTIES'));

/** Puts a jail-free card in a player's hand. */
const holdCard = (game: Game, playerId: string, cardId: string) =>
  game.arrange((s) => {
    const deck = cardId.startsWith('chance') ? s.secret.decks.CHANCE : s.secret.decks.COMMUNITY_CHEST;
    deck.splice(deck.indexOf(cardId), 1);
    (s.secret.heldJailCards[playerId] ??= []).push(cardId);
    s.players.find((p) => p.id === playerId)!.jailFreeCards += 1;
  });

const lastId = (game: Game): string => game.state.trades.at(-1)!.id;
const cancelled = (game: Game) => game.events.flatMap((e) => (e.type === 'TRADE_CANCELLED' ? [[e.trade.id, e.reason]] : []));

describe('proposing a trade', () => {
  it('opens an offer without touching the deadline, and announces it', () => {
    const game = managing();
    game.now += 5_000;
    const { deadline } = game.state;
    game.do(propose('p0', 'p1', { tileIds: [1], cash: 200 }, { tileIds: [5] }));
    expect(game.state.trades).toEqual([
      { id: lastId(game), fromId: 'p0', toId: 'p1', give: side({ tileIds: [1], cash: 200 }), receive: side({ tileIds: [5] }) },
    ]);
    expect(game.eventTypes()).toEqual(['TRADE_PROPOSED']);
    expect(game.state.log.at(-1)?.text).toBe('p0 offered p1 Guwahati and ₹200 for Northern Railway.');
    expect(game.state.deadline).toEqual(deadline);
    expect(game.do(respond('p1', lastId(game), true)).state.deadline).toEqual(deadline);
  });

  it('is open to anyone with the current player, but not between two others', () => {
    const game = managing();
    game.do(propose('p1', 'p0', { tileIds: [5] }, { cash: 2_500 }));
    expect(game.rejects(propose('p1', 'p2', { tileIds: [5] }, { cash: 100 }))).toBe('NOT_YOUR_TURN');
  });

  const wrong: [string, ReturnType<typeof propose>, string][] = [
    ['yourself', propose('p0', 'p0', { cash: 1 }, { cash: 1 }), 'INVALID_TRADE'],
    ['a stranger', propose('p0', 'nobody', { cash: 1 }, { cash: 1 }), 'INVALID_TRADE'],
    ['nothing given', propose('p0', 'p1', {}, { tileIds: [5] }), 'INVALID_TRADE'],
    ['nothing asked', propose('p0', 'p1', { tileIds: [1] }, {}), 'INVALID_TRADE'],
    ['negative cash', propose('p0', 'p1', { cash: -500 }, { tileIds: [5] }), 'INVALID_TRADE'],
    ['fractional cash', propose('p0', 'p1', { cash: 10.5 }, { tileIds: [5] }), 'INVALID_TRADE'],
    ['not a number', propose('p0', 'p1', { cash: NaN }, { tileIds: [5] }), 'INVALID_TRADE'],
    ['negative cards', propose('p0', 'p1', { tileIds: [1], jailFreeCards: -1 }, { tileIds: [5] }), 'INVALID_TRADE'],
    ['cards not held', propose('p0', 'p1', { jailFreeCards: 1 }, { tileIds: [5] }), 'INVALID_TRADE'],
    ['cards the other does not hold', propose('p0', 'p1', { cash: 5 }, { jailFreeCards: 1 }), 'INVALID_TRADE'],
    ['duplicate deeds', propose('p0', 'p1', { tileIds: [1, 1] }, { tileIds: [5] }), 'INVALID_TRADE'],
    ['more cash than you have', propose('p0', 'p1', { cash: 15_001 }, { tileIds: [5] }), 'INSUFFICIENT_FUNDS'],
    ['more cash than they have', propose('p0', 'p1', { tileIds: [1] }, { cash: 15_001 }), 'INSUFFICIENT_FUNDS'],
    ['a deed you do not own', propose('p0', 'p1', { tileIds: [5] }, { cash: 1 }), 'NOT_OWNER'],
    ['a deed they do not own', propose('p0', 'p1', { cash: 1 }, { tileIds: [1] }), 'NOT_OWNER'],
    ['an unowned deed', propose('p0', 'p1', { cash: 1 }, { tileIds: [35] }), 'NOT_OWNER'],
    ['a tile that is not a deed', propose('p0', 'p1', { cash: 1 }, { tileIds: [0] }), 'INVALID_TILE'],
  ];
  it.each(wrong)('refuses %s', (_what, action, code) => {
    expect(managing().rejects(action)).toBe(code);
  });

  it('refuses every phase but MANAGE_PROPERTIES', () => {
    const offer = propose('p0', 'p1', { cash: 1 }, { tileIds: [5] });
    for (const phase of ['ROLL_DICE', 'MOVING', 'ACTION_REQUIRED'] as const) {
      expect(managing().arrange((s) => void (s.phase = phase)).rejects(offer)).toBe('WRONG_PHASE');
    }
  });

  it('refuses players who are away or out', () => {
    const offer = propose('p0', 'p1', { cash: 1 }, { tileIds: [5] });
    expect(managing().do({ type: 'SET_CONNECTED', playerId: 'p1', connected: false }).rejects(offer)).toBe('INVALID_TRADE');
    expect(managing().do({ type: 'FORFEIT', playerId: 'p1' }).rejects(offer)).toBe('INVALID_TRADE');
    expect(managing().do({ type: 'FORFEIT', playerId: 'p1' }).rejects(propose('p1', 'p0', { cash: 0 }, { cash: 1 }))).toBe('INVALID_TRADE');
  });

  it('refuses a city while any city in its set has buildings, even one that is bare', () => {
    const game = managing().give('p0', [7, 8, 10], { buildingLevel: 1 }).arrange((s) => void (s.properties[7]!.buildingLevel = 0));
    expect(game.rejects(propose('p0', 'p1', { tileIds: [7] }, { cash: 9_000 }))).toBe('NOT_ALLOWED');
    expect(game.rejects(propose('p1', 'p0', { cash: 9_000 }, { tileIds: [10] }))).toBe('NOT_ALLOWED');
  });

  it('keeps one offer from a player to another: a new one replaces it', () => {
    const game = managing().do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] }));
    const first = lastId(game);
    game.do(propose('p0', 'p1', { cash: 300 }, { tileIds: [5] }));
    expect(cancelled(game)).toEqual([[first, 'REPLACED']]);
    expect(game.state.trades).toHaveLength(1);
    expect(game.rejects(respond('p1', first, true))).toBe('TRADE_CLOSED');
  });

  it('never holds more than two offers per opponent of the current player', () => {
    const game = managing(6);
    const others = ['p1', 'p2', 'p3', 'p4', 'p5'];
    for (let round = 0; round < 3; round++) {
      for (const id of others) {
        game.do(propose('p0', id, { cash: 100 }, { cash: 50 })).do(propose(id, 'p0', { cash: 100 }, { cash: 50 }));
      }
    }
    expect(game.state.trades).toHaveLength(10);
    expect(game.state.pastTrades.length).toBeLessThanOrEqual(40);
  });
});

describe('answering a trade', () => {
  it('swaps everything at once on acceptance, mortgages included, with no fee', () => {
    const game = managing().give('p0', [7], { mortgaged: true });
    game.do(propose('p0', 'p1', { tileIds: [1, 7], cash: 1_000 }, { tileIds: [5], cash: 200 }));
    const trade = game.state.trades[0]!;
    game.do(respond('p1', trade.id, true));
    expect(game.state.properties[1]).toEqual({ ownerId: 'p1', buildingLevel: 0, mortgaged: false });
    expect(game.state.properties[7]).toEqual({ ownerId: 'p1', buildingLevel: 0, mortgaged: true });
    expect(game.state.properties[5]?.ownerId).toBe('p0');
    expect([game.player('p0').cash, game.player('p1').cash]).toEqual([14_200, 15_800]);
    expect(game.events).toEqual([
      { type: 'MONEY', from: 'p0', to: 'p1', amount: 1_000, reason: 'TRADE' },
      { type: 'MONEY', from: 'p1', to: 'p0', amount: 200, reason: 'TRADE' },
      { type: 'TRADE_ACCEPTED', trade },
    ]);
    expect(game.state.trades).toEqual([]);
    expect(game.state.pastTrades).toEqual([{ turn: 1, fromId: 'p0', toId: 'p1', tileIds: [1, 7, 5], accepted: true }]);
    expect(game.state.log.at(-1)?.text).toContain('p1 accepted');
    expect(game.rejects(respond('p1', trade.id, true))).toBe('TRADE_CLOSED');
  });

  it('moves the actual jail-free cards, so each returns to its own deck', () => {
    const game = holdCard(holdCard(managing(), 'p0', 'chance-08'), 'p1', 'chest-07');
    game.do(propose('p0', 'p1', { jailFreeCards: 1 }, { jailFreeCards: 1 })).do(respond('p1', lastId(game), true));
    expect(game.state.secret.heldJailCards).toMatchObject({ p0: ['chest-07'], p1: ['chance-08'] });
    game.jail('p0').arrange((s) => void (s.phase = 'ROLL_DICE')).do({ type: 'JAIL_USE_CARD', playerId: 'p0' });
    expect(game.state.secret.decks.COMMUNITY_CHEST.at(-1)).toBe('chest-07');
    expect(game.state.secret.decks.CHANCE).not.toContain('chance-08');
  });

  it('gives only the number of cards agreed', () => {
    const game = holdCard(holdCard(managing(), 'p0', 'chance-08'), 'p0', 'chest-07');
    game.do(propose('p0', 'p1', { jailFreeCards: 1 }, { cash: 50 })).do(respond('p1', lastId(game), true));
    expect([game.player('p0').jailFreeCards, game.player('p1').jailFreeCards]).toEqual([1, 1]);
    expect(game.state.secret.heldJailCards).toMatchObject({ p0: ['chest-07'], p1: ['chance-08'] });
  });

  it('declines without changing anything', () => {
    const game = managing().do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] })).do(respond('p1', 'trade-1', false));
    expect(game.eventTypes()).toEqual(['TRADE_DECLINED']);
    expect(game.state.properties[5]?.ownerId).toBe('p1');
    expect(game.state.log.at(-1)?.text).toBe('p1 declined p0’s offer.');
  });

  it('belongs to the recipient, and cancelling to the proposer', () => {
    const game = managing().do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] }));
    for (const id of ['p0', 'p2']) expect(game.rejects(respond(id, 'trade-1', true))).toBe('NOT_ALLOWED');
    for (const id of ['p1', 'p2']) expect(game.rejects(cancel(id, 'trade-1'))).toBe('NOT_ALLOWED');
    game.do(cancel('p0', 'trade-1'));
    expect(cancelled(game)).toEqual([['trade-1', 'WITHDRAWN']]);
    expect(game.state.log.at(-1)?.text).toBe('p0 withdrew the offer to p1.');
    expect(game.rejects(cancel('p0', 'trade-1'))).toBe('TRADE_CLOSED');
  });
});

describe('countering', () => {
  it('replaces the original in one step', () => {
    const game = managing().do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] }));
    game.do(propose('p1', 'p0', { tileIds: [5] }, { cash: 2_500 }, 'trade-1'));
    expect(cancelled(game)).toEqual([['trade-1', 'COUNTERED']]);
    expect(game.state.trades.map((t) => [t.fromId, t.receive.cash])).toEqual([['p1', 2_500]]);
    expect(game.do(respond('p0', lastId(game), true)).player('p0').cash).toBe(12_500);
  });

  it('leaves the original alone if the counter-offer is refused', () => {
    const game = managing().do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] }));
    expect(game.rejects(propose('p1', 'p0', { tileIds: [5] }, { cash: 99_999 }, 'trade-1'))).toBe('INSUFFICIENT_FUNDS');
    expect(game.state.trades.map((t) => t.id)).toEqual(['trade-1']);
  });

  it('only answers an open offer made to the same player by the same player', () => {
    const game = managing().do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] }));
    expect(game.rejects(propose('p2', 'p0', { cash: 50 }, { tileIds: [1] }, 'trade-1'))).toBe('NOT_ALLOWED');
    expect(game.rejects(propose('p0', 'p1', { cash: 50 }, { tileIds: [5] }, 'trade-1'))).toBe('NOT_ALLOWED');
    game.do(cancel('p0', 'trade-1'));
    expect(game.rejects(propose('p1', 'p0', { tileIds: [5] }, { cash: 500 }, 'trade-1'))).toBe('TRADE_CLOSED');
  });
});

describe('offers lapse', () => {
  it('when a deed in them changes hands, even if it could come back', () => {
    const game = managing()
      .do(propose('p0', 'p1', { tileIds: [1] }, { tileIds: [5] }))
      .do(propose('p0', 'p2', { tileIds: [1] }, { cash: 700 }))
      .do(respond('p2', 'trade-2', true));
    expect(cancelled(game)).toEqual([['trade-1', 'CHANGED']]);
    expect(game.rejects(respond('p1', 'trade-1', true))).toBe('TRADE_CLOSED');
    expect(game.state.log.at(-1)?.text).toBe('The offer from p0 to p1 lapsed.');
  });

  it('when the promised cash is spent', () => {
    const game = managing().give('p0', [1, 3, 4]).cash('p0', 1_000).do(propose('p0', 'p1', { cash: 800 }, { tileIds: [5] }));
    game.do({ type: 'BUILD', playerId: 'p0', tileId: 1 });
    expect(cancelled(game)).toEqual([['trade-1', 'CHANGED']]);
  });

  it('when a deed is mortgaged, redeemed or built around after the offer was made', () => {
    const offered = () => managing().give('p0', [1, 3, 4]).do(propose('p1', 'p0', { cash: 900 }, { tileIds: [1] }));
    expect(cancelled(offered().do({ type: 'MORTGAGE', playerId: 'p0', tileId: 1 }))).toEqual([['trade-1', 'CHANGED']]);
    expect(cancelled(offered().do({ type: 'BUILD', playerId: 'p0', tileId: 3 }))).toEqual([['trade-1', 'CHANGED']]);
    expect(cancelled(offered().do({ type: 'MORTGAGE', playerId: 'p0', tileId: 3 }))).toEqual([]);
  });

  it('when a jail-free card is promised twice and one offer goes through', () => {
    const game = holdCard(managing(), 'p0', 'chance-08')
      .do(propose('p0', 'p1', { jailFreeCards: 1 }, { cash: 100 }))
      .do(propose('p0', 'p2', { jailFreeCards: 1 }, { cash: 100 }))
      .do(respond('p1', 'trade-1', true));
    expect(cancelled(game)).toEqual([['trade-2', 'CHANGED']]);
  });

  it('when the turn ends or times out, doubles included', () => {
    const offered = () => managing().do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] }));
    expect(cancelled(offered().endTurn())).toEqual([['trade-1', 'TURN_ENDED']]);
    expect(cancelled(offered().expire())).toEqual([['trade-1', 'TURN_ENDED']]);
    const doubles = offered().arrange((s) => void (s.doublesCount = 1)).endTurn();
    expect(doubles.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p0', trades: [] });
  });

  it('when either party leaves, while other offers stay', () => {
    const offered = () =>
      managing(4).do(propose('p0', 'p1', { cash: 100 }, { tileIds: [5] })).do(propose('p2', 'p0', { cash: 900 }, { tileIds: [1] }));
    const recipientLeft = offered().do({ type: 'FORFEIT', playerId: 'p1' });
    expect(cancelled(recipientLeft)).toEqual([['trade-1', 'PLAYER_LEFT']]);
    expect(recipientLeft.state.trades.map((t) => t.id)).toEqual(['trade-2']);
    expect(offered().do({ type: 'FORFEIT', playerId: 'p0' }).state.trades).toEqual([]);
    expect(offered().do({ type: 'FORFEIT', playerId: 'p3' }).state.trades).toHaveLength(2);
  });

  it('when a party goes bankrupt', () => {
    // Offers cannot be open during a debt, so the phase change has already cleared them.
    const game = new Game(3).give('p1', [35], { buildingLevel: 0 }).give('p0', [1]).cash('p0', 100).place('p0', 28).roll(3, 4);
    expect(game.rejects(propose('p1', 'p0', { cash: 5_000 }, { tileIds: [1] }))).toBe('WRONG_PHASE');
    game.do({ type: 'DECLARE_BANKRUPTCY', playerId: 'p0' });
    expect(game.state.trades).toEqual([]);
  });
});
