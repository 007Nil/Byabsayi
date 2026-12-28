import { BUILDING_POOL, type BuildingTier, type GameState, type Player, type TradeOffer, type TradeSide } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { decide } from '../src/bots/decide.js';
import { botTask } from '../src/bots/task.js';
import { acceptsOffer } from '../src/bots/trading.js';
import { applyAction } from '../src/engine/reducer.js';
import type { Action, EngineState, PlayerIntent, Rng } from '../src/engine/types.js';
import { toPublicState } from '../src/rooms/serialize.js';
import { deepFreeze, durations, Game } from './helpers.js';
import { buildingsInUse, checkInvariants, checkMoney, checkStock, seededRandom } from './invariants.js';

function seededRng(seed: number): Rng {
  const random = seededRandom(seed);
  return { die: () => 1 + Math.floor(random() * 6), int: (max) => Math.floor(random() * max) };
}

const BOT = 'bot0';
const HUMAN = 'p0';
const intent = (game: Game, botId = BOT, seed = 1): PlayerIntent | null => decide(deepFreeze(toPublicState(game.state)), botId, seededRng(seed));

/** One human (p0), then bots, already playing. */
function table(bots: number): Game {
  const game = new Game(1, { started: false });
  for (let i = 0; i < bots; i++) game.do({ type: 'ADD_BOT', playerId: HUMAN, botId: `bot${i}` });
  return game.do({ type: 'START', playerId: HUMAN });
}

const managing = (bots = 2, currentId = BOT) =>
  table(bots).arrange((s) => {
    s.phase = 'MANAGE_PROPERTIES';
    s.currentPlayerId = currentId;
  });

/** Raise with BOT_GAMES=100 for a better picture; BOT_STATS=1 prints it. */
const GAMES_PER_SIZE = Number(process.env.BOT_GAMES ?? 12);
const TURN_CAP = 1_000;
/** Far more than any real turn needs: a bot stuck in a cycle of legal moves would pass it. */
const MOVES_PER_TURN = 150;

interface Outcome {
  finished: boolean;
  turns: number;
  counts: Map<string, number>;
  /** Turns that began with none of a kind left in the bank. */
  shortTurns: Record<BuildingTier, number>;
}

/** Bot logic plays every seat. The first is nominally a human, because the clock only runs for people. */
function playBots(seed: number, seats: number): Outcome {
  const rng = seededRng(seed);
  const botRng = seededRng(seed * 7_919);
  let { state, now } = table(seats - 1);
  const counts = new Map<string, number>();
  const shortTurns = { house: 0, factory: 0, hotel: 0 };
  let movesThisTurn = 0;

  const apply = (action: Action): void => {
    const result = applyAction(deepFreeze(state), action, { rng, now, durations });
    if (result.error) throw new Error(`${action.type} refused on turn ${state.turn}: ${result.error.code} ${result.error.message}`);
    checkMoney(state, result.state, result.events);
    checkInvariants(result.state);
    checkStock(state, action, result.state, result.events);
    if (result.state.turn !== state.turn) {
      const inUse = buildingsInUse(result.state);
      for (const tier of ['house', 'factory', 'hotel'] as const) if (inUse[tier] >= BUILDING_POOL[tier]) shortTurns[tier] += 1;
    }
    movesThisTurn = result.state.turn === state.turn ? movesThisTurn + 1 : 0;
    if (movesThisTurn > MOVES_PER_TURN) throw new Error(`Turn ${state.turn} never ends`);
    state = result.state;
    for (const { type } of result.events) counts.set(type, (counts.get(type) ?? 0) + 1);
  };

  while (state.phase !== 'GAME_OVER' && state.turn < TURN_CAP) {
    const { deadline } = state;
    if (deadline?.kind === 'MOVE' || deadline?.kind === 'CARD') {
      now = deadline.at;
      apply({ type: deadline.kind === 'MOVE' ? 'MOVE_DONE' : 'CARD_DONE', deadlineId: deadline.id });
      continue;
    }
    now += 1;
    const shown = toPublicState(state);
    const view = deepFreeze({ ...shown, players: shown.players.map((p) => ({ ...p, isBot: true })) });
    const task = botTask(view);
    if (!task) throw new Error(`Stalled in ${state.phase} on turn ${state.turn}`);
    const move = decide(view, task.botIds[botRng.int(task.botIds.length)]!, botRng);
    if (!move) throw new Error(`No move in ${state.phase} on turn ${state.turn}`);
    apply(move);
  }
  return { finished: state.phase === 'GAME_OVER', turns: state.turn, counts, shortTurns };
}

describe('games between bots', () => {
  it.each([2, 3, 4, 5, 6])(
    '%i bots play to bankruptcy without a refused move, a stall or a broken invariant',
    { timeout: 60_000 + GAMES_PER_SIZE * 5_000 },
    (seats) => {
      const outcomes: Outcome[] = [];
      for (let game = 1; game <= GAMES_PER_SIZE; game++) {
        const seed = game * 10 + seats;
        try {
          outcomes.push(playBots(seed, seats));
        } catch (error) {
          throw new Error(`Seed ${seed} failed`, { cause: error });
        }
      }
      report(seats, outcomes);
    },
  );
});

function report(bots: number, outcomes: Outcome[]): void {
  const finished = outcomes.filter((o) => o.finished);
  const turns = finished.map((o) => o.turns).sort((a, b) => a - b);
  const average = (type: string): string => (outcomes.reduce((sum, o) => sum + (o.counts.get(type) ?? 0), 0) / outcomes.length).toFixed(1);
  const allTurns = outcomes.reduce((sum, o) => sum + o.turns, 0);
  const short = (tier: BuildingTier): string => {
    const turnsShort = outcomes.reduce((sum, o) => sum + o.shortTurns[tier], 0);
    return `${tier} ${turnsShort} of ${allTurns} (${((100 * turnsShort) / allTurns).toFixed(1)}%) in ${outcomes.filter((o) => o.shortTurns[tier] > 0).length} games`;
  };
  if (process.env.BOT_STATS) {
    console.log(
      `${bots} bots: ${finished.length}/${outcomes.length} finished, turns median ${turns[turns.length >> 1]}, longest ${turns.at(-1)}; ` +
        `per game ${average('AUCTION_STARTED')} auctions, ${average('AUCTION_BID')} bids, ${average('TRADE_PROPOSED')} offers, ${average('TRADE_ACCEPTED')} trades; ` +
        `turns with none left: ${(['house', 'factory', 'hotel'] as const).map(short).join(', ')}`,
    );
  }
  expect(finished.length).toBeGreaterThanOrEqual(Math.ceil(outcomes.length * 0.9));
}

describe('what a bot knows', () => {
  it('is the public state only: hidden decks change nothing, and it never asks for them', () => {
    let { state, now } = table(3);
    const rng = seededRng(5);
    let compared = 0;
    const kinds = new Set<string>();
    for (let step = 0; step < 1_500 && state.phase !== 'GAME_OVER'; step++) {
      const { deadline } = state;
      if (deadline?.kind === 'MOVE' || deadline?.kind === 'CARD') {
        now = deadline.at;
        const done = applyAction(state, { type: deadline.kind === 'MOVE' ? 'MOVE_DONE' : 'CARD_DONE', deadlineId: deadline.id }, { rng, now, durations });
        if (done.error) throw new Error(done.error.message);
        state = done.state;
        continue;
      }
      now += 1;
      const other: EngineState = structuredClone(state);
      other.secret.decks.CHANCE.reverse();
      other.secret.decks.COMMUNITY_CHEST.reverse();
      other.secret.heldJailCards = {};
      const forbidden = (view: GameState): GameState =>
        new Proxy(view, {
          get: (target, key) => {
            if (!(key in target)) throw new Error(`A bot asked for ${String(key)}`);
            return Reflect.get(target, key);
          },
        });
      const everyone = (s: EngineState): GameState => {
        const view = toPublicState(s);
        return forbidden({ ...view, players: view.players.map((p) => ({ ...p, isBot: true })) });
      };
      const task = botTask(everyone(state))!;
      const botId = task.botIds[0]!;
      const move = decide(everyone(state), botId, seededRng(step))!;
      expect(decide(everyone(other), botId, seededRng(step))).toEqual(move);
      kinds.add(move.type);
      compared += 1;
      const result = applyAction(state, move, { rng, now, durations });
      if (result.error) throw new Error(result.error.message);
      state = result.state;
    }
    expect(compared).toBeGreaterThan(200);
    for (const kind of ['ROLL', 'BUY', 'END_TURN', 'BUILD']) expect(kinds).toContain(kind);
  });

  it('gives no answer when nothing is expected of it', () => {
    expect(intent(table(2))).toBeNull();
    expect(intent(managing(2, HUMAN))).toBeNull();
    expect(intent(managing(), 'nobody')).toBeNull();
    expect(botTask(toPublicState(table(2).state))).toBeNull();
  });
});

describe('a bot offered a trade', () => {
  const side = (partial: Partial<TradeSide>): TradeSide => ({ cash: 0, tileIds: [], jailFreeCards: 0, ...partial });
  const accepts = (game: Game, give: Partial<TradeSide>, receive: Partial<TradeSide>): boolean => {
    const offer: TradeOffer = { id: 'x', fromId: HUMAN, toId: BOT, give: side(give), receive: side(receive) };
    const state = toPublicState(game.state);
    return acceptsOffer(state, state.players.find((p) => p.id === BOT) as Player, offer);
  };

  it('refuses to be robbed', () => {
    const game = managing().give(BOT, [16, 5]).give(HUMAN, [1]);
    expect(accepts(game, { cash: 1 }, { tileIds: [16] })).toBe(false);
    expect(accepts(game, { cash: 1_700 }, { tileIds: [16] })).toBe(false);
    expect(accepts(game, { tileIds: [1] }, { tileIds: [16] })).toBe(false);
    expect(accepts(game, { cash: 100 }, { cash: 5_000 })).toBe(false);
    expect(accepts(game, { cash: 2_100 }, { tileIds: [16] })).toBe(true);
  });

  it('will not hand over the city that completes a set for anything like its price', () => {
    const game = managing().give(HUMAN, [28, 32]).give(BOT, [35]);
    expect(accepts(game, { cash: 4_500 }, { tileIds: [35] })).toBe(false);
    expect(accepts(game, { cash: 7_000 }, { tileIds: [35] })).toBe(false);
    expect(accepts(game, { cash: 12_000 }, { tileIds: [35] })).toBe(true);
  });

  it('will not break up its own set cheaply', () => {
    const game = managing().give(BOT, [1, 3, 4]);
    expect(accepts(game, { cash: 2_000 }, { tileIds: [4] })).toBe(false);
  });

  it('counts a mortgage against a deed, and keeps some cash in hand', () => {
    const game = managing().give(HUMAN, [16]);
    expect(accepts(game, { tileIds: [16] }, { cash: 1_500 })).toBe(true);
    expect(accepts(game.give(HUMAN, [16], { mortgaged: true }), { tileIds: [16] }, { cash: 1_500 })).toBe(false);
    expect(accepts(managing().give(HUMAN, [16]).cash(BOT, 1_550), { tileIds: [16] }, { cash: 1_500 })).toBe(false);
  });

  it('takes a swap that completes sets for both', () => {
    const game = managing().give(HUMAN, [1, 3, 10]).give(BOT, [7, 8, 4]);
    expect(accepts(game, { tileIds: [10] }, { tileIds: [4] })).toBe(true);
  });

  it('answers on someone else\'s turn', () => {
    const game = managing(2, HUMAN).give(BOT, [16]);
    game.do({ type: 'TRADE_PROPOSE', playerId: HUMAN, toId: BOT, give: side({ cash: 1 }), receive: side({ tileIds: [16] }) });
    expect(botTask(toPublicState(game.state))).toMatchObject({ botIds: [BOT], awaitingAnswer: false });
    expect(intent(game)).toEqual({ type: 'TRADE_RESPOND', playerId: BOT, tradeId: 'trade-1', accept: false });
  });
});

describe('a bot proposing a trade', () => {
  const eager: Rng = { die: () => 1, int: () => 0 };
  /** The bot is one city short of the pink set, which the human holds. */
  const oneShort = () => managing().give(BOT, [12, 13]).give(HUMAN, [16]);
  const next = (game: Game) => decide(toPublicState(game.state), BOT, eager);

  it('asks for the city that completes its set, on terms it would accept in the other seat', () => {
    const offer = next(oneShort());
    expect(offer).toMatchObject({ type: 'TRADE_PROPOSE', toId: HUMAN, receive: { tileIds: [16] } });
    if (offer?.type !== 'TRADE_PROPOSE') return;
    expect(offer.give.cash).toBeGreaterThan(1_800);
  });

  it('waits for the answer, then gives up rather than asking again', () => {
    const game = oneShort();
    game.do(next(game)!);
    expect(botTask(toPublicState(game.state))).toMatchObject({ botIds: [BOT], awaitingAnswer: true });
    game.do(next(game)!);
    expect(game.eventTypes()).toEqual(['TRADE_CANCELLED']);
    expect(next(game)).toEqual({ type: 'END_TURN', playerId: BOT });
  });

  it('leaves a refused deed alone for several rounds', () => {
    const game = oneShort();
    game.do(next(game)!).do({ type: 'TRADE_RESPOND', playerId: HUMAN, tradeId: 'trade-1', accept: false });
    const active = game.state.players.length;
    const turn = game.state.turn;
    const typeAfter = (rounds: number) => next(game.arrange((s) => void (s.turn = turn + rounds * active)))?.type;
    expect([0, 1, 4].map(typeAfter)).toEqual(['END_TURN', 'END_TURN', 'END_TURN']);
    expect(typeAfter(5)).toBe('TRADE_PROPOSE');
  });

  it('does not trade back a deed that has just changed hands', () => {
    const game = oneShort().arrange((s) => {
      s.pastTrades.push({ turn: s.turn, fromId: HUMAN, toId: 'bot1', tileIds: [16], accepted: true });
    });
    expect(next(game)?.type).toBe('END_TURN');
  });

  it('does not bother players who are away', () => {
    expect(next(oneShort().arrange((s) => void (s.players[0]!.connected = false)))?.type).toBe('END_TURN');
  });
});

describe('a bot looking after its money', () => {
  const debt = (game: Game, amount: number) =>
    game.arrange((s) => {
      s.phase = 'ACTION_REQUIRED';
      s.pending = { type: 'DEBT_RESOLUTION', debts: [{ debtorId: BOT, creditorId: HUMAN, amount, reason: 'RENT' }], resume: { kind: 'MANAGE' } };
    });
  const settle = (game: Game): string[] => {
    const moves: string[] = [];
    for (let i = 0; i < 40 && game.state.pending?.type === 'DEBT_RESOLUTION'; i++) {
      const move = intent(game)!;
      moves.push(move.type);
      game.do(move);
    }
    return moves;
  };

  it('pays what it can, mortgaging spare deeds before touching its buildings', () => {
    const game = debt(managing().give(BOT, [1, 3, 4], { buildingLevel: 3 }).give(BOT, [5, 35]).cash(BOT, 100), 2_500);
    expect(settle(game)).toEqual(['MORTGAGE', 'MORTGAGE', 'SETTLE_DEBT']);
    expect(game.state.properties[4]?.buildingLevel).toBe(3);
  });

  it('sells buildings when it must, and is only bankrupt when nothing would be enough', () => {
    const owned = () => managing().give(BOT, [1, 3, 4], { buildingLevel: 3 }).cash(BOT, 0);
    // Nine houses at 250 plus mortgages of 1,200 raise exactly 3,450.
    const saved = debt(owned(), 3_450);
    expect(settle(saved).at(-1)).toBe('SETTLE_DEBT');
    expect(saved.player(BOT).bankrupt).toBe(false);
    expect(settle(debt(owned(), 3_451))).toEqual(['DECLARE_BANKRUPTCY']);
  });

  it('buys while it can keep a reserve, and otherwise sends the deed to auction', () => {
    const offered = (cash: number) =>
      managing().cash(BOT, cash).arrange((s) => {
        s.phase = 'ACTION_REQUIRED';
        s.pending = { type: 'BUY_OR_AUCTION', tileId: 35 };
      });
    expect(intent(offered(15_000))?.type).toBe('BUY');
    expect(intent(offered(4_100))?.type).toBe('DECLINE');
    expect(intent(offered(4_200).give(BOT, [28, 32]))?.type).toBe('BUY');
  });

  it('never bids beyond its cash or far above what the deed is worth', () => {
    const at = (cash: number, highBid: number) =>
      managing().cash(BOT, cash).arrange((s) => {
        s.phase = 'ACTION_REQUIRED';
        const auction = { tileId: 16, highBid, highBidderId: highBid ? HUMAN : null, bidderIds: [HUMAN, BOT], passedIds: [], bids: {}, endsAt: 9e15 };
        s.pending = { type: 'AUCTION', auction };
      });
    for (let seed = 1; seed <= 50; seed++) {
      const poor = intent(at(700, 0), BOT, seed);
      if (poor?.type === 'BID') expect(poor.amount).toBeLessThanOrEqual(700);
      expect(intent(at(15_000, 2_000), BOT, seed)?.type).toBe('PASS');
      expect(intent(at(15_000, 0), BOT, seed)?.type).toBe('BID');
    }
  });

  it('leaves jail early in the game, but sits tight once the board is dangerous', () => {
    const jailed = () => managing().jail(BOT).arrange((s) => void (s.phase = 'ROLL_DICE'));
    expect(intent(jailed())?.type).toBe('JAIL_PAY');
    const dangerous = jailed().give(HUMAN, [1, 3, 4, 5, 7, 8, 10, 11, 14, 22, 23, 24, 25, 26, 28, 29, 31, 32, 35]).give(HUMAN, [12, 13, 16, 17, 19, 21], { buildingLevel: 4 });
    expect(intent(dangerous)?.type).toBe('ROLL');
  });

  it('does something else when the bank cannot supply its only building site', () => {
    const short = (stockLeft: boolean) =>
      managing()
        .give(HUMAN, [7, 8, 10, 12, 13, 16, 17, 19, 21, ...(stockLeft ? [] : [23])], { buildingLevel: 4 })
        .give(HUMAN, stockLeft ? [23, 25, 26] : [25, 26], { buildingLevel: 3 })
        .give(BOT, [1, 3, 4], { buildingLevel: 3 })
        .cash(BOT, 30_000);
    expect(intent(short(true))?.type).toBe('BUILD');
    const game = short(false);
    const move = intent(game)!;
    expect(move.type).toBe('END_TURN');
    expect(game.do(move).state.currentPlayerId).not.toBe(BOT);
  });

  it('builds evenly', () => {
    const game = managing().give(BOT, [1, 3, 4]).cash(BOT, 6_000);
    for (let i = 0; i < 6; i++) game.do(intent(game)!);
    expect([1, 3, 4].map((id) => game.state.properties[id]?.buildingLevel)).toEqual([2, 2, 2]);
  });
});
