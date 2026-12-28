import { BUILDING_POOL, FACTORY_LEVEL, HOTEL_LEVEL } from './constants.js';
import { citiesInGroup, COLOR_GROUPS, getTile, isOwnable } from './data.js';
import type { BuildingTier, CityGroup } from './types/board.js';
import type { RuleErrorCode } from './types/events.js';
import type { GameState, TradeOffer, TradeSide } from './types/game.js';

/*
 * Rules that only read public state. The server enforces them; the client and the bots use the same
 * code to know in advance what the server will say.
 */

type Properties = GameState['properties'];

/** Why a request would be refused. */
export interface RuleProblem {
  code: RuleErrorCode;
  message: string;
}

export function ownsFullSet(properties: Properties, ownerId: string, group: CityGroup): boolean {
  return citiesInGroup(group).every((city) => properties[city.id]?.ownerId === ownerId);
}

/** The buildings standing at a level: each tier replaces the one before. */
export function buildingsAt(level: number): { tier: BuildingTier; count: number } {
  if (level === HOTEL_LEVEL) return { tier: 'hotel', count: 1 };
  if (level === FACTORY_LEVEL) return { tier: 'factory', count: 1 };
  return { tier: 'house', count: level };
}

/** Cost of the step up to a level from the one below it. */
export function tierCost(group: CityGroup, level: number): number {
  if (!Number.isInteger(level) || level < 1 || level > HOTEL_LEVEL) throw new RangeError(`No building level ${level}`);
  return COLOR_GROUPS[group][buildingsAt(level).tier];
}

/** What the bank pays for the top building at a level. The smaller buildings it gives back in exchange are free. */
export const saleValue = (group: CityGroup, level: number): number => tierCost(group, level) / 2;

/** What selling a city down from a level to an empty site pays in total. */
export function buildingsValue(group: CityGroup, level: number): number {
  let total = 0;
  for (let built = 1; built <= level; built++) total += saleValue(group, built);
  return total;
}

/**
 * Buildings the bank has left, counted from the board so that it can never drift. Selling is allowed
 * even when the bank cannot supply the smaller buildings, so more may stand than the pool holds.
 */
export function bankStock(properties: Properties): Record<BuildingTier, number> {
  const used = { house: 0, factory: 0, hotel: 0 };
  for (const { buildingLevel } of Object.values(properties)) {
    const { tier, count } = buildingsAt(buildingLevel);
    used[tier] += count;
  }
  const left = (tier: BuildingTier): number => Math.max(0, BUILDING_POOL[tier] - used[tier]);
  return { house: left('house'), factory: left('factory'), hotel: left('hotel') };
}

export const TIER_PLURAL: Readonly<Record<BuildingTier, string>> = { house: 'houses', factory: 'factories', hotel: 'hotels' };

/** Why a player could not build on a tile, or null if they could. Whose turn it is and the phase are checked elsewhere. */
export function buildProblem(state: Pick<GameState, 'properties' | 'players'>, playerId: string, tileId: number): RuleProblem | null {
  const { properties } = state;
  const property = properties[tileId];
  if (!property) return { code: 'INVALID_TILE', message: 'That tile cannot be owned.' };
  const tile = getTile(tileId);
  if (property.ownerId !== playerId) return { code: 'NOT_OWNER', message: `You do not own ${tile.name}.` };
  if (tile.type !== 'CITY') return { code: 'INVALID_TILE', message: 'Only cities can have buildings.' };
  if (!ownsFullSet(properties, playerId, tile.group)) {
    return { code: 'NOT_ALLOWED', message: 'You need the full colour set to build.' };
  }
  const set = citiesInGroup(tile.group).flatMap((city) => properties[city.id] ?? []);
  if (set.some((p) => p.mortgaged)) return { code: 'NOT_ALLOWED', message: 'Redeem every mortgage in this set first.' };
  if (property.buildingLevel >= HOTEL_LEVEL) return { code: 'NOT_ALLOWED', message: `${tile.name} already has a hotel.` };
  if (set.some((p) => p.buildingLevel < property.buildingLevel)) {
    return { code: 'NOT_ALLOWED', message: 'Build evenly across the set.' };
  }
  const { tier } = buildingsAt(property.buildingLevel + 1);
  if (bankStock(properties)[tier] === 0) return { code: 'NOT_ALLOWED', message: `The bank has no ${TIER_PLURAL[tier]} left.` };
  const cost = tierCost(tile.group, property.buildingLevel + 1);
  const cash = state.players.find((p) => p.id === playerId)?.cash ?? 0;
  if (cash < cost) return { code: 'INSUFFICIENT_FUNDS', message: `You need ₹${cost.toLocaleString('en-IN')}.` };
  return null;
}

/** Everything a player could raise by selling all buildings and mortgaging every deed. */
export function raisableCash(state: Pick<GameState, 'properties'>, playerId: string): number {
  let total = 0;
  for (const [id, property] of Object.entries(state.properties)) {
    const tile = getTile(Number(id));
    if (property.ownerId !== playerId || !isOwnable(tile)) continue;
    if (tile.type === 'CITY') total += buildingsValue(tile.group, property.buildingLevel);
    if (!property.mortgaged) total += tile.mortgageValue;
  }
  return total;
}

/** A city cannot change hands while any city of its colour has buildings. */
export function hasBuiltSet(properties: Properties, tileId: number): boolean {
  const tile = getTile(tileId);
  return tile.type === 'CITY' && citiesInGroup(tile.group).some((city) => (properties[city.id]?.buildingLevel ?? 0) > 0);
}

export type TradeTerms = Pick<TradeOffer, 'fromId' | 'toId' | 'give' | 'receive'>;

const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
const isEmptySide = (side: TradeSide): boolean => side.cash === 0 && side.tileIds.length === 0 && side.jailFreeCards === 0;

/** Why these terms could not be carried out right now, or null if they could. */
export function tradeProblem(state: GameState, { fromId, toId, give, receive }: TradeTerms): RuleProblem | null {
  if (state.phase !== 'MANAGE_PROPERTIES') {
    return { code: 'WRONG_PHASE', message: 'You can trade once the current player has finished moving.' };
  }
  const from = state.players.find((p) => p.id === fromId);
  const to = state.players.find((p) => p.id === toId);
  if (!from || !to || from === to) return { code: 'INVALID_TRADE', message: 'Choose another player to trade with.' };
  if (from.bankrupt || to.bankrupt) return { code: 'INVALID_TRADE', message: 'Players who are out of the game cannot trade.' };
  if (state.currentPlayerId !== fromId && state.currentPlayerId !== toId) {
    return { code: 'NOT_YOUR_TURN', message: 'You can only trade with the player whose turn it is.' };
  }
  if (isEmptySide(give) || isEmptySide(receive)) {
    return { code: 'INVALID_TRADE', message: 'Each side must give something.' };
  }
  for (const [side, player] of [[give, from], [receive, to]] as const) {
    if (!isCount(side.cash) || !isCount(side.jailFreeCards)) {
      return { code: 'INVALID_TRADE', message: 'Amounts must be whole numbers.' };
    }
    if (side.cash > player.cash) return { code: 'INSUFFICIENT_FUNDS', message: `${player.name} does not have that much cash.` };
    if (side.jailFreeCards > player.jailFreeCards) {
      return { code: 'INVALID_TRADE', message: `${player.name} does not have that many jail-free cards.` };
    }
    if (new Set(side.tileIds).size !== side.tileIds.length) {
      return { code: 'INVALID_TRADE', message: 'The same deed is listed twice.' };
    }
    for (const tileId of side.tileIds) {
      const property = state.properties[tileId];
      if (!property) return { code: 'INVALID_TILE', message: 'That tile cannot be traded.' };
      const { name } = getTile(tileId);
      if (property.ownerId !== player.id) return { code: 'NOT_OWNER', message: `${player.name} does not own ${name}.` };
      if (hasBuiltSet(state.properties, tileId)) {
        return { code: 'NOT_ALLOWED', message: `Sell every building in the set before trading ${name}.` };
      }
    }
  }
  return null;
}
