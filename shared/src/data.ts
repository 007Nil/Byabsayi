import boardJson from './data/boardData.json' with { type: 'json' };
import chanceJson from './data/chance.json' with { type: 'json' };
import colorGroupsJson from './data/colorGroups.json' with { type: 'json' };
import communityChestJson from './data/communityChest.json' with { type: 'json' };
import type { CityGroup, CityTile, OwnableTile, Tile, TierCosts } from './types/board.js';
import type { Card, DeckName } from './types/cards.js';
import { parseBoard, parseColorGroups, parseDeck } from './validate.js';

export const BOARD: readonly Tile[] = parseBoard(boardJson);

/** Building costs by colour group. Which cities a group has comes from the board: see `citiesInGroup`. */
export const COLOR_GROUPS: Readonly<Record<CityGroup, TierCosts>> = parseColorGroups(colorGroupsJson);

export const DECKS: Readonly<Record<DeckName, readonly Card[]>> = {
  CHANCE: parseDeck(chanceJson, 'CHANCE', [...BOARD]),
  COMMUNITY_CHEST: parseDeck(communityChestJson, 'COMMUNITY_CHEST', [...BOARD]),
};

const CARDS_BY_ID = new Map([...DECKS.CHANCE, ...DECKS.COMMUNITY_CHEST].map((card) => [card.id, card]));

export function isOwnable(tile: Tile): tile is OwnableTile {
  return 'price' in tile;
}

export const OWNABLE_TILES: readonly OwnableTile[] = BOARD.filter(isOwnable);

export function getTile(tileId: number): Tile {
  const tile = BOARD[tileId];
  if (!tile) throw new RangeError(`No tile ${tileId}`);
  return tile;
}

export function getCard(cardId: string): Card {
  const card = CARDS_BY_ID.get(cardId);
  if (!card) throw new RangeError(`No card ${cardId}`);
  return card;
}

export function citiesInGroup(group: CityGroup): CityTile[] {
  return BOARD.filter((tile): tile is CityTile => tile.type === 'CITY' && tile.group === group);
}
