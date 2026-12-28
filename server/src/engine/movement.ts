import { BOARD_SIZE, getTile, START_SALARY, type Player } from '@byabsayi/shared';
import { beginStep, emit, log, rupees, transfer, type Ctx } from './context.js';

/**
 * Moves a player and starts the MOVING phase. The position is final immediately; the phase only
 * gives clients time to animate. Moving forward past or onto Start pays the salary.
 */
export function startMove(ctx: Ctx, player: Player, steps: number): void {
  const from = player.position;
  const to = (from + steps + BOARD_SIZE) % BOARD_SIZE;
  player.position = to;
  emit(ctx, { type: 'MOVED', playerId: player.id, from, to, steps });
  log(ctx, `${player.name} moved to ${getTile(to).name}.`);
  if (from + steps >= BOARD_SIZE) {
    transfer(ctx, 'BANK', player.id, START_SALARY, 'START_SALARY');
    log(ctx, `${player.name} collected ${rupees(START_SALARY)} from Start.`);
  }
  const { moveBaseMs, moveStepMs } = ctx.durations;
  beginStep(ctx, 'MOVING', null, moveBaseMs + Math.abs(steps) * moveStepMs);
}

export const stepsForwardTo = (from: number, to: number): number => (to - from + BOARD_SIZE) % BOARD_SIZE;
