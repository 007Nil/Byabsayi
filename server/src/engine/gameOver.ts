import { richestFirst, wealthOf, type Player } from '@byabsayi/shared';
import { emit, log, rupees, type Ctx } from './context.js';

function finish(ctx: Ctx, winner: Player): void {
  const { state } = ctx;
  state.phase = 'GAME_OVER';
  state.pending = null;
  state.winnerId = winner.id;
  winner.place = 1;
  emit(ctx, { type: 'GAME_OVER', winnerId: winner.id });
}

/** Everybody else is out. */
export function endWithLastPlayer(ctx: Ctx, winner: Player): void {
  finish(ctx, winner);
  log(ctx, `${winner.name} wins the game!`);
}

/**
 * The last round is over. Turns end only once every debt and auction is settled, and open offers lapse
 * with the turn, so cash, deeds and buildings are all there is to count.
 */
export function endByWealth(ctx: Ctx): void {
  const ranking = richestFirst(ctx.state);
  const [winner] = ranking;
  if (!winner) throw new Error('No player left to win');
  ranking.forEach((player, i) => void (player.place = i + 1));
  finish(ctx, winner);
  log(ctx, `${ctx.state.round} rounds are over. ${winner.name} wins with ${rupees(wealthOf(ctx.state, winner.id).total)}!`);
}
