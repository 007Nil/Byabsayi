import { citiesInGroup, getTile, ownsFullSet, type CityGroup, type GameState, type Player, type TradeSide } from '@byabsayi/shared';

/** Who this player could make an offer to now. Bots end their turns too fast to be offered anything during them. */
export function tradePartners(game: GameState, me: Player): Player[] {
  if (game.phase !== 'MANAGE_PROPERTIES' || me.bankrupt) return [];
  const others = game.players.filter((p) => p.id !== me.id && !p.bankrupt);
  return game.currentPlayerId === me.id ? others : others.filter((p) => p.id === game.currentPlayerId && !p.isBot);
}

export interface SetChange {
  playerId: string;
  group: CityGroup;
  kind: 'completes' | 'breaks';
}

/** Colour sets that a swap would complete or break up, for either side. */
export function setChanges(game: GameState, aId: string, bId: string, fromA: TradeSide, fromB: TradeSide): SetChange[] {
  const after = { ...game.properties };
  for (const [side, ownerId] of [[fromA, bId], [fromB, aId]] as const) {
    for (const id of side.tileIds) {
      const property = after[id];
      if (property) after[id] = { ...property, ownerId };
    }
  }
  const groups = new Set(
    [...fromA.tileIds, ...fromB.tileIds].flatMap((id) => {
      const tile = getTile(id);
      return tile.type === 'CITY' ? [tile.group] : [];
    }),
  );
  return [...groups].flatMap((group) =>
    [aId, bId].flatMap((playerId): SetChange[] => {
      const had = ownsFullSet(game.properties, playerId, group);
      const has = ownsFullSet(after, playerId, group);
      return had === has ? [] : [{ playerId, group, kind: has ? 'completes' : 'breaks' }];
    }),
  );
}

/** How many cities of a tile's colour a player holds, such as "2 of 3", or null for other deeds. */
export function setProgress(game: GameState, playerId: string, tileId: number): string | null {
  const tile = getTile(tileId);
  if (tile.type !== 'CITY') return null;
  const set = citiesInGroup(tile.group);
  return `${set.filter((city) => game.properties[city.id]?.ownerId === playerId).length} of ${set.length}`;
}
