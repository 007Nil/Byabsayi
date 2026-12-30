import type { GameState, Player } from '@byabsayi/shared';
import { Bot, Handshake } from 'lucide-react';
import { useState } from 'react';
import { send } from '../../net/client';
import { draftTrade } from '../../store';
import { useAction } from '../board/actions/useAction';
import { Button } from '../ui/Button';
import { Deal } from './parts';

interface Props {
  game: GameState;
  me: Player;
  compact?: boolean;
  isCrowded?: boolean;
  onSee?: () => void;
}

/**
 * Open offers to and from this player. It sits beside the board and never over it, so the turn, its
 * countdown and its buttons stay in view and usable. `compact` leaves only a line that says so, with a
 * button for `onSee`. `isCrowded` says that something else is shown along with it.
 */
export function OfferTray({ game, me, compact = false, isCrowded = false, onSee }: Props) {
  const { busy, run } = useAction();
  const [shownId, setShownId] = useState<string | null>(null);
  const offers = [...game.trades.filter((t) => t.toId === me.id), ...game.trades.filter((t) => t.fromId === me.id)];
  const index = Math.max(0, offers.findIndex((t) => t.id === shownId));
  const offer = offers[index];
  if (!offer) return null;

  const incoming = offer.toId === me.id;
  const other = game.players.find((p) => p.id === (incoming ? offer.fromId : offer.toId));
  if (!other) return null;
  const title = incoming ? `${other.name} offers you a trade` : `Waiting for ${other.name} to answer`;
  const heading = (
    <h2 className="flex min-w-0 flex-1 items-center gap-1.5 leading-tight font-bold">
      <Handshake size={18} className="flex-none text-marigold" aria-hidden />
      <span className="truncate">{title}</span>
      {other.isBot && <Bot size={16} className="flex-none text-soft" aria-label="Bot" />}
    </h2>
  );

  if (compact) {
    return (
      <section aria-label="Trade offers" className="flex min-h-13 items-center gap-2 border-t-3 border-marigold bg-raised px-3">
        {heading}
        <Button variant="quiet" className="px-1" onClick={onSee}>
          See offer
        </Button>
      </section>
    );
  }

  const answer = (accept: boolean) => run(() => send('trade:respond', { tradeId: offer.id, accept }));
  return (
    <section aria-label="Trade offers" className="space-y-2 border-t-3 border-marigold bg-raised px-3 py-2">
      <div className="flex min-h-6 items-center gap-2">
        {heading}
        {offers.length > 1 && (
          <button
            type="button"
            className="-my-2 min-h-10 flex-none px-1 text-sm font-bold text-marigold underline underline-offset-4"
            onClick={() => setShownId(offers[(index + 1) % offers.length]!.id)}
          >
            Next ({index + 1} of {offers.length})
          </button>
        )}
      </div>
      <div className={`max-h-[24dvh] overflow-y-auto ${isCrowded ? 'short:max-h-[15dvh]' : ''}`}>
        <Deal game={game} me={me} other={other} gives={incoming ? offer.receive : offer.give} gets={incoming ? offer.give : offer.receive} />
      </div>
      {incoming ? (
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1 px-2" disabled={busy} onClick={() => answer(true)}>
            Accept
          </Button>
          <Button className="flex-1 px-2" disabled={busy} onClick={() => answer(false)}>
            Decline
          </Button>
          <Button className="flex-1 px-2" disabled={busy} onClick={() => draftTrade({ toId: other.id, counterTo: offer })}>
            Counter
          </Button>
        </div>
      ) : (
        <Button className="w-full" disabled={busy} onClick={() => run(() => send('trade:cancel', { tradeId: offer.id }))}>
          Cancel offer
        </Button>
      )}
    </section>
  );
}
