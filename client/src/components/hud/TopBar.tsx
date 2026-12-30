import { endVoters, type GameState, type Player } from '@byabsayi/shared';
import { CircleQuestionMark, LogOut, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { goHome, leaveRoom, send } from '../../net/client';
import { toggleMuted, useStore } from '../../store';
import { HowToPlay } from '../help/HowToPlay';
import { IconButton } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';

export function TopBar({ game, me }: { game: GameState; me: Player }) {
  const muted = useStore((s) => s.muted);
  const [leaving, setLeaving] = useState(false);
  const [reading, setReading] = useState(false);
  const stillPlaying = game.phase !== 'GAME_OVER' && !me.bankrupt;

  return (
    <header className="flex h-11 flex-none items-center gap-1 px-2">
      {/* Narrow screens keep the room code and the buttons, and give up the rest. */}
      <h1 className="short:sr-only font-display text-2xl leading-none font-extrabold text-marigold">Byabsayi</h1>
      <div className="mr-auto ml-3 text-sm leading-tight whitespace-nowrap text-soft">
        <p>
          <span className="max-[22rem]:sr-only">Room </span>
          <span className="font-bold tracking-wider text-paper">{game.roomCode}</span>
        </p>
        <Round game={game} />
      </div>
      <IconButton label="How to play" onClick={() => setReading(true)}>
        <CircleQuestionMark size={20} aria-hidden />
      </IconButton>
      <IconButton label={muted ? 'Turn sound on' : 'Turn sound off'} onClick={toggleMuted}>
        {muted ? <VolumeX size={20} aria-hidden /> : <Volume2 size={20} aria-hidden />}
      </IconButton>
      <IconButton label="Leave game" onClick={() => (game.phase === 'GAME_OVER' ? goHome() : setLeaving(true))}>
        <LogOut size={20} aria-hidden />
      </IconButton>
      {reading && <HowToPlay onClose={() => setReading(false)} />}
      {leaving &&
        (stillPlaying ? (
          <LeaveDialog game={game} me={me} onClose={() => setLeaving(false)} />
        ) : (
          <ConfirmDialog
            title="Leave this game?"
            body="You will stop watching this game."
            confirm="Leave game"
            onConfirm={() => void leaveRoom()}
            onClose={() => setLeaving(false)}
          />
        ))}
    </header>
  );
}

/** Leaving gives everything up, so whoever only wants to stop is first offered to end the game for everyone. */
function LeaveDialog({ game, me, onClose }: { game: GameState; me: Player; onClose: () => void }) {
  const offset = useStore((s) => s.clockOffset);
  const isAlone = endVoters(game, Date.now() + offset).length === 1;
  const hasAgreed = game.endVote !== null && (game.endVote.isAgreed || game.endVote.agreedIds.includes(me.id));
  const together = hasAgreed
    ? 'You have agreed to end the game. '
    : isAlone
      ? 'End the game now and the richest player wins. '
      : 'Time to stop? If everyone agrees to end the game, the richest player wins. ';
  return (
    <ConfirmDialog
      title="Leave this game?"
      body={`${together}If you leave, you are out for good and your property goes to the bank. To take a break, just close the tab: your seat is kept for a while.`}
      alternative={
        hasAgreed
          ? undefined
          : {
              label: isAlone ? 'End the game now' : game.endVote ? 'Agree to end the game' : 'Ask to end the game',
              onChoose: () => void send('game:proposeEnd'),
            }
      }
      confirm="Leave game"
      onConfirm={() => void leaveRoom()}
      onClose={onClose}
    />
  );
}

/** How far a short game has come. */
function Round({ game }: { game: GameState }) {
  const { roundLimit } = game.settings;
  if (roundLimit === null) return null;
  const isLast = game.round === roundLimit && game.phase !== 'GAME_OVER';
  return (
    <p data-testid="round" className={`tabular max-[22rem]:text-xs ${isLast ? 'font-bold text-marigold' : ''}`}>
      {isLast ? (
        'Last round'
      ) : (
        <>
          <span className="max-[22rem]:sr-only">Round </span>
          {game.round}
          <span aria-hidden>/</span>
          <span className="sr-only"> of </span>
          {roundLimit}
        </>
      )}
    </p>
  );
}
