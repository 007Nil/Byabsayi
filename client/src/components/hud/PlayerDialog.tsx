import { wealthOf, type GameState, type Player } from '@byabsayi/shared';
import { MessageCircle, MessageCircleOff, UserX } from 'lucide-react';
import { removalText, mayRemove } from '../../game/removal';
import { rupees } from '../../game/theme';
import { tradePartners } from '../../game/trade';
import { draftTrade, showOnBoard, toggleMutedPlayer, useStore } from '../../store';
import { send } from '../../net/client';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { PlayerToken } from '../ui/PlayerToken';
import { DeedList } from './DeedList';

interface Props {
  game: GameState;
  me: Player;
  player: Player;
  onClose: () => void;
  onRemove: () => void;
}

/** What a player owns, and what can be done about them. */
export function PlayerDialog({ game, me, player, onClose, onRemove }: Props) {
  const isMuted = useStore((s) => s.mutedPlayers.includes(player.id));
  const ownsDeeds = Object.values(game.properties).some((p) => p.ownerId === player.id);
  const isMe = player.id === me.id;
  return (
    <Dialog label={`${player.name}’s deeds`} onClose={onClose}>
      <h2 className="flex min-h-14 items-center gap-3 px-4 pt-2 pr-14 font-display text-xl font-bold">
        <PlayerToken player={player} className="size-8 text-lg" />
        <span className="truncate">{isMe ? 'My deeds' : player.name}</span>
      </h2>
      {game.settings.roundLimit !== null && !player.bankrupt && (
        <p className="tabular px-4 text-soft">
          Worth <strong className="text-paper">{rupees(wealthOf(game, player.id).total)}</strong> in all
        </p>
      )}
      <DeedList game={game} player={player} isMe={isMe} />
      <div className="space-y-3 px-3 pb-3 empty:hidden">
        {ownsDeeds && (
          <Button
            className="w-full"
            onClick={() => {
              onClose();
              showOnBoard(player.id);
            }}
          >
            Show on board
          </Button>
        )}
        {player.connected && tradePartners(game, me).includes(player) && (
          <Button
            className="w-full"
            onClick={() => {
              onClose();
              draftTrade({ toId: player.id, counterTo: null });
            }}
          >
            Offer {player.name} a trade
          </Button>
        )}
        {/* A muted player whose seat a bot took over may still have messages to bring back. */}
        {!isMe && (!player.isBot || isMuted) && (
          <div>
            <Button className="w-full" onClick={() => toggleMutedPlayer(player.id)}>
              {isMuted ? <MessageCircle size={18} aria-hidden /> : <MessageCircleOff size={18} aria-hidden />}
              {isMuted ? 'Unmute' : 'Mute'} {player.name}
            </Button>
            <p className="mt-1 text-center text-sm text-soft">
              {isMuted ? 'You do not see their chat messages.' : 'Hides their chat messages from you. Nobody is told.'}
            </p>
          </div>
        )}
        {mayRemove(me, player) && (
          <Button variant="danger" className="w-full" onClick={onRemove}>
            <UserX size={18} aria-hidden /> Remove {player.name}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

/** Asks the host once more, because it cannot be undone. */
export function ConfirmRemoval({ game, player, onClose }: { game: GameState; player: Player; onClose: () => void }) {
  return (
    <ConfirmDialog
      title={`Remove ${player.name}?`}
      body={removalText(game, player)}
      confirm="Remove"
      onConfirm={() => void send('room:removePlayer', { playerId: player.id })}
      onClose={onClose}
    />
  );
}
