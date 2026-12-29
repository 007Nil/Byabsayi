import type { Deadline, DeadlineKind } from '@byabsayi/shared';
import { currentPlayer, getPlayer } from './context.js';
import { activeDebt } from './debt.js';
import type { EngineState } from './types.js';

/**
 * Derives the one deadline the room must enforce. Its id changes only when the step or its expiry
 * does, so a timeout for an earlier step is recognisably stale while unrelated updates are not.
 */
export function deriveDeadline(state: EngineState): Deadline | null {
  const make = (kind: DeadlineKind, at: number): Deadline => ({ id: `${state.secret.stepSeq}:${at}`, kind, at });

  if (state.secret.pausedAt !== null) return null;
  if (state.phase === 'GAME_OVER') {
    // Only the host can start the next game, so the others must not wait for one who is gone.
    const hostGraceEnds = state.players.find((p) => p.isHost)?.graceEndsAt ?? null;
    const canPass = state.players.some((p) => !p.isBot && !p.isHost && p.connected);
    return hostGraceEnds !== null && canPass ? make('LOBBY_GRACE', hostGraceEnds) : null;
  }
  if (state.phase === 'LOBBY') {
    const graceEnds = state.players.flatMap((p) => (p.graceEndsAt === null ? [] : [p.graceEndsAt]));
    return graceEnds.length > 0 ? make('LOBBY_GRACE', Math.min(...graceEnds)) : null;
  }
  if (state.phase === 'MOVING') return make('MOVE', state.secret.stepEndsAt);
  if (state.pending?.type === 'CARD') return make('CARD', state.secret.stepEndsAt);
  if (state.pending?.type === 'AUCTION') return make('AUCTION', state.pending.auction.endsAt);

  const debt = activeDebt(state);
  const actor = debt ? getPlayer(state, debt.debtorId) : currentPlayer(state);
  // stepEndsAt is untouched by connection changes, so refreshing the page never buys more time.
  return make('DECISION', actor.graceEndsAt ?? state.secret.stepEndsAt);
}
