import { endVoters, type EndVote, type Player } from '@byabsayi/shared';
import { activePlayers, emit, log, type Ctx } from './context.js';
import { endByWealth } from './gameOver.js';
import { RuleError, type EngineState } from './types.js';

/** The vote that is open or already agreed, if this player may take part in it. */
function requireVoter(ctx: Ctx, player: Player): EndVote | null {
  const { state } = ctx;
  if (state.phase === 'LOBBY' || state.phase === 'GAME_OVER') throw new RuleError('WRONG_PHASE', 'There is no game to end.');
  if (!endVoters(state, ctx.now).includes(player)) throw new RuleError('NOT_ALLOWED', 'Only people who are still in the game can end it.');
  if (state.endVote?.isAgreed) throw new RuleError('NOT_ALLOWED', 'Everyone has already agreed to end the game.');
  return state.endVote;
}

/** About one round: how long a request stays open, and how long the same player has to wait before the next. */
const isRoundSince = (state: EngineState, turn: number): boolean => state.turn >= turn + activePlayers(state).length;

export function proposeEnd(ctx: Ctx, player: Player): void {
  const { state } = ctx;
  const vote = requireVoter(ctx, player);
  if (vote) return agree(ctx, player, vote);

  const asked = state.secret.endAsked[player.id];
  // Somebody with nobody left to ask bothers no one.
  if (asked !== undefined && !isRoundSince(state, asked) && endVoters(state, ctx.now).length > 1) {
    throw new RuleError('NOT_ALLOWED', 'You asked a short while ago. Wait about one round before you ask again.');
  }
  state.secret.endAsked[player.id] = state.turn;
  state.endVote = { byId: player.id, turn: state.turn, agreedIds: [player.id], isAgreed: false };
  emit(ctx, { type: 'END_PROPOSED', playerId: player.id });
  log(ctx, `${player.name} asked to end the game.`);
}

export function answerEnd(ctx: Ctx, player: Player, agrees: boolean): void {
  const vote = requireVoter(ctx, player);
  if (!vote) throw new RuleError('WRONG_PHASE', 'Nobody is asking to end the game now.');
  if (agrees) return agree(ctx, player, vote);
  ctx.state.endVote = null;
  emit(ctx, { type: 'END_ANSWERED', playerId: player.id, agree: false });
  log(ctx, `${player.name} wants to keep playing.`);
}

function agree(ctx: Ctx, player: Player, vote: EndVote): void {
  if (vote.agreedIds.includes(player.id)) throw new RuleError('NOT_ALLOWED', 'You have already agreed to end the game.');
  vote.agreedIds.push(player.id);
  emit(ctx, { type: 'END_ANSWERED', playerId: player.id, agree: true });
  log(ctx, `${player.name} agreed to end the game.`);
}

/** Nothing is moving, owed or up for auction. A deed that could still be bought stays unsold. */
const isSettled = ({ phase, pending }: EngineState): boolean =>
  phase === 'ROLL_DICE' || phase === 'MANAGE_PROPERTIES' || pending?.type === 'BUY_OR_AUCTION';

/**
 * Runs after every action, because leaving, going bankrupt or staying away can also leave only players who
 * agreed. While the clock is stopped the grace periods have not been moved forward yet: everyone would seem
 * to be gone for good, and the first to return could end the game alone. So it waits for `pauseOrResume`.
 */
export function settleEndVote(ctx: Ctx): void {
  const { state } = ctx;
  const vote = state.endVote;
  if (!vote || state.phase === 'GAME_OVER' || state.secret.pausedAt !== null) return;

  const voters = endVoters(state, ctx.now);
  vote.isAgreed ||= voters.length > 0 && voters.every((p) => vote.agreedIds.includes(p.id));
  if (vote.isAgreed) {
    if (isSettled(state)) endByWealth(ctx, 'The game was ended by agreement.');
  } else if (voters.length === 0 || isRoundSince(state, vote.turn)) {
    state.endVote = null;
    emit(ctx, { type: 'END_LAPSED' });
    log(ctx, 'The request to end the game lapsed.');
  }
}
