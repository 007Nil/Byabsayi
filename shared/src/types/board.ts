export type CityGroup = 'brown' | 'sky' | 'pink' | 'orange' | 'red' | 'blue';

export type BuildingTier = 'house' | 'factory' | 'hotel';

/** What each kind of building costs in one colour group. */
export type TierCosts = Record<BuildingTier, number>;

/** Rent by building level: base, 1-3 houses, factory, hotel. */
export type CityRent = [number, number, number, number, number, number];

interface TileBase {
  id: number;
  name: string;
}

interface OwnableBase extends TileBase {
  price: number;
  mortgageValue: number;
}

export interface CityTile extends OwnableBase {
  type: 'CITY';
  group: CityGroup;
  rent: CityRent;
}

export interface RailwayTile extends OwnableBase {
  type: 'RAILWAY';
  /** Rent by number of railways the owner holds (index 0 = one railway). */
  rent: number[];
}

export interface AirportTile extends OwnableBase {
  type: 'AIRPORT';
  /** Flat rent; the airport does not count as a railway. */
  rent: number;
}

export interface UtilityTile extends OwnableBase {
  type: 'UTILITY';
  /** Dice-total multiplier when the owner holds one / both utilities. */
  diceMultiplier: [number, number];
}

export interface TaxTile extends TileBase {
  type: 'TAX';
  amount: number;
}

export interface SpecialTile extends TileBase {
  type: 'START' | 'JAIL' | 'CLUB' | 'GO_TO_JAIL' | 'CHANCE' | 'COMMUNITY_CHEST';
}

export type OwnableTile = CityTile | RailwayTile | AirportTile | UtilityTile;
export type Tile = OwnableTile | TaxTile | SpecialTile;
export type TileType = Tile['type'];
