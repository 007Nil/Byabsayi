import {
  getTile,
  isOwnable,
  JAIL_FINE,
  MIN_BID_INCREMENT,
  OWNABLE_TILES,
  raisableCash,
  tierCost,
  unmortgageCost,
  type GameEvent,
  type GameState,
} from '@byabsayi/shared';
import { deedActions, type DeedAction } from '../client/src/game/availability.js';
import { DEFAULT_DURATIONS } from '../server/src/config.js';
import { createGame } from '../server/src/engine/lobby.js';
import { applyAction } from '../server/src/engine/reducer.js';
import type { EngineState, PlayerIntent, Rng } from '../server/src/engine/types.js';

/** mulberry32: small, seedable and the same on every machine. */
export function seededRng(seed: number): Rng {
  let a = seed;
  const random = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { die: () => 1 + Math.floor(random() * 6), int: (max) => Math.floor(random() * max) };
}

const RESERVE = 1_000;

/**
 * What a simple, eager player does next. It depends only on the state, so with seeded dice a whole
 * game can be worked out in advance and then repeated through the browser.
 */
export function nextIntent(state: GameState): PlayerIntent | null {
  const { pending } = state;
  const player = (id: string | null) => state.players.find((p) => p.id === id)!;
  const deedThat = (playerId: string, action: DeedAction, ok: (tileId: number) => boolean = () => true) =>
    OWNABLE_TILES.find((tile) => deedActions(state, playerId, tile.id).has(action) && ok(tile.id))?.id;

  if (pending?.type === 'AUCTION') {
    const { tileId, highBid, bidderIds, passedIds, highBidderId } = pending.auction;
    const playerId = bidderIds.find((id) => id !== highBidderId && !passedIds.includes(id))!;
    const tile = getTile(tileId);
    const limit = Math.min(player(playerId).cash, isOwnable(tile) ? tile.price * 0.5 : 0);
    const amount = highBid + (highBid === 0 ? 500 : MIN_BID_INCREMENT);
    return amount <= limit ? { type: 'BID', playerId, tileId, amount } : { type: 'PASS', playerId, tileId };
  }

  if (pending?.type === 'DEBT_RESOLUTION') {
    const { debtorId: playerId, amount } = pending.debts[0]!;
    const { cash } = player(playerId);
    if (cash >= amount) return { type: 'SETTLE_DEBT', playerId };
    if (cash + raisableCash(state, playerId) < amount) return { type: 'DECLARE_BANKRUPTCY', playerId };
    const toMortgage = deedThat(playerId, 'mortgage');
    if (toMortgage !== undefined) return { type: 'MORTGAGE', playerId, tileId: toMortgage };
    return { type: 'SELL_BUILDING', playerId, tileId: deedThat(playerId, 'sellBuilding')! };
  }

  const playerId = state.currentPlayerId!;
  const { cash, jail, jailFreeCards } = player(playerId);
  if (pending?.type === 'BUY_OR_AUCTION') {
    const tile = getTile(pending.tileId);
    return { type: isOwnable(tile) && cash >= tile.price + RESERVE ? 'BUY' : 'DECLINE', playerId };
  }
  if (state.phase === 'ROLL_DICE') {
    if (jail.inJail && jailFreeCards > 0) return { type: 'JAIL_USE_CARD', playerId };
    if (jail.inJail && cash >= JAIL_FINE + 5_000) return { type: 'JAIL_PAY', playerId };
    return { type: 'ROLL', playerId };
  }
  if (state.phase === 'MANAGE_PROPERTIES') {
    const costOf = (tileId: number, action: 'build' | 'unmortgage'): number => {
      const tile = getTile(tileId);
      if (!isOwnable(tile)) return Infinity;
      if (action === 'unmortgage') return unmortgageCost(tile.mortgageValue);
      return tile.type === 'CITY' ? tierCost(tile.group, state.properties[tileId]!.buildingLevel + 1) : Infinity;
    };
    const toBuild = deedThat(playerId, 'build', (id) => cash - costOf(id, 'build') >= RESERVE);
    if (toBuild !== undefined) return { type: 'BUILD', playerId, tileId: toBuild };
    const toRedeem = deedThat(playerId, 'unmortgage', (id) => cash - costOf(id, 'unmortgage') >= 4 * RESERVE);
    if (toRedeem !== undefined) return { type: 'UNMORTGAGE', playerId, tileId: toRedeem };
    return { type: 'END_TURN', playerId };
  }
  return null;
}

export interface Forecast {
  seed: number;
  actions: number;
  intents: Set<PlayerIntent['type']>;
  finished: boolean;
}

/** Plays a two-player game in the bare engine. */
function forecast(seed: number, maxActions: number): Forecast {
  const rng = seededRng(seed);
  const intents = new Set<PlayerIntent['type']>();
  let now = 0;
  let actions = 0;
  let state: EngineState = createGame({ roomCode: 'TESTS', settings: { startingCash: 15000, maxPlayers: 2 } });
  const apply = (action: Parameters<typeof applyAction>[1]): GameEvent[] => {
    const result = applyAction(state, action, { rng, now, durations: DEFAULT_DURATIONS });
    if (result.error) throw new Error(`Seed ${seed}: ${action.type} refused: ${result.error.message}`);
    state = result.state;
    return result.events;
  };
  apply({ type: 'ADD_PLAYER', playerId: 'p0', name: 'Asha', avatar: 'tiger', color: 'red' });
  apply({ type: 'ADD_PLAYER', playerId: 'p1', name: 'Ravi', avatar: 'kite', color: 'blue' });
  apply({ type: 'START', playerId: 'p0' });
  while (state.phase !== 'GAME_OVER' && actions < maxActions) {
    const { deadline } = state;
    if (deadline?.kind === 'MOVE' || deadline?.kind === 'CARD') {
      now = deadline.at;
      apply({ type: deadline.kind === 'MOVE' ? 'MOVE_DONE' : 'CARD_DONE', deadlineId: deadline.id });
      continue;
    }
    const intent = nextIntent(state)!;
    intents.add(intent.type);
    actions += 1;
    apply(intent);
  }
  return { seed, actions, intents, finished: state.phase === 'GAME_OVER' };
}

/** The shortest game among the first seeds that uses every listed action and ends in bankruptcy. */
export function findGame(needed: readonly PlayerIntent['type'][], seeds = 300): Forecast {
  let best: Forecast | undefined;
  for (let seed = 1; seed <= seeds; seed++) {
    const game = forecast(seed, best?.actions ?? 600);
    if (game.finished && needed.every((type) => game.intents.has(type))) best = game;
  }
  if (!best) throw new Error(`No game among ${seeds} seeds uses ${needed.join(', ')}`);
  return best;
}
