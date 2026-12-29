import type { GameState } from '@byabsayi/shared';
import { bidBlocker } from './auction';

const NAME = 'Byabsayi';

/** The tab's title, which says when the player is needed while they look at something else. */
export function pageTitle(game: GameState | null, myId: string | null): string {
  const me = game?.players.find((p) => p.id === myId);
  if (!game || !me || game.phase === 'LOBBY' || game.phase === 'GAME_OVER') return NAME;
  const { pending } = game;
  if (pending?.type === 'AUCTION') return bidBlocker(pending.auction, me) ? NAME : `Auction - ${NAME}`;
  const actorId = pending?.type === 'DEBT_RESOLUTION' ? pending.debts[0]?.debtorId : game.currentPlayerId;
  return actorId === me.id ? `Your turn - ${NAME}` : NAME;
}
