import { getTile, isOwnable, OWNABLE_TILES, ownsFullSet } from '@byabsayi/shared';
import type { EngineState } from './types.js';

type Properties = EngineState['properties'];

function countOwned(properties: Properties, ownerId: string, type: 'RAILWAY' | 'UTILITY'): number {
  return OWNABLE_TILES.filter((tile) => tile.type === type && properties[tile.id]?.ownerId === ownerId).length;
}

/** Rent due for landing on a tile. Zero when it is unowned, mortgaged or not rentable. */
export function calculateRent(properties: Properties, tileId: number, diceTotal: number): number {
  const tile = getTile(tileId);
  const property = properties[tileId];
  if (!isOwnable(tile) || !property?.ownerId || property.mortgaged) return 0;
  const { ownerId, buildingLevel } = property;

  switch (tile.type) {
    case 'CITY': {
      const rent = tile.rent[buildingLevel] ?? 0;
      return buildingLevel === 0 && ownsFullSet(properties, ownerId, tile.group) ? rent * 2 : rent;
    }
    case 'RAILWAY':
      return tile.rent[countOwned(properties, ownerId, 'RAILWAY') - 1] ?? 0;
    case 'AIRPORT':
      return tile.rent;
    case 'UTILITY':
      return diceTotal * (countOwned(properties, ownerId, 'UTILITY') === 2 ? tile.diceMultiplier[1] : tile.diceMultiplier[0]);
  }
}
