import { bankStock, citiesInGroup, OWNABLE_TILES, TIER_PLURAL, type CityGroup, type GameState, type OwnableTile, type Player } from '@byabsayi/shared';

export interface Holder {
  player: Player;
  count: number;
}

export interface DeedGroup {
  label: string;
  tiles: readonly OwnableTile[];
  unsold: OwnableTile[];
  /** Who has the others, in seat order. */
  holders: Holder[];
}

const ofType = (type: OwnableTile['type']): OwnableTile[] => OWNABLE_TILES.filter((tile) => tile.type === type);
const CITY_GROUPS: readonly CityGroup[] = ['brown', 'sky', 'pink', 'orange', 'red', 'blue'];

/** Every deed in the game, in the order the list shows them. */
const GROUPS: readonly Pick<DeedGroup, 'label' | 'tiles'>[] = [
  ...CITY_GROUPS.map((group) => ({ label: group[0]!.toUpperCase() + group.slice(1), tiles: citiesInGroup(group) })),
  { label: 'Railways', tiles: ofType('RAILWAY') },
  { label: 'Airport', tiles: ofType('AIRPORT') },
  { label: 'Utilities', tiles: ofType('UTILITY') },
];

type Ownership = Pick<GameState, 'properties' | 'players'>;

const ownerOf = ({ properties }: Pick<GameState, 'properties'>, tile: OwnableTile): string | null => properties[tile.id]?.ownerId ?? null;

export const unsoldCount = (game: Pick<GameState, 'properties'>): number => OWNABLE_TILES.filter((tile) => ownerOf(game, tile) === null).length;

export function deedGroups(game: Ownership): DeedGroup[] {
  return GROUPS.map(({ label, tiles }) => ({
    label,
    tiles,
    unsold: tiles.filter((tile) => ownerOf(game, tile) === null),
    holders: game.players
      .map((player) => ({ player, count: tiles.filter((tile) => ownerOf(game, tile) === player.id).length }))
      .filter(({ count }) => count > 0),
  }));
}

/** Whoever would have a whole set with this unsold city, because they own every other city of its colour. */
export function setCompletedBy(game: Ownership, tile: OwnableTile): Player | null {
  if (tile.type !== 'CITY') return null;
  const [first, ...rest] = citiesInGroup(tile.group)
    .filter((city) => city.id !== tile.id)
    .map((city) => ownerOf(game, city));
  if (!first || rest.some((ownerId) => ownerId !== first)) return null;
  return game.players.find((p) => p.id === first) ?? null;
}

/** The one thing worth knowing about an unsold deed right now, or null. */
export function unsoldNote(game: GameState, meId: string, tile: OwnableTile, animating: boolean): string | null {
  const { pending } = game;
  // Until the token arrives, these would give away where it is going.
  if (!animating) {
    if (pending?.type === 'AUCTION' && pending.auction.tileId === tile.id) return 'In auction now';
    if (pending?.type === 'BUY_OR_AUCTION' && pending.tileId === tile.id) {
      if (game.currentPlayerId === meId) return 'You are deciding';
      const buyer = game.players.find((p) => p.id === game.currentPlayerId);
      if (buyer) return `${buyer.name} is deciding`;
    }
  }
  const collector = setCompletedBy(game, tile);
  if (!collector) return null;
  return collector.id === meId ? 'Completes your set' : `Completes ${collector.name}’s set`;
}

/** Such as "24 houses, 1 factory and 10 hotels". */
export function stockText(game: Pick<GameState, 'properties'>): string {
  const stock = bankStock(game.properties);
  const part = (tier: keyof typeof stock): string => `${stock[tier]} ${stock[tier] === 1 ? tier : TIER_PLURAL[tier]}`;
  return `${part('house')}, ${part('factory')} and ${part('hotel')}`;
}
