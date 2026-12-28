import type { GameState, Player } from '@byabsayi/shared';
import { LogOut, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { goHome, leaveRoom } from '../../net/client';
import { toggleMuted, useStore } from '../../store';
import { IconButton } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';

export function TopBar({ game, me }: { game: GameState; me: Player }) {
  const muted = useStore((s) => s.muted);
  const [leaving, setLeaving] = useState(false);
  const stillPlaying = game.phase !== 'GAME_OVER' && !me.bankrupt;

  return (
    <header className="flex h-11 flex-none items-center gap-1 px-2">
      <h1 className="font-display text-2xl leading-none font-extrabold text-marigold">Byabsayi</h1>
      <p className="mr-auto ml-3 text-sm whitespace-nowrap text-soft">
        Room <span className="font-bold tracking-wider text-paper">{game.roomCode}</span>
      </p>
      <IconButton label={muted ? 'Turn sound on' : 'Turn sound off'} onClick={toggleMuted}>
        {muted ? <VolumeX size={20} aria-hidden /> : <Volume2 size={20} aria-hidden />}
      </IconButton>
      <IconButton label="Leave game" onClick={() => (game.phase === 'GAME_OVER' ? goHome() : setLeaving(true))}>
        <LogOut size={20} aria-hidden />
      </IconButton>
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
