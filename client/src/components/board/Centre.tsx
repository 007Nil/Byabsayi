import type { GameState, LogEntry, Player } from '@byabsayi/shared';
import type { ReactNode } from 'react';
import { useStore } from '../../store';
import { Dice } from '../dice/Dice';
import { Feed } from '../hud/Feed';
import { Countdown, decisionDeadline } from '../ui/Countdown';
import { PlayerToken } from '../ui/PlayerToken';
import { AuctionPanel } from './actions/AuctionPanel';
import { CardPanel } from './actions/CardPanel';
import { DebtPanel } from './actions/DebtPanel';
import { GameOverPanel } from './actions/GameOverPanel';
import { TurnPanel } from './actions/TurnPanel';


/** The middle of the board: whose move it is, the dice, and what can be done now. */
export function Centre({ game, me }: { game: GameState; me: Player }) {
  const animating = useStore((s) => s.animating);
  const roll = useStore((s) => s.roll);
  const roller = game.players.find((p) => p.id === roll?.playerId);

  // During an animation the state is already ahead of what is on screen, so show only the roll.
  if (animating) {
    return (
      <Layout>
        <Header player={roller ?? null} me={me} deadline={null} />
        <Table />
        <LatestEvents log={game.log} />
      </Layout>
    );
  }
  if (game.phase === 'GAME_OVER') {
    return (
      <Layout>
        <GameOverPanel game={game} me={me} />
      </Layout>
    );
  }

  const debt = game.pending?.type === 'DEBT_RESOLUTION' ? game.pending.debts[0] : undefined;
  const actorId = debt?.debtorId ?? game.currentPlayerId;
  const actor = game.players.find((p) => p.id === actorId) ?? null;

  if (game.pending?.type === 'AUCTION') {
    // An auction belongs to everyone, so it has its own heading instead of the current player's.
    return (
      <Layout>
        <AuctionPanel game={game} auction={game.pending.auction} me={me} />
        <LatestEvents log={game.log} />
      </Layout>
    );
  }

  return (
    <Layout>
      <Header player={actor} me={me} deadline={decisionDeadline(game)} />
      {game.pending?.type === 'CARD' ? (
        <CardPanel card={game.pending.card} />
      ) : debt ? (
        <DebtPanel game={game} debt={debt} me={me} />
      ) : (
        <Table>
          <TurnPanel game={game} me={me} />
        </Table>
      )}
      <LatestEvents log={game.log} />
    </Layout>
  );
}

const Layout = ({ children }: { children: ReactNode }) => (
  <div className="flex size-full flex-col items-center gap-1.5 p-2 @2xl/board:gap-4 @2xl/board:p-6">{children}</div>
);

/** Dice above, actions below. Each keeps its place when the other changes, so the dice never jump. */
const Table = ({ children }: { children?: ReactNode }) => (
  <>
    <div className="grid min-h-0 basis-[30cqw] place-items-center @2xl/board:basis-[22cqw]">
      <Dice />
    </div>
    <div className="mt-auto flex w-full flex-none flex-col items-center justify-center @2xl/board:mt-0 @2xl/board:min-h-36">{children}</div>
  </>
);

/** Only on a large board; phones show the feed below it. */
const LatestEvents = ({ log }: { log: LogEntry[] }) => (
  <div className="hidden min-h-0 w-full max-w-md flex-1 @2xl/board:block">
    <Feed log={log} />
  </div>
);

function Header({ player, me, deadline }: { player: Player | null; me: Player; deadline: number | null }) {
  if (!player) return null;
  return (
    <div className="flex w-full flex-none items-center gap-2">
      <PlayerToken player={player} className="size-7 text-base @2xl/board:size-10 @2xl/board:text-2xl" />
      <h2 className="min-w-0 flex-1 truncate font-display text-lg leading-tight font-bold @2xl/board:text-2xl" data-testid="turn">
        {player.id === me.id ? 'Your turn' : `${player.name}’s turn`}
      </h2>
      <Countdown at={deadline} />
    </div>
  );
}
