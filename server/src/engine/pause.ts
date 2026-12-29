import type { Ctx } from './context.js';
import type { EngineState } from './types.js';

/**
 * The clock runs for a connected human who is still playing. Once every human is out it also runs for
 * one who stayed to watch the bots finish, and once the game is over for anyone still in the room. A spectator never makes it run against players who are away.
 */
function clockShouldRun({ players, phase }: EngineState): boolean {
  const humans = players.filter((p) => !p.isBot);
  const active = phase === 'GAME_OVER' ? [] : humans.filter((p) => !p.bankrupt);
  return (active.length > 0 ? active : humans).some((p) => p.connected);
}

/**
 * Stops the clock while nobody it should run for is connected, so a shared outage cannot play the
 * game out by itself. On return every clock moves forward by the time lost: nobody gains or loses
 * thinking time, and players who are still away keep the grace period they had left.
 */
export function pauseOrResume(ctx: Ctx): void {
  const { state, now } = ctx;
  const { secret } = state;

  if (!clockShouldRun(state)) {
    secret.pausedAt ??= now;
    return;
  }
  if (secret.pausedAt === null) return;

  const lost = now - secret.pausedAt;
  secret.pausedAt = null;
  secret.stepEndsAt += lost;
  if (state.pending?.type === 'AUCTION') state.pending.auction.endsAt += lost;
  for (const player of state.players) {
    if (player.graceEndsAt !== null) player.graceEndsAt += lost;
  }
}
