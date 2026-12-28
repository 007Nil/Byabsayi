import {
  citiesInGroup,
  hasBuiltSet,
  OWNABLE_TILES,
  tradeProblem,
  type CityTile,
  type GameState,
  type Player,
  type TradeOffer,
  type TradeSide,
} from '@byabsayi/shared';
import type { PlayerIntent, Rng } from '../engine/types.js';
import { cashReserve, exchangeValue } from './valuation.js';

/** A bot wants to come out ahead by this much, so that offers near break-even do not go back and forth. */
const MARGIN = 200;
const PROPOSE_PERCENT = 50;
/** Rounds before a refused deed is asked for again, or a traded one is traded again. */
const REFUSED_ROUNDS = 5;
const TRADED_ROUNDS = 4;
const CASH_STEP = 100;

const side = (cash: number, tileIds: number[] = []): TradeSide => ({ cash, tileIds, jailFreeCards: 0 });

/** Whether a bot is better off taking an offer made to it. */
export function acceptsOffer(state: GameState, bot: Player, offer: TradeOffer): boolean {
  const exchange = { otherId: offer.fromId, gets: offer.give, gives: offer.receive };
  const cashAfter = bot.cash + offer.give.cash - offer.receive.cash;
  if (offer.receive.cash > offer.give.cash && cashAfter < cashReserve(state, bot.id) * 0.4) return false;
  return exchangeValue(state, bot.id, exchange) >= MARGIN;
}

const roundsAgo = (state: GameState, turn: number): number => (state.turn - turn) / state.players.filter((p) => !p.bankrupt).length;

/**
 * Looks for a trade that completes one of the bot's sets, or failing that and with nothing left to
 * buy, one that brings a set within reach. It must leave both sides better off by the bots' own
 * reckoning. The past trades in the public state keep it to one offer a turn, and stop it
 * from repeating a refused offer or passing the same deed back and forth.
 */
export function proposal(state: GameState, bot: Player, rng: Rng): PlayerIntent | null {
  if (state.pastTrades.some((past) => past.fromId === bot.id && past.turn === state.turn)) return null;
  if (rng.int(100) >= PROPOSE_PERCENT) return null;
  const completing = bestSwap(state, bot, missingCities(state, bot.id, 1), rng);
  if (completing) return completing;
  const soldOut = OWNABLE_TILES.every((tile) => state.properties[tile.id]?.ownerId !== null);
  return soldOut ? bestSwap(state, bot, missingCities(state, bot.id, 2), rng) : null;
}

const wasRefused = (state: GameState, botId: string, partnerId: string, tileId: number): boolean =>
  state.pastTrades.some(
    (past) =>
      !past.accepted &&
      past.fromId === botId &&
      past.toId === partnerId &&
      past.tileIds.includes(tileId) &&
      roundsAgo(state, past.turn) < REFUSED_ROUNDS,
  );

/** The offer for one of the wanted cities, paid in cash or with one other deed, that gains the bot most. */
function bestSwap(state: GameState, bot: Player, targets: CityTile[], rng: Rng): PlayerIntent | null {
  const recentlyTraded = new Set(
    state.pastTrades.filter((past) => past.accepted && roundsAgo(state, past.turn) < TRADED_ROUNDS).flatMap((past) => past.tileIds),
  );
  const tradeable = (tileId: number): boolean => !recentlyTraded.has(tileId) && !hasBuiltSet(state.properties, tileId);

  let best: { gain: number; intent: PlayerIntent } | null = null;
  for (const wanted of targets) {
    const partner = state.players.find((p) => p.id === state.properties[wanted.id]?.ownerId);
    if (!partner?.connected || !tradeable(wanted.id) || wasRefused(state, bot.id, partner.id, wanted.id)) continue;
    const spare = OWNABLE_TILES.filter(
      (tile) =>
        state.properties[tile.id]?.ownerId === bot.id && tradeable(tile.id) && !(tile.type === 'CITY' && tile.group === wanted.group),
    );
    for (const swap of [[], ...spare.map((tile) => [tile.id])]) {
      const terms = priceSwap(state, bot, partner, wanted.id, swap, rng);
      if (!terms) continue;
      const gain = exchangeValue(state, bot.id, { otherId: partner.id, gets: terms.receive, gives: terms.give });
      if (gain < MARGIN || (best && gain <= best.gain)) continue;
      if (tradeProblem(state, { fromId: bot.id, toId: partner.id, ...terms })) continue;
      best = { gain, intent: { type: 'TRADE_PROPOSE', playerId: bot.id, toId: partner.id, ...terms } };
    }
  }
  return best?.intent ?? null;
}

/** Other players' cities in sets where the player has some and lacks exactly `lacking`. */
function missingCities(state: GameState, playerId: string, lacking: number): CityTile[] {
  const isMine = (city: CityTile): boolean => state.properties[city.id]?.ownerId === playerId;
  return OWNABLE_TILES.filter((tile): tile is CityTile => {
    if (tile.type !== 'CITY' || isMine(tile) || state.properties[tile.id]?.ownerId === null) return false;
    const set = citiesInGroup(tile.group);
    return set.some(isMine) && set.filter((city) => !isMine(city)).length === lacking;
  });
}

/** Adds the cash that makes a swap attractive to the partner, or null if the bot cannot afford it. */
function priceSwap(
  state: GameState,
  bot: Player,
  partner: Player,
  wantedId: number,
  swap: number[],
  rng: Rng,
): { give: TradeSide; receive: TradeSide } | null {
  const worth = exchangeValue(state, partner.id, { otherId: bot.id, gets: side(0, swap), gives: side(0, [wantedId]) });
  if (worth >= MARGIN) {
    // They already gain, so ask for part of it in cash.
    const spare = Math.max(0, partner.cash - cashReserve(state, partner.id));
    const ask = Math.floor(Math.min((worth - MARGIN) / 2, spare) / CASH_STEP) * CASH_STEP;
    return { give: side(0, swap), receive: side(ask, [wantedId]) };
  }
  const sweetener = 1 + rng.int(11) / 100;
  const pay = Math.ceil(((MARGIN - worth) * sweetener) / CASH_STEP) * CASH_STEP;
  if (bot.cash - pay < cashReserve(state, bot.id) * 0.5) return null;
  return { give: side(pay, swap), receive: side(0, [wantedId]) };
}
