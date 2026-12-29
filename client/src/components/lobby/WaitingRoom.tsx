import { MIN_PLAYERS, SHORT_GAME_ROUNDS, type GameState, type Player } from '@byabsayi/shared';
import { Bot, Check, Copy, Crown, Share2, X } from 'lucide-react';
import { useState } from 'react';
import { inviteLink } from '../../game/invite';
import { mayRemove } from '../../game/removal';
import { rupees } from '../../game/theme';
import { leaveRoom, send } from '../../net/client';
import { showToast } from '../../store';
import { ConfirmRemoval } from '../hud/PlayerDialog';
import { Button } from '../ui/Button';
import { Choice, Choices } from '../ui/Choices';
import { useAction } from '../board/actions/useAction';
import { PlayerToken } from '../ui/PlayerToken';
import { copyText } from './copyText';

export function WaitingRoom({ game, me }: { game: GameState; me: Player }) {
  const [copied, setCopied] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const removing = game.players.find((p) => p.id === removingId);
  const { busy, run } = useAction();
  const { roundLimit } = game.settings;
  const link = inviteLink(game.roomCode);
  const missing = MIN_PLAYERS - game.players.length;
  const host = game.players.find((p) => p.isHost);
  const emptySeats = game.settings.maxPlayers - game.players.length;

  async function addBots(count: number): Promise<void> {
    for (let i = 0; i < count; i++) if (!(await send('room:addBot'))) return;
  }

  async function copy(): Promise<void> {
    if (!(await copyText(link))) return showToast(`Copying is blocked here. Share the code ${game.roomCode} instead.`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2_000);
  }

  return (
    <main className="jaali min-h-dvh px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-md space-y-5">
        <section className="rounded-2xl bg-paper p-5 text-center text-ink shadow-xl">
          <h1 className="font-bold text-ink-soft">Room code</h1>
          <p className="font-display text-6xl leading-tight font-extrabold tracking-[0.12em]" data-testid="room-code">
            {game.roomCode}
          </p>
          <p className="text-ink-soft">
            {rupees(game.settings.startingCash)} each to start, up to {game.settings.maxPlayers} players
          </p>
          <p className="text-ink-soft" role="status">
            {roundLimit === null ? 'Played until one player is left' : `Short game: the richest after ${roundLimit} rounds wins`}
          </p>
          <div className="mt-4 flex gap-3">
            <Button className="flex-1" onClick={() => void copy()}>
              {copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />}
              <span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span>
            </Button>
            {'share' in navigator && (
              <Button
                className="flex-1"
                // Rejects when the player closes the share sheet, which is not an error.
                onClick={() => void navigator.share({ title: 'Byabsayi', text: 'Join my Byabsayi game', url: link }).catch(() => {})}
              >
                <Share2 size={18} aria-hidden /> Share
              </Button>
            )}
          </div>
        </section>

        {me.isHost && (
          <Choices legend="Length" className="grid-cols-2">
            {([null, SHORT_GAME_ROUNDS] as const).map((limit) => (
              <Choice key={limit} name="length" checked={roundLimit === limit} onSelect={() => run(() => send('room:setRoundLimit', { roundLimit: limit }))}>
                {limit === null ? 'Full game' : `Short, ${limit} rounds`}
              </Choice>
            ))}
          </Choices>
        )}

        <ul className="space-y-2" aria-label="Seats">
          {game.players.map((player) => (
            <li key={player.id} className="flex min-h-14 items-center gap-3 rounded-xl bg-raised px-3">
              <PlayerToken player={player} />
              <span className="min-w-0 flex-1 truncate text-lg font-bold">
                {player.name}
                {player.id === me.id && <span className="font-normal text-soft"> (you)</span>}
              </span>
              {!player.connected && <span className="text-soft">Away</span>}
              {player.isBot && (
                <span className="flex items-center gap-1 text-soft">
                  <Bot size={18} aria-hidden /> Bot
                </span>
              )}
              {mayRemove(me, player) && (
                <button
                  type="button"
                  aria-label={`Remove ${player.name}`}
                  onClick={() => setRemovingId(player.id)}
                  className="-mr-1.5 grid size-11 flex-none place-items-center rounded-lg text-soft hover:bg-line hover:text-paper"
                >
                  <X size={20} aria-hidden />
                </button>
              )}
              {player.isBot && me.isHost && (
                <button
                  type="button"
                  aria-label={`Remove ${player.name}`}
                  disabled={busy}
                  onClick={() => run(() => send('room:removeBot', { playerId: player.id }))}
                  className="-mr-1.5 grid size-11 flex-none place-items-center rounded-lg text-soft hover:bg-line hover:text-paper"
                >
                  <X size={20} aria-hidden />
                </button>
              )}
              {player.isHost && (
                <span className="flex items-center gap-1 text-marigold">
                  <Crown size={18} aria-hidden /> Host
                </span>
              )}
            </li>
          ))}
          {Array.from({ length: emptySeats }, (_, i) => (
            <li key={i} className="flex min-h-14 items-center justify-between rounded-xl border-2 border-dashed border-line pr-1.5 pl-4 text-soft">
              Empty seat
              {me.isHost && i === 0 && (
                <Button className="min-h-11 px-3" disabled={busy} onClick={() => run(() => addBots(1))}>
                  <Bot size={18} aria-hidden /> Add a bot
                </Button>
              )}
              {me.isHost && i === 1 && (
                <Button className="min-h-11 px-3" disabled={busy} onClick={() => run(() => addBots(emptySeats))}>
                  <Bot size={18} aria-hidden /> Fill {emptySeats} seats with bots
                </Button>
              )}
            </li>
          ))}
        </ul>

        {/* Stays on screen when a full room makes the list long. */}
        <div className="sticky bottom-0 bg-panel py-2">
          {me.isHost ? (
            <Button variant="primary" className="w-full text-lg" disabled={missing > 0} onClick={() => void send('room:start')}>
              {missing > 0 ? 'Invite someone, or add a bot' : 'Start game'}
            </Button>
          ) : (
            <p role="status" className="text-center text-lg text-soft">
              Waiting for {host?.name ?? 'the host'} to start the game…
            </p>
          )}
        </div>
        <Button variant="quiet" className="w-full" onClick={() => void leaveRoom()}>
          Leave room
        </Button>
      </div>
      {removing && mayRemove(me, removing) && <ConfirmRemoval game={game} player={removing} onClose={() => setRemovingId(null)} />}
    </main>
  );
}
