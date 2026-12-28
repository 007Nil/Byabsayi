import { buildingsValue, OWNABLE_TILES, type PartyId, type Player } from '@byabsayi/shared';
import {
  activePlayers,
  emit,
  getPlayer,
  getProperty,
  log,
  returnJailCard,
  transfer,
  transferJailCards,
  type Ctx,
} from './context.js';

/**
 * Removes a player from play and hands their assets to the creditor. Returns true if that ended
 * the game. The caller must then repair the pending action and the turn.
 */
export function eliminatePlayer(ctx: Ctx, player: Player, creditorId: PartyId): boolean {
  const { state } = ctx;
  const creditor = creditorId === 'BANK' ? null : getPlayer(state, creditorId);

  for (const tile of OWNABLE_TILES) {
    const property = getProperty(state, tile.id);
    if (property.ownerId !== player.id) continue;
    if (tile.type === 'CITY' && property.buildingLevel > 0) {
      transfer(ctx, 'BANK', player.id, buildingsValue(tile.group, property.buildingLevel), 'SELL_BUILDING', tile.id);
      property.buildingLevel = 0;
    }
    property.ownerId = creditor?.id ?? null;
    if (!creditor) property.mortgaged = false;
  }
  transfer(ctx, player.id, creditorId, player.cash, 'BANKRUPTCY');
  if (creditor) transferJailCards(ctx, player, creditor);
  else while (player.jailFreeCards > 0) returnJailCard(ctx, player);

  player.place = activePlayers(state).length;
  player.bankrupt = true;
  player.jail = { inJail: false, attempts: 0 };
  emit(ctx, { type: 'PLAYER_BANKRUPT', playerId: player.id, creditorId });
  log(ctx, `${player.name} is out of the game. Assets go to ${creditor?.name ?? 'the bank'}.`);

  const [winner, ...others] = activePlayers(state);
  if (!winner || others.length > 0) return false;
  state.phase = 'GAME_OVER';
  state.pending = null;
  state.winnerId = winner.id;
  winner.place = 1;
  emit(ctx, { type: 'GAME_OVER', winnerId: winner.id });
  log(ctx, `${winner.name} wins the game!`);
  return true;
}

