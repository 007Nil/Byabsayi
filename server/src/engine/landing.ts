import { getTile, type Debt, type Player } from '@byabsayi/shared';
import { beginStep, getProperty, type Ctx } from './context.js';
import { drawCard } from './cards.js';
import { charge } from './debt.js';
import { sendToJail } from './jail.js';
import { calculateRent } from './rent.js';
import { finishTileAction } from './turn.js';

/** Resolves the tile the current player has just arrived on. */
export function resolveLanding(ctx: Ctx, player: Player): void {
  const tile = getTile(player.position);
  switch (tile.type) {
    case 'START':
    case 'JAIL':
    case 'CLUB':
      return finishTileAction(ctx);

    case 'GO_TO_JAIL':
      sendToJail(ctx, player);
      return finishTileAction(ctx);

    case 'TAX':
      return charge(ctx, [{ debtorId: player.id, creditorId: 'BANK', amount: tile.amount, reason: 'TAX' }], {
        kind: 'MANAGE',
      });

    case 'CHANCE':
    case 'COMMUNITY_CHEST':
      return drawCard(ctx, player, tile.type);

    case 'CITY':
    case 'RAILWAY':
    case 'AIRPORT':
    case 'UTILITY': {
      const { ownerId } = getProperty(ctx.state, tile.id);
      if (ownerId === null) {
        const pending = { type: 'BUY_OR_AUCTION', tileId: tile.id } as const;
        return beginStep(ctx, 'ACTION_REQUIRED', pending, ctx.durations.decisionMs);
      }
      const [a, b] = ctx.state.dice ?? [0, 0];
      const rent = ownerId === player.id ? 0 : calculateRent(ctx.state.properties, tile.id, a + b);
      const debts: Debt[] = rent > 0 ? [{ debtorId: player.id, creditorId: ownerId, amount: rent, reason: 'RENT' }] : [];
      return charge(ctx, debts, { kind: 'MANAGE' });
    }
  }
}
