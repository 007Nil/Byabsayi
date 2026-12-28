import type { Player } from '@byabsayi/shared';
import { beginStep, currentPlayer, emit, log, type Ctx } from './context.js';

function beginRoll(ctx: Ctx): void {
  beginStep(ctx, 'ROLL_DICE', null, ctx.durations.decisionMs);
}

export function beginTurn(ctx: Ctx, player: Player): void {
  ctx.state.turn += 1;
  ctx.state.currentPlayerId = player.id;
  ctx.state.dice = null;
  ctx.state.doublesCount = 0;
  emit(ctx, { type: 'TURN_STARTED', playerId: player.id });
  beginRoll(ctx);
}

/** Passes the dice to the next player still in the game. */
export function advanceTurn(ctx: Ctx): void {
  const { players, currentPlayerId } = ctx.state;
  const seat = players.findIndex((p) => p.id === currentPlayerId);
  for (let offset = 1; offset <= players.length; offset++) {
    const next = players[(seat + offset) % players.length];
    if (next && !next.bankrupt) return beginTurn(ctx, next);
  }
  throw new Error('No player left to take a turn');
}

/** Ends the turn, or grants the extra roll that doubles earned. */
export function endTurn(ctx: Ctx): void {
  const player = currentPlayer(ctx.state);
  if (ctx.state.doublesCount > 0 && !player.jail.inJail) {
    emit(ctx, { type: 'EXTRA_ROLL', playerId: player.id });
    log(ctx, `${player.name} rolled doubles and goes again.`);
    beginRoll(ctx);
  } else {
    advanceTurn(ctx);
  }
}

/** Called once a tile, auction or debt is fully resolved. */
export function finishTileAction(ctx: Ctx): void {
  if (currentPlayer(ctx.state).bankrupt) advanceTurn(ctx);
  else beginStep(ctx, 'MANAGE_PROPERTIES', null, ctx.durations.decisionMs);
}
