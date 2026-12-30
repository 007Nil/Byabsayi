import {
  BUILDING_POOL,
  citiesInGroup,
  COLOR_GROUPS,
  DECKS,
  LOG_LIMIT,
  OWNABLE_TILES,
  PAST_TRADES_LIMIT,
  tradeProblem,
  type BuildingTier,
  type GameEvent,
} from '@byabsayi/shared';
import { isDeepStrictEqual } from 'node:util';
import type { Action, EngineState } from '../src/engine/types.js';
import { parseSavedRoom, type SavedRoom } from '../src/rooms/savedState.js';

/** mulberry32: small, seedable and good enough to explore states reproducibly. */
export function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A room as it would be saved, with a seat token for everybody but the bots. */
export function savedRoomOf(state: EngineState): SavedRoom {
  const humans = state.players.filter((p) => !p.isBot);
  return {
    creator: '192.0.2.1',
    tokens: Object.fromEntries(humans.map((p) => [p.id, `test-token-of-player-${p.id}`])),
    browsers: Object.fromEntries(humans.map((p, i) => [p.id, i.toString(16).repeat(32)])),
    removed: ['f'.repeat(32)],
    state,
  };
}

/** Any state the engine produces has to come back from the save file exactly as it was. */
export function checkSavable(state: EngineState): void {
  const saved = savedRoomOf(state);
  const parsed = parseSavedRoom(JSON.parse(JSON.stringify(saved)));
  if ('problem' in parsed) throw new Error(`a real game would not be restored: ${parsed.problem}`);
  if (!isDeepStrictEqual(parsed.room, saved)) throw new Error('saving changed the game');
}

/** Counted apart from the rules under test: what was paid for everything, less what mortgages owe. */
function wealthOnTheBoard(state: EngineState, playerId: string): number {
  let wealth = state.players.find((p) => p.id === playerId)!.cash;
  for (const tile of OWNABLE_TILES) {
    const { ownerId, buildingLevel, mortgaged } = state.properties[tile.id]!;
    if (ownerId !== playerId) continue;
    wealth += tile.price - (mortgaged ? tile.mortgageValue + Math.ceil(tile.mortgageValue / 10) : 0);
    if (tile.type !== 'CITY') continue;
    const { house, factory, hotel } = COLOR_GROUPS[tile.group];
    wealth += Math.min(buildingLevel, 3) * house + (buildingLevel >= 4 ? factory : 0) + (buildingLevel === 5 ? hotel : 0);
  }
  return wealth;
}

/** Everything that must be true of any state the engine produces. */
export function checkInvariants(state: EngineState): void {
  // A sample, because it costs more than all the rest.
  if (state.version % 100 === 0 || state.phase === 'GAME_OVER') checkSavable(state);
  const active = state.players.filter((p) => !p.bankrupt);
  if (state.phase !== 'LOBBY' && (state.round < 1 || state.round > (state.settings.roundLimit ?? Infinity))) throw new Error(`round ${state.round}`);
  if (state.phase !== 'MANAGE_PROPERTIES' && state.trades.length > 0) throw new Error(`open offers in ${state.phase}`);
  for (const player of state.players) {
    if (!Number.isInteger(player.cash) || player.cash < 0) throw new Error(`${player.id} has cash ${player.cash}`);
    if (player.bankrupt && (player.cash !== 0 || player.jailFreeCards !== 0)) throw new Error('bankrupt player kept assets');
    if ((state.secret.heldJailCards[player.id] ?? []).length !== player.jailFreeCards) throw new Error('jail card count drifted');
  }
  for (const tile of OWNABLE_TILES) {
    const property = state.properties[tile.id]!;
    if (property.ownerId === null) {
      if (property.buildingLevel !== 0 || property.mortgaged) throw new Error(`unowned ${tile.name} is not reset`);
      continue;
    }
    if (!active.some((p) => p.id === property.ownerId)) throw new Error(`${tile.name} owned by a player who is out`);
    if (property.buildingLevel === 0) continue;
    if (tile.type !== 'CITY') throw new Error(`${tile.name} cannot have buildings`);
    const set = citiesInGroup(tile.group).map((city) => state.properties[city.id]!);
    if (set.some((p) => p.ownerId !== property.ownerId)) throw new Error('buildings without the full set');
    if (set.some((p) => p.mortgaged)) throw new Error('buildings on a mortgaged set');
    if (set.some((p) => Math.abs(p.buildingLevel - property.buildingLevel) > 1) || property.buildingLevel > 5) throw new Error('uneven buildings');
  }
  const places = state.players.flatMap((p) => p.place ?? []).sort((a, b) => a - b);
  const expectedPlaces = state.players.map((_, i) => i + 1).slice(state.phase === 'GAME_OVER' ? 0 : active.length);
  if (places.join() !== expectedPlaces.join()) throw new Error(`places are ${places.join()}`);

  const cards = [...Object.values(state.secret.decks), ...Object.values(state.secret.heldJailCards)].flat().sort();
  const allCards = [...DECKS.CHANCE, ...DECKS.COMMUNITY_CHEST].map((c) => c.id).sort();
  if (cards.join() !== allCards.join()) throw new Error('cards were lost or duplicated');

  const { endVote } = state;
  if (endVote) {
    if (state.phase === 'LOBBY' || (state.phase === 'GAME_OVER' && !endVote.isAgreed)) throw new Error(`an open vote in ${state.phase}`);
    if (!endVote.agreedIds.includes(endVote.byId) || new Set(endVote.agreedIds).size !== endVote.agreedIds.length) throw new Error('the vote is miscounted');
    // Agreement ends the game before anybody rolls, buys or manages again, unless the clock is stopped.
    const mustFinish = state.phase === 'MOVING' || state.phase === 'GAME_OVER' || (state.pending !== null && state.pending.type !== 'BUY_OR_AUCTION');
    if (endVote.isAgreed && !mustFinish && state.secret.pausedAt === null) throw new Error('the game went on after everyone agreed to end it');
    if (!endVote.isAgreed && state.turn >= endVote.turn + active.length && state.secret.pausedAt === null) throw new Error('the vote should have lapsed');
  }

  if (state.phase === 'GAME_OVER') {
    const byWealth = active.length > 1;
    if (byWealth && !state.endVote?.isAgreed && (state.settings.roundLimit === null || state.round !== state.settings.roundLimit)) throw new Error('the game ended too early');
    if (active.length === 0 || state.players.find((p) => p.place === 1)?.id !== state.winnerId || state.pending) throw new Error('bad game over');
    const ranking = [...active].sort((a, b) => a.place! - b.place!).map((p) => wealthOnTheBoard(state, p.id));
    if (ranking.some((wealth, i) => i > 0 && wealth > ranking[i - 1]!)) throw new Error(`the ranking is wrong: ${ranking.join()}`);
    if (state.deadline && state.players.find((p) => p.isHost)?.connected) throw new Error('a clock runs after the game');
    return;
  }
  if (active.length < 2) throw new Error('the game should have ended');
  const humans = state.players.filter((p) => !p.isBot);
  const activeHumans = humans.filter((p) => !p.bankrupt);
  const running = activeHumans.length > 0 ? activeHumans.some((p) => p.connected) : humans.some((p) => p.connected);
  if (running !== (state.deadline !== null)) throw new Error('the clock runs for the wrong people');
  if ((state.phase === 'ACTION_REQUIRED') !== (state.pending !== null)) throw new Error(`pending mismatch in ${state.phase}`);
  if (state.phase === 'END_TURN') throw new Error('END_TURN must be transient');
  const current = state.players.find((p) => p.id === state.currentPlayerId)!;
  const mayBeOut = state.pending?.type === 'AUCTION' || state.pending?.type === 'DEBT_RESOLUTION';
  if (current.bankrupt && !mayBeOut) throw new Error('a player who is out has the turn');
  if (state.pending?.type === 'DEBT_RESOLUTION') {
    const { debts } = state.pending;
    if (debts.length === 0) throw new Error('empty debt queue');
    for (const debt of debts) {
      if (!active.some((p) => p.id === debt.debtorId)) throw new Error('debtor is out');
      if (debt.creditorId !== 'BANK' && !active.some((p) => p.id === debt.creditorId)) throw new Error('creditor is out');
    }
  }
  const pairs = state.trades.map((trade) => `${trade.fromId}>${trade.toId}`);
  if (new Set(pairs).size !== pairs.length) throw new Error('two open offers in one direction');
  if (pairs.length > 2 * (active.length - 1)) throw new Error('too many open offers');
  for (const trade of state.trades) {
    const problem = tradeProblem(state, trade);
    if (problem) throw new Error(`an open offer cannot be carried out: ${problem.message}`);
  }
  if (state.pastTrades.length > PAST_TRADES_LIMIT) throw new Error('past trades exceed their cap');
  if (state.log.length > LOG_LIMIT) throw new Error('log exceeds its cap');
}

/** Buildings standing on the board, counted apart from the rules under test. */
export function buildingsInUse(state: EngineState): Record<BuildingTier, number> {
  const levels = Object.values(state.properties).map((p) => p.buildingLevel);
  return {
    house: levels.filter((level) => level <= 3).reduce((sum, level) => sum + level, 0),
    factory: levels.filter((level) => level === 4).length,
    hotel: levels.filter((level) => level === 5).length,
  };
}

/**
 * Building never takes more than the pool holds. Selling may: the smaller buildings it brings back can
 * exceed the pool, so a tier over its pool is only wrong if nothing was sold.
 */
export function checkStock(before: EngineState, action: Action, after: EngineState, events: GameEvent[]): void {
  const [was, now] = [buildingsInUse(before), buildingsInUse(after)];
  if (action.type === 'BUILD') {
    const built: BuildingTier = (['house', 'house', 'house', 'factory', 'hotel'] as const)[before.properties[action.tileId]!.buildingLevel]!;
    if (now[built] > BUILDING_POOL[built]) throw new Error(`built ${built} number ${now[built]} of ${BUILDING_POOL[built]}`);
  }
  const sold = events.some((event) => event.type === 'MONEY' && event.reason === 'SELL_BUILDING');
  for (const tier of ['house', 'factory', 'hotel'] as const) {
    if (now[tier] > was[tier] && now[tier] > BUILDING_POOL[tier] && !sold) throw new Error(`${action.type} put too many of ${tier} on the board`);
  }
}

/** Every change of cash has a MONEY event, and trades create or destroy nothing. */
export function checkMoney(before: EngineState, after: EngineState, events: GameEvent[]): void {
  const expected = new Map(before.players.map((p) => [p.id, p.cash]));
  for (const event of events) {
    if (event.type !== 'MONEY') continue;
    if (event.reason === 'TRADE' && (event.from === 'BANK' || event.to === 'BANK')) throw new Error('the bank took part in a trade');
    if (event.from !== 'BANK') expected.set(event.from, expected.get(event.from)! - event.amount);
    if (event.to !== 'BANK') expected.set(event.to, expected.get(event.to)! + event.amount);
  }
  for (const player of after.players) {
    if (player.cash !== expected.get(player.id)) throw new Error(`${player.id}: cash changed without a MONEY event`);
  }
}
