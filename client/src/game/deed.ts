import {
  bankStock,
  buildingsAt,
  citiesInGroup,
  FACTORY_LEVEL,
  getTile,
  HOTEL_LEVEL,
  isOwnable,
  JAIL_FINE,
  JAIL_TILE_ID,
  OWNABLE_TILES,
  ownsFullSet,
  START_SALARY,
  TIER_PLURAL,
  type GameState,
  type OwnableTile,
  type Tile,
  unmortgageCost,
} from '@byabsayi/shared';
import { rupees } from './theme';

/** The buildings at a level in words, such as "2 houses" or "factory". Empty for an empty site. */
export function buildingsText(level: number): string {
  const { tier, count } = buildingsAt(level);
  if (count === 0) return '';
  return tier !== 'house' ? tier : `${count} ${count === 1 ? tier : TIER_PLURAL[tier]}`;
}

export interface RentTier {
  label: string;
  /** Rupees, or for utilities the number the dice total is multiplied by. */
  value: number;
  text: string;
  /** What a visitor pays right now. */
  current: boolean;
}

const ownedOfType = (state: GameState, ownerId: string, type: Tile['type']): number =>
  OWNABLE_TILES.filter((tile) => tile.type === type && state.properties[tile.id]?.ownerId === ownerId).length;

/** The rent table of a deed, marking the row that applies now. Nothing is marked while no rent is due. */
export function rentTiers(state: GameState, tile: OwnableTile): RentTier[] {
  const property = state.properties[tile.id];
  const ownerId = property?.mortgaged ? null : (property?.ownerId ?? null);
  const tier = (label: string, value: number, current: boolean): RentTier => ({
    label,
    value,
    text: rupees(value),
    current: ownerId !== null && current,
  });

  switch (tile.type) {
    case 'CITY': {
      const buildingLevel = property?.buildingLevel ?? 0;
      const fullSet = ownerId !== null && ownsFullSet(state.properties, ownerId, tile.group);
      const [base, ...built] = tile.rent;
      return [
        tier('Rent', base, buildingLevel === 0 && !fullSet),
        tier('With the full colour set', base * 2, buildingLevel === 0 && fullSet),
        ...built.map((rent, i) =>
          tier(`With ${i + 1 >= FACTORY_LEVEL ? 'a ' : ''}${buildingsText(i + 1)}`, rent, buildingLevel === i + 1),
        ),
      ];
    }
    case 'RAILWAY': {
      const owned = ownerId === null ? 0 : ownedOfType(state, ownerId, 'RAILWAY');
      return tile.rent.map((rent, i) => tier(`${i + 1} ${i === 0 ? 'railway' : 'railways'} owned`, rent, owned === i + 1));
    }
    case 'AIRPORT':
      return [tier('Landing fee', tile.rent, true)];
    case 'UTILITY': {
      const owned = ownerId === null ? 0 : ownedOfType(state, ownerId, 'UTILITY');
      return tile.diceMultiplier.map((times, i) => ({
        ...tier(i === 0 ? 'One utility owned' : 'Both utilities owned', times, owned === i + 1),
        text: `${times} × dice`,
      }));
    }
  }
}

/** What it takes to lift a mortgage: the cost, when it can be done, and any cash still missing. */
function redeemHint(state: GameState, playerId: string, tile: OwnableTile): string {
  const cost = unmortgageCost(tile.mortgageValue);
  const missing = cost - (state.players.find((p) => p.id === playerId)?.cash ?? 0);
  const isTime = state.currentPlayerId === playerId && state.phase === 'MANAGE_PROPERTIES';
  const when = isTime ? 'now, before you end your turn' : 'on your own turn, after moving and before End turn';
  return `You can redeem this for ${rupees(cost)} ${when}.${missing > 0 ? ` You need ${rupees(missing)} more.` : ''}`;
}

/** Why the deed's buttons are unavailable, in one line, or null when there is nothing to explain. */
export function deedHint(state: GameState, playerId: string, tile: OwnableTile): string | null {
  const property = state.properties[tile.id];
  if (state.phase === 'GAME_OVER' || property?.ownerId !== playerId) return null;
  // First, because nothing else can be done with the deed until then.
  if (property.mortgaged) return redeemHint(state, playerId, tile);
  if (state.pending?.type === 'DEBT_RESOLUTION') {
    return state.pending.debts[0]?.debtorId === playerId
      ? 'Sell or mortgage to raise cash for what you owe.'
      : 'Another player is settling a debt.';
  }
  if (state.currentPlayerId !== playerId || state.phase !== 'MANAGE_PROPERTIES') {
    return 'You can manage deeds on your turn, after your move.';
  }
  if (tile.type !== 'CITY') return null;
  const set = citiesInGroup(tile.group).flatMap((city) => state.properties[city.id] ?? []);
  if (!ownsFullSet(state.properties, playerId, tile.group)) return `Own all ${set.length} cities of this colour to build.`;
  if (set.some((p) => p.mortgaged)) return 'Redeem every mortgage in this set to build.';
  if (property.buildingLevel < HOTEL_LEVEL && set.every((p) => p.buildingLevel >= property.buildingLevel)) {
    const { tier } = buildingsAt(property.buildingLevel + 1);
    if (bankStock(state.properties)[tier] === 0) return `The bank has no ${TIER_PLURAL[tier]} left. You can build once one is returned.`;
  }
  if (set.some((p) => p.buildingLevel !== property.buildingLevel)) return 'Build and sell evenly across the set.';
  if (property.buildingLevel > 0) return 'Sell every building in this set before mortgaging.';
  return null;
}

export function describeSpecial(tile: Tile): string {
  if (isOwnable(tile)) return '';
  switch (tile.type) {
    case 'START':
      return `Collect ${rupees(START_SALARY)} each time you pass or land here.`;
    case 'JAIL':
      return `Just resting, unless you were sent here. To leave jail, roll doubles, pay ${rupees(JAIL_FINE)} or use a jail-free card.`;
    case 'CLUB':
      return 'Put your feet up. Nothing happens here.';
    case 'GO_TO_JAIL':
      return `Go directly to ${getTile(JAIL_TILE_ID).name}, without passing Start.`;
    case 'CHANCE':
      return 'Draw a Chance card and do what it says.';
    case 'COMMUNITY_CHEST':
      return 'Draw a Community Chest card and do what it says.';
    case 'TAX':
      return `Pay ${rupees(tile.amount)} to the bank.`;
  }
}
