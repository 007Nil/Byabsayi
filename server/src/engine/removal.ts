import type { Player } from '@byabsayi/shared';
import { emit, log, type Ctx } from './context.js';
import { activeDebt } from './debt.js';
import { cancelOffersOf } from './trade.js';
import { RuleError, type EngineState } from './types.js';

/** Left for good, as opposed to being away. They stay in the list of players once a game has started. */
const hasLeft = (player: Player): boolean => !player.connected && player.graceEndsAt === null;

/**
 * The host sends another person away. Someone still playing is replaced by a bot, which keeps their cash,
 * deeds, buildings and position, and whatever they were in the middle of: a turn, bids or a debt.
 */
export function removePlayer(ctx: Ctx, host: Player, targetId: string): void {
  const { state } = ctx;
  if (!host.isHost) throw new RuleError('NOT_HOST', 'Only the host can remove a player.');
  const target = state.players.find((p) => p.id === targetId);
  if (!target || hasLeft(target)) throw new RuleError('NOT_ALLOWED', 'That player has already left.');
  if (target === host) throw new RuleError('NOT_ALLOWED', 'You cannot remove yourself.');
  if (target.isBot) throw new RuleError('NOT_ALLOWED', 'That seat is a bot.');

  const takenOver = state.phase !== 'LOBBY' && state.phase !== 'GAME_OVER' && !target.bankrupt;
  if (state.phase === 'LOBBY') state.players = state.players.filter((p) => p !== target);
  else if (takenOver) takeOver(ctx, target);
  else Object.assign(target, { connected: false, graceEndsAt: null });
  emit(ctx, { type: 'PLAYER_REMOVED', playerId: target.id, takenOver });
  log(ctx, `${host.name} removed ${target.name}.${takenOver ? ' A bot plays on in that seat.' : ''}`);
}

function takeOver(ctx: Ctx, player: Player): void {
  // Whoever made or was to answer these is gone, and the bot has not agreed to anything.
  cancelOffersOf(ctx, player);
  // The time left may be all but used up, and a player who was away may have overrun it.
  if (mustDecide(ctx.state, player)) {
    const { secret } = ctx.state;
    secret.stepEndsAt = Math.max(secret.stepEndsAt, (secret.pausedAt ?? ctx.now) + ctx.durations.decisionMs);
  }
  Object.assign(player, { isBot: true, connected: true, graceEndsAt: null, skippedTurns: 0 });
}

/** Whether the game waits for this player alone. Auctions and automatic steps have clocks of their own. */
function mustDecide(state: EngineState, player: Player): boolean {
  if (state.phase === 'MOVING' || state.pending?.type === 'CARD' || state.pending?.type === 'AUCTION') return false;
  return (activeDebt(state)?.debtorId ?? state.currentPlayerId) === player.id;
}
