import type { GameState } from '@byabsayi/shared';
import { canStillBid } from './decide.js';

export interface BotTask {
  /** The same while the bots are thinking about the same thing, so unrelated updates do not restart them. */
  key: string;
  /** Any of these may act next. */
  botIds: string[];
  /** The bot has made an offer and is only waiting for the answer. */
  awaitingAnswer: boolean;
}

/** Which bots are expected to do something now, or null if it is up to people or the clock. */
export function botTask(state: GameState): BotTask | null {
  // No deadline means that the game is paused, or over with nothing left to wait for.
  if (!state.deadline || state.phase === 'LOBBY' || state.phase === 'MOVING' || state.phase === 'GAME_OVER') return null;
  const bots = state.players.filter((p) => p.isBot && !p.bankrupt).map((p) => p.id);
  const task = (topic: string, botIds: string[], awaitingAnswer = false): BotTask | null =>
    botIds.length > 0 ? { key: `${state.turn}:${state.phase}:${topic}`, botIds, awaitingAnswer } : null;

  const { pending } = state;
  switch (pending?.type) {
    case 'CARD':
      return null;
    case 'AUCTION': {
      const { auction } = pending;
      return task(`auction:${auction.tileId}:${auction.highBid}`, bots.filter((id) => canStillBid(auction, id)));
    }
    case 'DEBT_RESOLUTION': {
      const debt = pending.debts[0];
      return task(`debt:${debt?.amount}`, bots.filter((id) => id === debt?.debtorId));
    }
  }
  const offer = state.phase === 'MANAGE_PROPERTIES' && state.trades.find((trade) => bots.includes(trade.toId));
  if (offer) return task(offer.id, [offer.toId]);
  const own = state.trades.find((trade) => trade.fromId === state.currentPlayerId);
  return task(own ? `await:${own.id}` : 'turn', bots.filter((id) => id === state.currentPlayerId), own !== undefined);
}
