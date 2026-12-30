import type { GameState, Player } from '@byabsayi/shared';
import { Flag } from 'lucide-react';
import { endVoteView } from '../../game/endVote';
import { send } from '../../net/client';
import { useStore } from '../../store';
import { useAction } from '../board/actions/useAction';
import { Button } from '../ui/Button';

/**
 * An open vote to end the game early. Like an offer it sits beside the board and never over it, because
 * play goes on meanwhile. `compact` puts it all in one row, for when there is little height to spare.
 */
export function EndVoteTray({ game, me, compact = false }: { game: GameState; me: Player; compact?: boolean }) {
  const { busy, run } = useAction();
  const offset = useStore((s) => s.clockOffset);
  const view = endVoteView(game, me.id, Date.now() + offset);
  if (!view) return null;

  const { title, count, outlook, canAgree, canRefuse } = view;
  const answer = (agree: boolean) => run(() => send('game:answerEnd', { agree }));
  // Only a question has two buttons, which would leave a row little room for anything else.
  const isTight = compact && canAgree;
  const inOneRow = compact || !canAgree;
  const button = isTight ? 'w-18 px-1!' : 'flex-1 px-2!';
  return (
    <section
      aria-label="Ending the game"
      className={`border-t-3 border-marigold bg-raised px-3 ${inOneRow ? `flex min-h-13 items-center gap-2 ${isTight ? 'py-0.5' : 'py-1'}` : 'space-y-2 py-2'}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {!isTight && <Flag size={18} className="flex-none text-marigold" aria-hidden />}
        <div className="min-w-0 flex-1 leading-tight">
          <h2 className={`font-bold ${inOneRow ? 'line-clamp-2' : 'truncate'} ${isTight ? 'text-sm leading-tight' : ''}`}>{title}</h2>
          <p role="status" className="tabular line-clamp-2 text-sm leading-tight text-soft">
            {[count, isTight ? null : outlook].filter(Boolean).join(' ')}
          </p>
        </div>
      </div>
      {canRefuse && (
        <div className="flex flex-none gap-2">
          {canAgree && (
            <Button variant="primary" className={button} disabled={busy} onClick={() => answer(true)}>
              End the game
            </Button>
          )}
          <Button className={button} disabled={busy} onClick={() => answer(false)}>
            Keep playing
          </Button>
        </div>
      )}
    </section>
  );
}
