import { endVoters, type GameState } from '@byabsayi/shared';

/** What one player is told about a vote to end the game early, and what they can still do about it. */
export interface EndVoteView {
  title: string;
  /** How many have agreed, or null if that no longer matters. */
  count: string | null;
  /** What has to happen next. */
  outlook: string;
  canAgree: boolean;
  /** Also for those who agreed, who may take it back. */
  canRefuse: boolean;
}

const AFTER = { AUCTION: 'after this auction', DEBT_RESOLUTION: 'once the debt is settled', CARD: 'after this move' } as const;

/** `now` is on the server's clock. */
export function endVoteView(game: GameState, myId: string, now: number): EndVoteView | null {
  const { endVote, pending } = game;
  if (!endVote || game.phase === 'GAME_OVER') return null;
  if (endVote.isAgreed) {
    const when = pending && pending.type !== 'BUY_OR_AUCTION' ? AFTER[pending.type] : 'after this move';
    return { title: 'Everyone agreed to end the game', count: null, outlook: `It ends ${when}.`, canAgree: false, canRefuse: false };
  }
  const voters = endVoters(game, now);
  const waiting = voters.filter((p) => !endVote.agreedIds.includes(p.id));
  const canAgree = waiting.some((p) => p.id === myId);
  const outlook = (): string => {
    if (canAgree) return 'If all do, the richest wins.';
    if (waiting.length > 0) return `Waiting for ${waiting.map((p) => p.name).join(', ')}.`;
    // Whoever is missing has been away for too long, which the server takes up with the next move.
    return voters.length > 0 ? 'The game ends with the next move.' : 'Waiting for the players to come back.';
  };
  const asker = game.players.find((p) => p.id === endVote.byId)?.name ?? 'A player';
  return {
    title: endVote.byId === myId ? 'You asked to end the game' : `${asker} asks to end the game`,
    count: voters.length > 0 ? `${voters.length - waiting.length} of ${voters.length} agreed.` : null,
    outlook: outlook(),
    canAgree,
    canRefuse: voters.some((p) => p.id === myId),
  };
}
