import {
  BOARD_SIZE,
  citiesInGroup,
  getTile,
  isOwnable,
  OWNABLE_TILES,
  ownsFullSet,
  unmortgageCost,
  type GameState,
  type OwnableTile,
  type TradeSide,
} from '@byabsayi/shared';
import { calculateRent } from '../engine/rent.js';

type Properties = GameState['properties'];

/** A full colour set doubles rents and allows building, so it is worth far more than its cities. */
const FULL_SET_BONUS = 1.5;
const ONE_SHORT_BONUS = 0.25;
/** Extra worth of the nth railway, as a share of one railway's price. */
const RAILWAY_BONUS = [0, 0, 0.25, 0.9, 2];
const UTILITY_PAIR_BONUS = 0.5;
const JAIL_CARD_VALUE = 300;
const AVERAGE_ROLL = 7;

const ownedTiles = (properties: Properties, playerId: string): OwnableTile[] =>
  OWNABLE_TILES.filter((tile) => properties[tile.id]?.ownerId === playerId);

/** Deeds at face value, less what it costs to redeem the mortgaged ones. */
function faceValue(properties: Properties, playerId: string): number {
  return ownedTiles(properties, playerId).reduce(
    (sum, tile) => sum + tile.price - (properties[tile.id]?.mortgaged ? unmortgageCost(tile.mortgageValue) : 0),
    0,
  );
}

/** What owning things together adds. */
function setBonus(properties: Properties, playerId: string): number {
  const owned = ownedTiles(properties, playerId);
  let bonus = 0;
  for (const group of new Set(owned.flatMap((tile) => (tile.type === 'CITY' ? [tile.group] : [])))) {
    const cities = citiesInGroup(group);
    const held = cities.filter((city) => properties[city.id]?.ownerId === playerId);
    const worth = held.reduce((sum, city) => sum + city.price, 0);
    if (held.length === cities.length) bonus += worth * FULL_SET_BONUS;
    else if (held.length === cities.length - 1) bonus += worth * ONE_SHORT_BONUS;
  }
  const railways = owned.filter((tile) => tile.type === 'RAILWAY');
  bonus += (railways[0]?.price ?? 0) * (RAILWAY_BONUS[railways.length] ?? 0);
  const utilities = owned.filter((tile) => tile.type === 'UTILITY');
  if (utilities.length === 2) bonus += (utilities[0]?.price ?? 0) * 2 * UTILITY_PAIR_BONUS;
  return bonus;
}

const withOwner = (properties: Properties, tileIds: readonly number[], ownerId: string): Properties => {
  const changed = { ...properties };
  for (const id of tileIds) {
    const property = changed[id];
    if (property) changed[id] = { ...property, ownerId };
  }
  return changed;
};

const activeOpponents = (state: GameState, playerId: string) => state.players.filter((p) => !p.bankrupt && p.id !== playerId);

/** How much an unowned deed is worth to a player, including keeping it from an opponent who needs it. */
export function deedValue(state: GameState, playerId: string, tile: OwnableTile): number {
  const gainFor = (id: string): number => {
    const after = withOwner(state.properties, [tile.id], id);
    return tile.price + setBonus(after, id) - setBonus(state.properties, id);
  };
  const threat = Math.max(0, ...activeOpponents(state, playerId).map((p) => gainFor(p.id) - tile.price));
  return gainFor(playerId) + threat * 0.35;
}

/** The highest rent an opponent could charge this player anywhere on the board. */
function worstRent(state: GameState, playerId: string): number {
  return Math.max(
    0,
    ...OWNABLE_TILES.map((tile) =>
      state.properties[tile.id]?.ownerId === playerId ? 0 : calculateRent(state.properties, tile.id, AVERAGE_ROLL),
    ),
  );
}

/** Cash worth keeping in hand. It grows with the rents on the board, up to what is still practical. */
export const cashReserve = (state: GameState, playerId: string): number =>
  Math.min(4_000, Math.round(600 + 0.4 * worstRent(state, playerId)));

/** Average rent this player's next roll from a tile would cost. */
export function expectedRent(state: GameState, playerId: string, from: number): number {
  let total = 0;
  for (let a = 1; a <= 6; a++) {
    for (let b = 1; b <= 6; b++) {
      const tileId = (from + a + b) % BOARD_SIZE;
      if (isOwnable(getTile(tileId)) && state.properties[tileId]?.ownerId !== playerId) {
        total += calculateRent(state.properties, tileId, a + b);
      }
    }
  }
  return total / 36;
}

export interface Exchange {
  otherId: string;
  gets: TradeSide;
  gives: TradeSide;
}

/**
 * What an exchange is worth to a player, in rupees: the change in their own position, less a share of
 * whatever sets it completes for the other side, since those rents will be charged to them.
 */
export function exchangeValue(state: GameState, playerId: string, { otherId, gets, gives }: Exchange): number {
  const { properties } = state;
  const after = withOwner(withOwner(properties, gets.tileIds, playerId), gives.tileIds, otherId);
  const mine = faceValue(after, playerId) + setBonus(after, playerId) - faceValue(properties, playerId) - setBonus(properties, playerId);
  const theirSets = Math.max(0, setBonus(after, otherId) - setBonus(properties, otherId));
  const threat = activeOpponents(state, playerId).length === 1 ? 0.8 : 0.5;
  return mine + gets.cash - gives.cash + (gets.jailFreeCards - gives.jailFreeCards) * JAIL_CARD_VALUE - theirSets * threat;
}

/** Rent a deed earns now, as a measure of what mortgaging it would lose. */
export const currentRent = (state: GameState, tile: OwnableTile): number => calculateRent(state.properties, tile.id, AVERAGE_ROLL);

export const inFullSet = (state: GameState, playerId: string, tile: OwnableTile): boolean =>
  tile.type === 'CITY' && ownsFullSet(state.properties, playerId, tile.group);
