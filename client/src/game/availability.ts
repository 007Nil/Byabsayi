import {
  buildProblem,
  citiesInGroup,
  getTile,
  isOwnable,
  unmortgageCost,
  type GameState,
} from '@byabsayi/shared';

export type DeedAction = 'build' | 'sellBuilding' | 'mortgage' | 'unmortgage';

/** Who may act now, and whether they are managing property or raising cash for a debt. */
function mode(state: GameState, playerId: string): 'manage' | 'debt' | null {
  if (state.pending?.type === 'DEBT_RESOLUTION') return state.pending.debts[0]?.debtorId === playerId ? 'debt' : null;
  return state.phase === 'MANAGE_PROPERTIES' && state.currentPlayerId === playerId ? 'manage' : null;
}

/**
 * Which deed actions to offer. Purely advisory: it only decides which buttons are enabled, and the
 * server checks every request again.
 */
export function deedActions(state: GameState, playerId: string, tileId: number): Set<DeedAction> {
  const allowed = new Set<DeedAction>();
  const tile = getTile(tileId);
  const property = state.properties[tileId];
  const cash = state.players.find((p) => p.id === playerId)?.cash ?? 0;
  const current = mode(state, playerId);
  if (!current || !isOwnable(tile) || property?.ownerId !== playerId) return allowed;

  const set = tile.type === 'CITY' ? citiesInGroup(tile.group).flatMap((city) => state.properties[city.id] ?? []) : [];
  if (!property.mortgaged && set.every((p) => p.buildingLevel === 0)) allowed.add('mortgage');
  if (property.buildingLevel > 0 && set.every((p) => p.buildingLevel <= property.buildingLevel)) allowed.add('sellBuilding');
  if (current !== 'manage') return allowed;

  if (property.mortgaged && cash >= unmortgageCost(tile.mortgageValue)) allowed.add('unmortgage');
  if (!buildProblem(state, playerId, tileId)) allowed.add('build');
  return allowed;
}
