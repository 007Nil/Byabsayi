import {
  buildingsAt,
  buildProblem,
  citiesInGroup,
  getTile,
  isOwnable,
  OWNABLE_TILES,
  saleValue,
  tierCost,
  unmortgageCost,
  type CityTile,
  type OwnableTile,
  type Player,
  type PropertyState,
} from '@byabsayi/shared';
import { emit, getProperty, log, rupees, transfer, type Ctx } from './context.js';
import { RuleError, type EngineState } from './types.js';

const setOf = (state: EngineState, city: CityTile): PropertyState[] =>
  citiesInGroup(city.group).map((tile) => getProperty(state, tile.id));

function ownedTile(state: EngineState, player: Player, tileId: number): { tile: OwnableTile; property: PropertyState } {
  const property = getProperty(state, tileId);
  const tile = getTile(tileId);
  if (!isOwnable(tile)) throw new RuleError('INVALID_TILE', 'That tile cannot be owned.');
  if (property.ownerId !== player.id) throw new RuleError('NOT_OWNER', `You do not own ${tile.name}.`);
  return { tile, property };
}

function ownedCity(state: EngineState, player: Player, tileId: number): { tile: CityTile; property: PropertyState } {
  const { tile, property } = ownedTile(state, player, tileId);
  if (tile.type !== 'CITY') throw new RuleError('INVALID_TILE', 'Only cities can have buildings.');
  return { tile, property };
}

export function build(ctx: Ctx, player: Player, tileId: number): void {
  const problem = buildProblem(ctx.state, player.id, tileId);
  if (problem) throw new RuleError(problem.code, problem.message);
  const { tile, property } = ownedCity(ctx.state, player, tileId);
  const level = property.buildingLevel + 1;
  transfer(ctx, player.id, 'BANK', tierCost(tile.group, level), 'BUILD', tileId);
  property.buildingLevel = level;
  emit(ctx, { type: 'BUILDING_CHANGED', playerId: player.id, tileId, buildingLevel: level });
  log(ctx, `${player.name} built a ${buildingsAt(level).tier} in ${tile.name}.`);
}

export function sellBuilding(ctx: Ctx, player: Player, tileId: number): void {
  const { tile, property } = ownedCity(ctx.state, player, tileId);
  if (property.buildingLevel === 0) throw new RuleError('NOT_ALLOWED', `${tile.name} has no buildings.`);
  if (setOf(ctx.state, tile).some((p) => p.buildingLevel > property.buildingLevel)) {
    throw new RuleError('NOT_ALLOWED', 'Sell evenly across the set.');
  }
  const { tier } = buildingsAt(property.buildingLevel);
  const refund = saleValue(tile.group, property.buildingLevel);
  property.buildingLevel -= 1;
  transfer(ctx, 'BANK', player.id, refund, 'SELL_BUILDING', tileId);
  emit(ctx, { type: 'BUILDING_CHANGED', playerId: player.id, tileId, buildingLevel: property.buildingLevel });
  log(ctx, `${player.name} sold a ${tier} in ${tile.name} for ${rupees(refund)}.`);
}

const setHasBuildings = (state: EngineState, tile: OwnableTile): boolean =>
  tile.type === 'CITY' && setOf(state, tile).some((p) => p.buildingLevel > 0);

export function mortgage(ctx: Ctx, player: Player, tileId: number): void {
  const { tile, property } = ownedTile(ctx.state, player, tileId);
  if (property.mortgaged) throw new RuleError('NOT_ALLOWED', `${tile.name} is already mortgaged.`);
  if (setHasBuildings(ctx.state, tile)) throw new RuleError('NOT_ALLOWED', 'Sell every building in this set first.');
  property.mortgaged = true;
  transfer(ctx, 'BANK', player.id, tile.mortgageValue, 'MORTGAGE', tileId);
  emit(ctx, { type: 'MORTGAGE_CHANGED', playerId: player.id, tileId, mortgaged: true });
  log(ctx, `${player.name} mortgaged ${tile.name} for ${rupees(tile.mortgageValue)}.`);
}

export function unmortgage(ctx: Ctx, player: Player, tileId: number): void {
  const { tile, property } = ownedTile(ctx.state, player, tileId);
  if (!property.mortgaged) throw new RuleError('NOT_ALLOWED', `${tile.name} is not mortgaged.`);
  const cost = unmortgageCost(tile.mortgageValue);
  transfer(ctx, player.id, 'BANK', cost, 'UNMORTGAGE', tileId);
  property.mortgaged = false;
  emit(ctx, { type: 'MORTGAGE_CHANGED', playerId: player.id, tileId, mortgaged: false });
  log(ctx, `${player.name} redeemed ${tile.name} for ${rupees(cost)}.`);
}

/** Raises cash for a player who timed out: cheapest mortgages first, then buildings. Stops once `target` is met. */
export function autoLiquidate(ctx: Ctx, player: Player, target: number): void {
  const { state } = ctx;
  while (player.cash < target) {
    const owned = OWNABLE_TILES.filter((tile) => getProperty(state, tile.id).ownerId === player.id);
    const toMortgage = owned
      .filter((tile) => !getProperty(state, tile.id).mortgaged && !setHasBuildings(state, tile))
      .sort((a, b) => a.mortgageValue - b.mortgageValue)[0];
    if (toMortgage) {
      mortgage(ctx, player, toMortgage.id);
      continue;
    }
    // The tallest building anywhere is always legal to sell under the even-selling rule.
    const toSell = owned
      .filter((tile) => getProperty(state, tile.id).buildingLevel > 0)
      .sort((a, b) => getProperty(state, b.id).buildingLevel - getProperty(state, a.id).buildingLevel)[0];
    if (!toSell) return;
    sellBuilding(ctx, player, toSell.id);
  }
}
