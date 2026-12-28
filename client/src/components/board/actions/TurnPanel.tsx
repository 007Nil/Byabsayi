import { getTile, isOwnable, JAIL_FINE, MAX_JAIL_ATTEMPTS, type GameState, type Player } from '@byabsayi/shared';
import { Dices, Handshake } from 'lucide-react';
import { rupees } from '../../../game/theme';
import { tradePartners } from '../../../game/trade';
import { send } from '../../../net/client';
import { draftTrade } from '../../../store';
import { Button } from '../../ui/Button';
import { Detail, Heading, Panel } from './parts';
import { useAction } from './useAction';

/** Rolling, jail, buying and managing: everything that belongs to the player whose turn it is. */
export function TurnPanel({ game, me }: { game: GameState; me: Player }) {
  const { busy, run } = useAction();
  const current = game.players.find((p) => p.id === game.currentPlayerId);
  if (!current) return null;
  if (current.id !== me.id) return <Waiting game={game} current={current} me={me} />;

  if (game.phase === 'ROLL_DICE') {
    if (me.jail.inJail) {
      const lastTry = me.jail.attempts === MAX_JAIL_ATTEMPTS - 1;
      return (
        <Panel>
          <Detail>
            {lastTry
              ? `Last try: doubles, or pay ${rupees(JAIL_FINE)}`
              : `Jail, try ${me.jail.attempts + 1} of ${MAX_JAIL_ATTEMPTS}: doubles free you`}
          </Detail>
          <Button variant="primary" disabled={busy} onClick={() => run(() => send('turn:roll'))}>
            <Dices size={20} aria-hidden /> Roll for doubles
          </Button>
          <div className="flex gap-2">
            <Button className="flex-1 px-2" disabled={busy || me.cash < JAIL_FINE} onClick={() => run(() => send('jail:pay'))}>
              Pay {rupees(JAIL_FINE)}
            </Button>
            {me.jailFreeCards > 0 && (
              <Button className="flex-1 px-2" disabled={busy} onClick={() => run(() => send('jail:useCard'))}>
                Use card
              </Button>
            )}
          </div>
        </Panel>
      );
    }
    return (
      <Panel>
        <Button variant="primary" className="text-lg @2xl/board:min-h-14 @2xl/board:text-xl" disabled={busy} onClick={() => run(() => send('turn:roll'))}>
          <Dices size={22} aria-hidden /> Roll dice
        </Button>
      </Panel>
    );
  }

  if (game.pending?.type === 'BUY_OR_AUCTION') {
    const tile = getTile(game.pending.tileId);
    if (!isOwnable(tile)) return null;
    const affordable = me.cash >= tile.price;
    return (
      <Panel>
        <Heading>{tile.name}</Heading>
        <Detail>{affordable ? `You have ${rupees(me.cash)}` : `You have only ${rupees(me.cash)}`}</Detail>
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1 px-2" disabled={busy || !affordable} onClick={() => run(() => send('property:buy'))}>
            Buy for {rupees(tile.price)}
          </Button>
          <Button className="flex-1 px-2" disabled={busy} onClick={() => run(() => send('property:decline'))}>
            Send to auction
          </Button>
        </div>
      </Panel>
    );
  }

  if (game.phase === 'MANAGE_PROPERTIES') {
    const rollsAgain = game.doublesCount > 0 && !me.jail.inJail;
    // The server grants the extra roll when the move ends, so one tap does both.
    const rollAgain = async () => (await send('turn:end')) && send('turn:roll');
    const inTalks = game.trades.some((trade) => trade.fromId === me.id || trade.toId === me.id);
    return (
      <Panel>
        <Detail>
          {inTalks ? 'Moving on closes any open offers.' : rollsAgain ? 'Doubles! You get another roll.' : 'Manage your deeds, or finish your turn.'}
        </Detail>
        <div className="flex gap-2">
          <TradeButton />
          <Button
            variant="primary"
            className="flex-1 px-2 text-lg @2xl/board:min-h-14 @2xl/board:text-xl"
            disabled={busy}
            onClick={() => run(rollsAgain ? rollAgain : () => send('turn:end'))}
          >
            {rollsAgain ? 'Roll again' : 'End turn'}
          </Button>
        </div>
      </Panel>
    );
  }
  return null;
}

const TradeButton = () => (
  <Button className="px-3 @2xl/board:min-h-14 @2xl/board:text-xl" onClick={() => draftTrade({ toId: null, counterTo: null })}>
    <Handshake size={20} aria-hidden /> Trade
  </Button>
);

function Waiting({ game, current, me }: { game: GameState; current: Player; me: Player }) {
  const text = ((): string => {
    if (!game.deadline) return 'Paused until a player comes back.';
    if (!current.connected) return `${current.name} is away.`;
    if (game.pending?.type === 'BUY_OR_AUCTION') return `${current.name} is deciding on ${getTile(game.pending.tileId).name}.`;
    if (game.phase === 'MANAGE_PROPERTIES') return `${current.name} is finishing their turn.`;
    if (game.phase === 'ROLL_DICE') return current.jail.inJail ? `${current.name} is in jail.` : `Waiting for ${current.name} to roll.`;
    return '';
  })();
  return (
    <Panel>
      <Detail>{text}</Detail>
      {tradePartners(game, me).length > 0 && <TradeButton />}
      {me.bankrupt && <Detail>You are out of the game, but welcome to watch.</Detail>}
    </Panel>
  );
}
