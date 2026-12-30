import { wealthOf, type GameState, type Player } from '@byabsayi/shared';
import { Trophy } from 'lucide-react';
import { useState } from 'react';
import { rupees } from '../../../game/theme';
import { goHome, send } from '../../../net/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { PlayerToken } from '../../ui/PlayerToken';
import { Detail, Heading, Panel } from './parts';
import { useAction } from './useAction';

export function GameOverPanel({ game, me }: { game: GameState; me: Player }) {
  const [open, setOpen] = useState(true);
  const winner = game.players.find((p) => p.id === game.winnerId);
  if (!winner) return null;
  const { roundLimit } = game.settings;
  // Any game may also end with one player left.
  const isByWealth = game.players.filter((p) => !p.bankrupt).length > 1;
  const summary = !isByWealth ? 'Game over' : game.endVote?.isAgreed ? 'Ended by agreement' : `Richest after ${game.round} rounds`;
  const showsWealth = isByWealth || roundLimit !== null;
  const standings = [...game.players].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));

  return (
    <div className="grid size-full place-items-center">
      <Panel>
        <Trophy className="mx-auto size-10 text-marigold @2xl/board:size-20" aria-hidden />
        <Heading>{winner.name} wins!</Heading>
        <Detail>{summary}</Detail>
        <PlayAgain game={game} me={me} />
        <div className="grid grid-cols-2 gap-2.5">
          <Button className="px-2" onClick={() => setOpen(true)}>
            Standings
          </Button>
          <Button className="px-2" onClick={goHome}>
            Back to home
          </Button>
        </div>
      </Panel>
      {open && (
        <Dialog label="Final standings" onClose={() => setOpen(false)}>
          <div className="jaali p-5 text-center">
            <PlayerToken player={winner} className="mx-auto size-20 text-5xl" />
            <h2 className="mt-3 font-display text-3xl leading-tight font-extrabold text-marigold">{winner.name} wins!</h2>
            {isByWealth && <p className="text-soft">{summary}</p>}
            <ol className="mt-4 space-y-2 text-left">
              {standings.map((player) => (
                <li key={player.id} className="flex min-h-12 items-center gap-3 rounded-lg bg-ground px-3">
                  <span className="tabular w-5 font-display text-xl font-bold">{player.place}</span>
                  <PlayerToken player={player} className="size-8 text-lg" />
                  <span className="min-w-0 flex-1 py-1 leading-tight">
                    <span className="block truncate font-bold">{player.name}</span>
                    {showsWealth && !player.bankrupt && <WealthParts game={game} player={player} />}
                  </span>
                  <span className="tabular text-soft">
                    {player.bankrupt ? 'Bankrupt' : rupees(showsWealth ? wealthOf(game, player.id).total : player.cash)}
                  </span>
                </li>
              ))}
            </ol>
            <div className="mt-5 grid gap-3">
              <PlayAgain game={game} me={me} />
              <div className="grid grid-cols-2 gap-3">
                <Button onClick={() => setOpen(false)}>See the board</Button>
                <Button onClick={goHome}>Back to home</Button>
              </div>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** What a player's wealth is made of, so that the ranking can be followed. */
function WealthParts({ game, player }: { game: GameState; player: Player }) {
  const { cash, deeds, buildings } = wealthOf(game, player.id);
  return (
    <span className="tabular block text-sm text-soft">
      Cash {rupees(cash)}, deeds {rupees(deeds)}
      {buildings > 0 && `, buildings ${rupees(buildings)}`}
    </span>
  );
}

/** The host takes everybody back to the lobby. The others are told whom they are waiting for. */
function PlayAgain({ game, me }: { game: GameState; me: Player }) {
  const { busy, run } = useAction();
  if (me.isHost) {
    return (
      <Button variant="primary" disabled={busy} onClick={() => run(() => send('room:rematch'))}>
        Play again
      </Button>
    );
  }
  const host = game.players.find((p) => p.isHost);
  return (
    <p role="status" className="text-sm leading-snug text-soft @2xl/board:text-lg">
      {host?.connected === false
        ? `${host.name} is away. If they stay away, another player can start the next game.`
        : `Waiting for ${host?.name ?? 'the host'} to play again…`}
    </p>
  );
}
