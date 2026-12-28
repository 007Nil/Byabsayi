import {
  buildProblem,
  citiesInGroup,
  getTile,
  HOTEL_LEVEL,
  isOwnable,
  JAIL_FINE,
  JAIL_TILE_ID,
  MIN_BID_INCREMENT,
  OWNABLE_TILES,
  raisableCash,
  saleValue,
  tierCost,
  unmortgageCost,
  type AuctionState,
  type CityTile,
  type Debt,
  type GameState,
  type OwnableTile,
  type Player,
  type PropertyState,
} from '@byabsayi/shared';
import type { PlayerIntent, Rng } from '../engine/types.js';
import { acceptsOffer, proposal } from './trading.js';
import { cashReserve, currentRent, deedValue, expectedRent, inFullSet } from './valuation.js';

/** While this many deeds are still for sale, a jailed bot would rather be out buying. */
const MANY_UNSOLD = 6;
const DANGEROUS_RENT = 300;

/**
 * What a bot does next, or null if nothing is expected of it. It sees only the public state, exactly
 * what every player's screen receives, and its answer is an ordinary request that the engine checks.
 */
export function decide(state: GameState, botId: string, rng: Rng): PlayerIntent | null {
  const bot = state.players.find((p) => p.id === botId);
  if (!bot || bot.bankrupt) return null;
  const { pending, phase } = state;

  if (pending?.type === 'AUCTION') return bid(state, bot, pending.auction, rng);
  if (pending?.type === 'DEBT_RESOLUTION') {
    const [debt] = pending.debts;
    return debt?.debtorId === botId ? payDebt(state, bot, debt) : null;
  }
  if (phase === 'MANAGE_PROPERTIES') {
    const offer = state.trades.find((trade) => trade.toId === botId);
    if (offer) return { type: 'TRADE_RESPOND', playerId: botId, tradeId: offer.id, accept: acceptsOffer(state, bot, offer) };
  }
  if (state.currentPlayerId !== botId) return null;
  if (phase === 'ROLL_DICE') return bot.jail.inJail ? leaveJail(state, bot) : { type: 'ROLL', playerId: botId };
  if (pending?.type === 'BUY_OR_AUCTION') return buy(state, bot, pending.tileId);
  if (phase === 'MANAGE_PROPERTIES') return manage(state, bot, rng);
  return null;
}

function buy(state: GameState, bot: Player, tileId: number): PlayerIntent {
  const tile = getTile(tileId);
  if (!isOwnable(tile)) return { type: 'DECLINE', playerId: bot.id };
  // A deed that completes or blocks a set is worth running low for.
  const keep = cashReserve(state, bot.id) * (deedValue(state, bot.id, tile) > tile.price * 1.4 ? 0.2 : 0.8);
  return { type: bot.cash - tile.price >= keep ? 'BUY' : 'DECLINE', playerId: bot.id };
}

function bid(state: GameState, bot: Player, auction: AuctionState, rng: Rng): PlayerIntent | null {
  const { tileId, highBid } = auction;
  if (!canStillBid(auction, bot.id)) return null;
  const tile = getTile(tileId);
  const pass: PlayerIntent = { type: 'PASS', playerId: bot.id, tileId };
  if (!isOwnable(tile)) return pass;

  const mood = 0.8 + rng.int(26) / 100;
  const worth = Math.min(deedValue(state, bot.id, tile) * mood, bot.cash - cashReserve(state, bot.id) * 0.3);
  const limit = Math.floor(worth / MIN_BID_INCREMENT) * MIN_BID_INCREMENT;
  const minimum = highBid + MIN_BID_INCREMENT;
  if (limit < minimum) return pass;
  // Open boldly, then raise in steps that shrink towards the limit, so bidding stays brisk.
  const stride = (limit - highBid) * (0.2 + rng.int(25) / 100);
  const amount = highBid + Math.max(1, Math.round(stride / MIN_BID_INCREMENT)) * MIN_BID_INCREMENT;
  return { type: 'BID', playerId: bot.id, tileId, amount: Math.min(amount, limit) };
}

export const canStillBid = (auction: AuctionState, playerId: string): boolean =>
  auction.bidderIds.includes(playerId) && !auction.passedIds.includes(playerId) && auction.highBidderId !== playerId;

function leaveJail(state: GameState, bot: Player): PlayerIntent {
  const unsold = OWNABLE_TILES.filter((tile) => state.properties[tile.id]?.ownerId === null).length;
  const safer = unsold < MANY_UNSOLD && expectedRent(state, bot.id, JAIL_TILE_ID) > DANGEROUS_RENT;
  if (!safer && bot.jailFreeCards > 0) return { type: 'JAIL_USE_CARD', playerId: bot.id };
  if (!safer && bot.cash >= JAIL_FINE + cashReserve(state, bot.id)) return { type: 'JAIL_PAY', playerId: bot.id };
  return { type: 'ROLL', playerId: bot.id };
}

const holdings = (state: GameState, playerId: string): { tile: OwnableTile; property: PropertyState }[] =>
  OWNABLE_TILES.flatMap((tile) => {
    const property = state.properties[tile.id];
    return property?.ownerId === playerId ? [{ tile, property }] : [];
  });

const setLevels = (state: GameState, city: CityTile): number[] =>
  citiesInGroup(city.group).map((other) => state.properties[other.id]?.buildingLevel ?? 0);

function manage(state: GameState, bot: Player, rng: Rng): PlayerIntent {
  // Spending now could break the bot's own offer, so it only waits, and gives up if asked again.
  const waiting = state.trades.find((trade) => trade.fromId === bot.id);
  if (waiting) return { type: 'TRADE_CANCEL', playerId: bot.id, tradeId: waiting.id };

  const spare = bot.cash - cashReserve(state, bot.id);
  const mortgaged = holdings(state, bot.id)
    .filter(({ property }) => property.mortgaged)
    .map(({ tile }) => ({ tile, cost: unmortgageCost(tile.mortgageValue), urgent: inFullSet(state, bot.id, tile) }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.cost - b.cost);
  const [redeem] = mortgaged;
  if (redeem?.urgent && redeem.cost <= spare) return { type: 'UNMORTGAGE', playerId: bot.id, tileId: redeem.tile.id };

  const site = bestBuildingSite(state, bot, spare);
  if (site !== null) return { type: 'BUILD', playerId: bot.id, tileId: site };
  if (redeem && redeem.cost * 2 <= spare) return { type: 'UNMORTGAGE', playerId: bot.id, tileId: redeem.tile.id };
  return proposal(state, bot, rng) ?? { type: 'END_TURN', playerId: bot.id };
}

/** The legal building that adds the most rent for its cost, looking two levels ahead because rents climb steeply. */
function bestBuildingSite(state: GameState, bot: Player, budget: number): number | null {
  let best: { tileId: number; yield: number } | null = null;
  for (const { tile, property } of holdings(state, bot.id)) {
    if (tile.type !== 'CITY' || buildProblem(state, bot.id, tile.id)) continue;
    const level = property.buildingLevel;
    const nextCost = tierCost(tile.group, level + 1);
    if (nextCost > budget) continue;
    const ahead = Math.min(HOTEL_LEVEL, level + 2);
    const cost = ahead === level + 1 ? nextCost : nextCost + tierCost(tile.group, ahead);
    const gain = ((tile.rent[ahead] ?? 0) - (tile.rent[level] ?? 0)) / cost;
    if (!best || gain > best.yield) best = { tileId: tile.id, yield: gain };
  }
  return best?.tileId ?? null;
}

/** Gives up what earns least for the cash it raises, and bankruptcy only when nothing would be enough. */
function payDebt(state: GameState, bot: Player, debt: Debt): PlayerIntent {
  const playerId = bot.id;
  if (bot.cash >= debt.amount) return { type: 'SETTLE_DEBT', playerId };
  if (bot.cash + raisableCash(state, playerId) < debt.amount) return { type: 'DECLARE_BANKRUPTCY', playerId };

  const options: { cost: number; intent: PlayerIntent }[] = [];
  for (const { tile, property } of holdings(state, playerId)) {
    const levels = tile.type === 'CITY' ? setLevels(state, tile) : [0];
    if (tile.type === 'CITY' && property.buildingLevel > 0 && property.buildingLevel === Math.max(...levels)) {
      const lost = (tile.rent[property.buildingLevel] ?? 0) - (tile.rent[property.buildingLevel - 1] ?? 0);
      options.push({ cost: lost / saleValue(tile.group, property.buildingLevel), intent: { type: 'SELL_BUILDING', playerId, tileId: tile.id } });
    } else if (!property.mortgaged && levels.every((level) => level === 0)) {
      // Mortgaging one city of a set stops building on all of it.
      const penalty = inFullSet(state, playerId, tile) ? 2 : 0;
      options.push({ cost: currentRent(state, tile) / tile.mortgageValue + penalty, intent: { type: 'MORTGAGE', playerId, tileId: tile.id } });
    }
  }
  options.sort((a, b) => a.cost - b.cost);
  return options[0]?.intent ?? { type: 'DECLARE_BANKRUPTCY', playerId };
}
