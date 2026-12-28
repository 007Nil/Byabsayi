import {
  buildingsAt,
  DECKS,
  getCard,
  type Card,
  type Debt,
  type DeckName,
  type Player,
} from '@byabsayi/shared';
import { activePlayers, beginStep, emit, giveJailCard, log, transfer, type Ctx } from './context.js';
import { charge } from './debt.js';
import { sendToJail } from './jail.js';
import { startMove, stepsForwardTo } from './movement.js';
import { finishTileAction } from './turn.js';
import type { Rng } from './types.js';

export function shuffledDeck(deck: DeckName, rng: Rng): string[] {
  const ids = DECKS[deck].map((card) => card.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
  }
  return ids;
}

/** Shows the next card. It goes to the bottom of the deck now, so it can never be lost if the player leaves. */
export function drawCard(ctx: Ctx, player: Player, deckName: DeckName): void {
  const deck = ctx.state.secret.decks[deckName];
  const cardId = deck.shift();
  if (cardId === undefined) return finishTileAction(ctx);
  deck.push(cardId);
  const card = getCard(cardId);
  beginStep(ctx, 'ACTION_REQUIRED', { type: 'CARD', card }, ctx.durations.cardMs);
  emit(ctx, { type: 'CARD_DRAWN', playerId: player.id, card });
  log(ctx, `${player.name} drew: ${card.text}`);
}

export function applyCard(ctx: Ctx, player: Player, card: Card): void {
  const { effect } = card;
  switch (effect.type) {
    case 'MONEY':
      if (effect.amount > 0) {
        transfer(ctx, 'BANK', player.id, effect.amount, 'CARD');
        return finishTileAction(ctx);
      }
      return charge(ctx, [cardDebt(player.id, 'BANK', -effect.amount)], { kind: 'MANAGE' });

    case 'MONEY_EACH_PLAYER': {
      const others = activePlayers(ctx.state).filter((p) => p.id !== player.id);
      const debts = others.map((other) =>
        effect.amount > 0
          ? cardDebt(other.id, player.id, effect.amount)
          : cardDebt(player.id, other.id, -effect.amount),
      );
      return charge(ctx, debts, { kind: 'MANAGE' });
    }

    case 'MOVE_TO':
      return startMove(ctx, player, stepsForwardTo(player.position, effect.tileId));

    case 'MOVE_BY':
      return startMove(ctx, player, effect.steps);

    case 'GO_TO_JAIL':
      sendToJail(ctx, player);
      return finishTileAction(ctx);

    case 'JAIL_FREE':
      giveJailCard(ctx, player, card.id);
      emit(ctx, { type: 'JAIL_CARD_GAINED', playerId: player.id });
      return finishTileAction(ctx);

    case 'REPAIRS': {
      const costs = { house: effect.perHouse, factory: effect.perFactory, hotel: effect.perHotel };
      let amount = 0;
      for (const property of Object.values(ctx.state.properties)) {
        if (property.ownerId !== player.id) continue;
        const { tier, count } = buildingsAt(property.buildingLevel);
        amount += count * costs[tier];
      }
      return charge(ctx, amount > 0 ? [cardDebt(player.id, 'BANK', amount)] : [], { kind: 'MANAGE' });
    }
  }
}

function cardDebt(debtorId: string, creditorId: string, amount: number): Debt {
  return { debtorId, creditorId, amount, reason: 'CARD' };
}
