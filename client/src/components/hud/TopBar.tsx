import type { GameState, Player } from '@byabsayi/shared';
import { CircleQuestionMark, LogOut, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { goHome, leaveRoom } from '../../net/client';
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
      {leaving && (
        <ConfirmDialog
          title="Leave this game?"
          body={
            stillPlaying
              ? 'You will be out of the game for good and your property goes to the bank. To take a break, just close the tab: your seat is kept for a while.'
              : 'You will stop watching this game.'
          }
          confirm="Leave game"
          onConfirm={() => void leaveRoom()}
          onClose={() => setLeaving(false)}
        />
      )}
    </header>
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
