import { BUILDING_POOL, OWNABLE_TILES, SHORT_GAME_ROUNDS, type TradeSide } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { applyAction } from '../src/engine/reducer.js';
import type { Action, EngineState, PlayerIntent, Rng } from '../src/engine/types.js';
import { deepFreeze, durations, Game } from './helpers.js';
import { buildingsInUse, checkInvariants, checkMoney, checkStock, seededRandom } from './invariants.js';

type SimpleIntent = Exclude<PlayerIntent['type'], 'START' | 'BID' | 'PASS' | 'ADD_BOT' | 'REMOVE_BOT' | 'REMOVE_PLAYER' | 'SET_ROUND_LIMIT' | 'PROPOSE_END' | 'ANSWER_END' | `TRADE_${string}`>;

const ALL_INTENTS: readonly SimpleIntent[] = [
  'ROLL', 'END_TURN', 'JAIL_PAY', 'JAIL_USE_CARD', 'BUY', 'DECLINE', 'BUILD', 'SELL_BUILDING', 'MORTGAGE', 'UNMORTGAGE',
  'SETTLE_DEBT', 'DECLARE_BANKRUPTCY',
];

function plausibleIntents(state: EngineState): readonly SimpleIntent[] {
  if (state.phase === 'ROLL_DICE') return ['ROLL', 'ROLL', 'JAIL_PAY', 'JAIL_USE_CARD'];
  if (state.phase === 'MANAGE_PROPERTIES') {
    return ['END_TURN', 'BUILD', 'BUILD', 'BUILD', 'BUILD', 'BUILD', 'SELL_BUILDING', 'MORTGAGE', 'UNMORTGAGE'];
  }
  if (state.pending?.type === 'BUY_OR_AUCTION') return ['BUY', 'BUY', 'BUY', 'DECLINE'];
  if (state.pending?.type === 'DEBT_RESOLUTION') {
    return [...Array<SimpleIntent>(6).fill('MORTGAGE'), ...Array<SimpleIntent>(6).fill('SELL_BUILDING'), 'SETTLE_DEBT', 'SETTLE_DEBT', 'DECLARE_BANKRUPTCY'];
  }
  return ALL_INTENTS;
}

function randomIntent(state: EngineState, random: () => number): PlayerIntent {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const tileId = pick(OWNABLE_TILES).id;
  // Mostly the expected actor, sometimes anyone, so illegal requests are exercised too.
  const debtor = state.pending?.type === 'DEBT_RESOLUTION' ? state.pending.debts[0]!.debtorId : null;
  const playerId = random() < 0.85 ? (debtor ?? state.currentPlayerId!) : pick(state.players).id;
  if (state.pending?.type === 'AUCTION') {
    const { auction } = state.pending;
    const bidder = pick(state.players).id;
    return random() < 0.5
      ? { type: 'PASS', playerId: bidder, tileId: auction.tileId }
      : { type: 'BID', playerId: bidder, tileId: auction.tileId, amount: auction.highBid + 100 + Math.floor(random() * 400) };
  }
  if (state.phase === 'MANAGE_PROPERTIES' && random() < 0.35) return randomTrade(state, random, pick);
  const type = pick(random() < 0.9 ? plausibleIntents(state) : ALL_INTENTS);
  switch (type) {
    case 'BUILD':
    case 'SELL_BUILDING':
    case 'MORTGAGE':
    case 'UNMORTGAGE':
      return { type, playerId, tileId };
    default:
      return { type, playerId };
  }
}

/** Offers between any two players, mostly of things they own, plus answers and withdrawals by anyone. */
function randomTrade(state: EngineState, random: () => number, pick: <T>(items: readonly T[]) => T): PlayerIntent {
  const open = state.trades.length > 0 ? pick(state.trades) : null;
  const playerId = pick(state.players).id;
  if (open && random() < 0.6) {
    if (random() < 0.15) return { type: 'TRADE_CANCEL', playerId: random() < 0.8 ? open.fromId : playerId, tradeId: open.id };
    return { type: 'TRADE_RESPOND', playerId: random() < 0.9 ? open.toId : playerId, tradeId: open.id, accept: random() < 0.7 };
  }
  const side = (ownerId: string): TradeSide => {
    const player = state.players.find((p) => p.id === ownerId)!;
    const owned = OWNABLE_TILES.filter((tile) => state.properties[tile.id]!.ownerId === ownerId || random() < 0.005);
    return {
      cash: random() < 0.6 ? Math.floor(random() * Math.min(player.cash * 1.05, 3_000)) : 0,
      tileIds: owned.filter(() => random() < 0.3).map((tile) => tile.id),
      jailFreeCards: random() < 0.5 ? player.jailFreeCards : 0,
    };
  };
  const [fromId, toId] = random() < 0.5 ? [state.currentPlayerId!, playerId] : [playerId, state.currentPlayerId!];
  const counterTo = open && random() < 0.3 ? open.id : undefined;
  return { type: 'TRADE_PROPOSE', playerId: fromId, toId, give: side(fromId), receive: side(toId), counterTo };
}

/**
 * Raise with SIM_GAMES=500 for a deeper search. Nearly all the time goes into the engine copying its
 * state for every attempted move, about two seconds a game, so the default is kept small.
 */
const GAMES = Number(process.env.SIM_GAMES ?? 16);
/** For each kind of shortage. These games are short, and fewer would miss some of the refusals. */
const SHORTAGE_GAMES = Math.max(10, Math.ceil(GAMES / 4));
/** Several times what a game needs, for machines that are slow or busy. */
const TIME_LIMIT_MS = 120_000 + GAMES * 8_000;
const MAX_TURNS = 400;
const MAX_ACTIONS = 40_000;

/** Levels of the brown, sky, pink, orange and red sets, and the cash of p0 and p1, that leave the bank with at most three of a tier. */
const NEAR_SHORTAGE = {
  houses: { levels: [3, 3, 1, 0, 0], cash: [40_000, 40_000] },
  // p0 cannot afford to free factories by replacing them with hotels.
  factories: { levels: [4, 4, 4, 3, 3], cash: [0, 40_000] },
  hotels: { levels: [5, 5, 5, 4, 0], cash: [40_000, 40_000] },
  // Without cash, debts force hotels to be sold, which brings back more factories than the bank has.
  'factories under hotels': { levels: [5, 5, 4, 4, 4], cash: [0, 0] },
} as const;
type Shortage = keyof typeof NEAR_SHORTAGE;

/** p0 has the brown and sky sets and p1 the other three. */
function nearShortage(seed: number, shortage: Shortage): Game {
  const { levels, cash } = NEAR_SHORTAGE[shortage];
  const game = new Game(2 + (seed % 5)).cash('p0', cash[0]).cash('p1', cash[1]);
  const sets = [[1, 3, 4], [7, 8, 10], [12, 13, 16], [17, 19, 21], [23, 25, 26]];
  sets.forEach((tileIds, i) => game.give(i < 2 ? 'p0' : 'p1', tileIds, { buildingLevel: levels[i]! }));
  return game;
}

/** Any person but the host, mostly asked for by the host. */
function randomRemoval(state: EngineState, random: () => number): PlayerIntent {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const host = state.players.find((p) => p.isHost);
  return { type: 'REMOVE_PLAYER', playerId: host && random() < 0.9 ? host.id : pick(state.players).id, targetId: pick(state.players).id };
}

/** Mostly agreement, or few games would end by it. */
function randomVote(state: EngineState, random: () => number): PlayerIntent {
  const playerId = state.players[Math.floor(random() * state.players.length)]!.id;
  return !state.endVote || random() < 0.2 ? { type: 'PROPOSE_END', playerId } : { type: 'ANSWER_END', playerId, agree: random() < 0.8 };
}

/** With `removals` the host also sends people away at random moments, and with `votes` people try to end the game. */
function simulate(seed: number, start = new Game(2 + (seed % 5)), { removals = false, votes = false } = {}) {
  const random = seededRandom(seed);
  const rng: Rng = { die: () => 1 + Math.floor(random() * 6), int: (max) => Math.floor(random() * max) };
  let { state, now } = start;
  const seen = new Set<string>();
  let turns = 0;
  const turnsOf = new Map([[state.currentPlayerId!, 1]]);
  let previousVersion = state.version;

  for (let step = 0; step < MAX_ACTIONS && turns < MAX_TURNS && state.phase !== 'GAME_OVER'; step++) {
    const { deadline } = state;
    const automatic = deadline?.kind === 'MOVE' || deadline?.kind === 'CARD';
    const roll = random();
    let action: Action;
    if (!deadline) {
      // Paused: time passes until somebody comes back.
      now += Math.floor(random() * 300_000);
      const people = state.players.filter((p) => !p.isBot);
      const playing = people.filter((p) => !p.bankrupt);
      // Once only bots play, somebody who is out may come back to watch, but not one who left for good.
      const away = playing.length > 0 ? playing : people.filter((p) => p.graceEndsAt !== null);
      if (away.length === 0) break;
      action = { type: 'SET_CONNECTED', playerId: away[Math.floor(random() * away.length)]!.id, connected: true };
    } else if (roll < 0.003) {
      const player = state.players[Math.floor(random() * state.players.length)]!;
      action = { type: 'SET_CONNECTED', playerId: player.id, connected: !player.connected };
    } else if (removals && random() < 0.004) {
      action = randomRemoval(state, random);
    } else if (roll < (state.trades.length > 0 ? 0.005 : 0.0032)) {
      // More often while an offer is open, or few games would show what leaving does to it.
      action = { type: 'FORFEIT', playerId: state.players[Math.floor(random() * state.players.length)]!.id };
    } else if (votes && random() < (state.endVote ? 0.05 : 0.002)) {
      action = randomVote(state, random);
    } else if (automatic || roll < 0.02) {
      now = Math.max(now, deadline.at);
      action = {
        type: deadline.kind === 'MOVE' ? 'MOVE_DONE' : deadline.kind === 'CARD' ? 'CARD_DONE' : 'TIMEOUT',
        deadlineId: deadline.id,
      };
    } else {
      now += Math.floor(random() * 500);
      action = randomIntent(state, random);
    }
    const result = applyAction(deepFreeze(state), action, { rng, now, durations });
    if (result.error) {
      if (result.error.message.startsWith('The bank has no')) seen.add(result.error.message);
      continue;
    }
    checkMoney(state, result.state, result.events);
    checkInvariants(result.state);
    checkStock(state, action, result.state, result.events);
    const inUse = buildingsInUse(result.state);
    for (const tier of ['house', 'factory', 'hotel'] as const) if (inUse[tier] > BUILDING_POOL[tier]) seen.add(`over the pool: ${tier}`);
    if (result.state.version !== previousVersion + 1) throw new Error('version must increase by one');
    previousVersion = result.state.version;
    for (const event of result.events) {
      seen.add(event.type === 'TRADE_CANCELLED' ? `${event.type}:${event.reason}` : event.type);
      if (event.type === 'PLAYER_REMOVED' && event.takenOver) {
        checkTakeover(state, result.state, event.playerId);
        seen.add(`TAKEN_OVER:${state.pending?.type ?? state.phase}${state.deadline ? '' : ':PAUSED'}${state.currentPlayerId === event.playerId ? ':THEIR_TURN' : ''}`);
      }
      if (event.type !== 'TURN_STARTED') continue;
      turns += 1;
      turnsOf.set(event.playerId, (turnsOf.get(event.playerId) ?? 0) + 1);
    }
    // Everybody still in the game has had one turn in each round before this, and at most one in this.
    for (const { id, bankrupt } of result.state.players) {
      const had = turnsOf.get(id) ?? 0;
      if (!bankrupt && had !== result.state.round && had !== result.state.round - 1) throw new Error(`${id} had ${had} turns by round ${result.state.round}`);
      if (!bankrupt && result.state.phase === 'GAME_OVER' && result.state.winnerId !== id && !result.state.endVote && had !== SHORT_GAME_ROUNDS) throw new Error(`${id} had only ${had} turns`);
    }
    state = result.state;
  }
  return { state, seen, turns, isAbandoned: state.players.every((p) => p.isBot || (!p.connected && p.graceEndsAt === null)) };
}

/** The bot has exactly what the player had. */
function checkTakeover(before: EngineState, after: EngineState, playerId: string): void {
  const assets = (state: EngineState) => {
    const { cash, position, jail, jailFreeCards, name, color } = state.players.find((p) => p.id === playerId)!;
    return { cash, position, jail, jailFreeCards, name, color, properties: state.properties, held: state.secret.heldJailCards };
  };
  expect(assets(after)).toEqual(assets(before));
  expect(after.players.find((p) => p.id === playerId)).toMatchObject({ isBot: true, isHost: false, connected: true, graceEndsAt: null });
  expect(after.trades.some((trade) => trade.fromId === playerId || trade.toId === playerId)).toBe(false);
}

describe('random games', () => {
  it(`keep everything consistent in ${GAMES} short games whose hosts remove players`, { timeout: TIME_LIMIT_MS }, () => {
    const seen = new Set<string>();
    let byWealth = 0;
    for (let seed = 1; seed <= GAMES; seed++) {
      try {
        const game = simulate(seed, new Game(2 + (seed % 5), { roundLimit: SHORT_GAME_ROUNDS }), { removals: true });
        game.seen.forEach((type) => seen.add(type));
        expect(game.state.phase === 'GAME_OVER' || game.isAbandoned).toBe(true);
        if (game.state.players.filter((p) => !p.bankrupt).length > 1) byWealth += 1;
      } catch (error) {
        throw new Error(`Short game with seed ${seed} failed`, { cause: error });
      }
    }
    expect(byWealth).toBeGreaterThan(GAMES / 4);
    for (const type of ['ROUND_STARTED', 'PLAYER_REMOVED', 'PLAYER_BANKRUPT', 'TURN_SKIPPED']) expect(seen).toContain(type);
    expect([...seen].filter((type) => type.startsWith('TAKEN_OVER')).length).toBeGreaterThan(3);
  });

  it(`keep money, ownership and cards consistent across ${GAMES} seeded games`, { timeout: TIME_LIMIT_MS }, () => {
    const seen = new Set<string>();
    let finished = 0;
    for (let seed = 1; seed <= GAMES; seed++) {
      let game;
      try {
        game = simulate(seed);
      } catch (error) {
        throw new Error(`Seed ${seed} failed`, { cause: error });
      }
      game.seen.forEach((type) => seen.add(type));
      if (game.state.phase === 'GAME_OVER') finished += 1;
      else expect(game.turns).toBeGreaterThanOrEqual(MAX_TURNS);
    }
    // Guard against a simulation that stopped exercising the interesting rules.
    expect(finished).toBeGreaterThan(GAMES / 4);
    for (const type of [
      'JAILED', 'LEFT_JAIL', 'EXTRA_ROLL', 'CARD_DRAWN', 'JAIL_CARD_GAINED', 'AUCTION_ENDED', 'BUILDING_CHANGED',
      'MORTGAGE_CHANGED', 'DEBT_OWED', 'PLAYER_BANKRUPT', 'TURN_SKIPPED', 'HOST_CHANGED', 'GAME_OVER',
      'TRADE_PROPOSED', 'TRADE_ACCEPTED', 'TRADE_DECLINED', 'TRADE_CANCELLED:WITHDRAWN', 'TRADE_CANCELLED:REPLACED',
      'TRADE_CANCELLED:COUNTERED', 'TRADE_CANCELLED:TURN_ENDED', 'TRADE_CANCELLED:PLAYER_LEFT', 'TRADE_CANCELLED:CHANGED',
    ]) {
      expect(seen).toContain(type);
    }
  });

  it(`keep everything consistent in ${GAMES} games whose players vote to end them`, { timeout: TIME_LIMIT_MS }, () => {
    const seen = new Set<string>();
    let agreed = 0;
    for (let seed = 1; seed <= GAMES; seed++) {
      try {
        const game = simulate(seed, new Game(2 + (seed % 5), { roundLimit: seed % 2 === 0 ? SHORT_GAME_ROUNDS : null }), { removals: true, votes: true });
        game.seen.forEach((type) => seen.add(type));
        if (game.state.phase === 'GAME_OVER' && game.state.endVote?.isAgreed) agreed += 1;
      } catch (error) {
        throw new Error(`Game with votes and seed ${seed} failed`, { cause: error });
      }
    }
    expect(agreed).toBeGreaterThan(GAMES / 4);
    for (const type of ['END_PROPOSED', 'END_ANSWERED', 'END_LAPSED', 'GAME_OVER']) expect(seen).toContain(type);
  });

  it('never build beyond the bank\'s stock when they start near a shortage', { timeout: TIME_LIMIT_MS }, () => {
    const seen = new Set<string>();
    for (const shortage of Object.keys(NEAR_SHORTAGE) as Shortage[]) {
      for (let seed = 1; seed <= SHORTAGE_GAMES; seed++) {
        try {
          simulate(seed, nearShortage(seed, shortage)).seen.forEach((type) => seen.add(type));
        } catch (error) {
          throw new Error(`Seed ${seed} short of ${shortage} failed`, { cause: error });
        }
      }
    }
    for (const refusal of ['houses', 'factories', 'hotels']) expect(seen).toContain(`The bank has no ${refusal} left.`);
    // Sales that the bank cannot match with smaller buildings happened too, and were allowed.
    expect(seen).toContain('over the pool: house');
    expect(seen).toContain('over the pool: factory');
  });
});
