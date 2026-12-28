import type { GameState } from '@byabsayi/shared';
import { Trophy } from 'lucide-react';
import { useState } from 'react';
import { rupees } from '../../../game/theme';
import { goHome } from '../../../net/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { PlayerToken } from '../../ui/PlayerToken';
import { Detail, Heading, Panel } from './parts';

export function GameOverPanel({ game }: { game: GameState }) {
  const [open, setOpen] = useState(true);
  const winner = game.players.find((p) => p.id === game.winnerId);
  if (!winner) return null;
  const standings = [...game.players].sort((a, b) => (a.place ?? 0) - (b.place ?? 0));

  return (
    <div className="grid size-full place-items-center">
      <Panel>
        <Trophy className="mx-auto size-10 text-marigold @2xl/board:size-20" aria-hidden />
        <Heading>{winner.name} wins!</Heading>
        <Detail>Game over</Detail>
        <div className="flex flex-col gap-2.5 @2xl/board:flex-row">
          <Button className="@2xl/board:flex-1" onClick={() => setOpen(true)}>
            Standings
          </Button>
          <Button variant="primary" className="@2xl/board:flex-1" onClick={goHome}>
            Back to home
          </Button>
        </div>
      </Panel>
      {open && (
        <Dialog label="Final standings" onClose={() => setOpen(false)}>
          <div className="jaali p-5 text-center">
            <PlayerToken player={winner} className="mx-auto size-20 text-5xl" />
            <h2 className="mt-3 font-display text-3xl leading-tight font-extrabold text-marigold">{winner.name} wins!</h2>
            <ol className="mt-4 space-y-2 text-left">
              {standings.map((player) => (
                <li key={player.id} className="flex min-h-12 items-center gap-3 rounded-lg bg-ground px-3">
                  <span className="tabular w-5 font-display text-xl font-bold">{player.place}</span>
                  <PlayerToken player={player} className="size-8 text-lg" />
                  <span className="min-w-0 flex-1 truncate font-bold">{player.name}</span>
                  <span className="tabular text-soft">{player.bankrupt ? 'Bankrupt' : rupees(player.cash)}</span>
                </li>
              ))}
            </ol>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <Button onClick={() => setOpen(false)}>See the board</Button>
              <Button variant="primary" onClick={goHome}>
                Back to home
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
