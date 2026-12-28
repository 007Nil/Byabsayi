import {
  hasBuiltSet,
  OWNABLE_TILES,
  tradeProblem,
  type GameState,
  type OwnableTile,
  type Player,
  type TradeSide,
} from '@byabsayi/shared';
import { Bot, Check } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { setProgress, tradePartners } from '../../game/trade';
import { rupees } from '../../game/theme';
import { send } from '../../net/client';
import { draftTrade, showToast, type TradeDraft } from '../../store';
import { useAction } from '../board/actions/useAction';
import { Button } from '../ui/Button';
import { Countdown, decisionDeadline } from '../ui/Countdown';
import { Dialog } from '../ui/Dialog';
import { PlayerToken } from '../ui/PlayerToken';
import { Deal, DeedSwatch } from './parts';

const EMPTY: TradeSide = { cash: 0, tileIds: [], jailFreeCards: 0 };

/** Cities by colour first, then everything else, both in board order. */
const SORTED: readonly OwnableTile[] = [...OWNABLE_TILES.filter((t) => t.type === 'CITY'), ...OWNABLE_TILES.filter((t) => t.type !== 'CITY')];

/** Drops whatever its owner no longer has, so a draft survives changes made while it is open. */
function stillHeld(game: GameState, owner: Player, side: TradeSide): TradeSide {
  return {
    cash: side.cash,
    tileIds: side.tileIds.filter((id) => game.properties[id]?.ownerId === owner.id && !hasBuiltSet(game.properties, id)),
    jailFreeCards: Math.min(side.jailFreeCards, owner.jailFreeCards),
  };
}

export function TradeBuilder({ game, me, draft }: { game: GameState; me: Player; draft: TradeDraft }) {
  const { busy, run } = useAction();
  const { counterTo } = draft;
  const partners = tradePartners(game, me);
  const [chosenId, setChosenId] = useState(draft.toId ?? partners.find((p) => p.connected)?.id ?? null);
  const [give, setGive] = useState<TradeSide>(counterTo?.receive ?? EMPTY);
  const [receive, setReceive] = useState<TradeSide>(counterTo?.give ?? EMPTY);

  const other = game.players.find((p) => p.id === chosenId);
  const possible = tradePartners(game, me).length > 0 || (counterTo !== null && game.phase === 'MANAGE_PROPERTIES');
  useEffect(() => {
    if (possible) return;
    draftTrade(null);
    showToast('The turn ended before you sent your offer.');
  }, [possible]);

  const current = game.players.find((p) => p.id === game.currentPlayerId);
  const choose = (playerId: string): void => {
    if (playerId === chosenId) return;
    setChosenId(playerId);
    setReceive(EMPTY);
  };

  const terms = other && { give: stillHeld(game, me, give), receive: stillHeld(game, other, receive) };
  const problem = !other
    ? 'Choose who to trade with.'
    : !other.connected
      ? `${other.name} is away.`
      : (tradeProblem(game, { fromId: me.id, toId: other.id, give: terms!.give, receive: terms!.receive })?.message ?? null);

  async function propose(): Promise<void> {
    if (!other || !terms) return;
    // If the offer being answered has lapsed meanwhile, this one stands on its own.
    const answers = counterTo && game.trades.some((t) => t.id === counterTo.id) ? { counterTo: counterTo.id } : {};
    if (await send('trade:propose', { toId: other.id, ...terms, ...answers })) draftTrade(null);
  }

  return (
    <Dialog full label={counterTo ? 'Counter-offer' : 'Offer a trade'} onClose={() => draftTrade(null)}>
      <div className="flex h-full flex-col">
        <header className="flex min-h-14 flex-none items-center gap-3 pr-14 pl-4">
          <h2 className="font-display text-xl font-bold">{counterTo ? 'Counter-offer' : 'Offer a trade'}</h2>
          <p className="ml-auto flex min-w-0 items-center gap-2 text-sm text-soft">
            <span className="truncate">{current?.id === me.id ? 'Your turn' : `${current?.name}’s turn`}</span>
            <Countdown at={decisionDeadline(game)} />
          </p>
        </header>

        {!counterTo && partners.length > 1 && (
          <div role="group" aria-label="Trade with" className="flex flex-none gap-1.5 overflow-x-auto px-3 pb-2">
            {partners.map((player) => (
              <button
                key={player.id}
                type="button"
                aria-pressed={player.id === chosenId}
                disabled={!player.connected}
                onClick={() => choose(player.id)}
                className="flex min-h-11 min-w-0 flex-none items-center gap-2 rounded-lg border-2 border-transparent bg-ground px-2.5 font-bold text-soft disabled:opacity-45 aria-pressed:border-marigold aria-pressed:text-paper"
              >
                <PlayerToken player={player} className="size-7 text-base" />
                <span className="max-w-28 truncate">{player.name}</span>
                {player.isBot && <Bot size={16} className="flex-none" aria-label="Bot" />}
                {!player.connected && <span className="text-sm font-normal">Away</span>}
              </button>
            ))}
          </div>
        )}

        {other && terms && (
          <div className="grid min-h-0 flex-1 grid-cols-2 border-t border-line">
            <SideEditor title="You give" game={game} owner={me} isMe side={terms.give} onChange={setGive} />
            <SideEditor title="You get" game={game} owner={other} isMe={false} side={terms.receive} onChange={setReceive} />
          </div>
        )}

        <footer className="flex flex-none flex-col gap-2 border-t border-line bg-raised p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] short:flex-row short:items-center">
          {other && terms && (
            <div className="max-h-[22dvh] min-w-0 flex-1 overflow-y-auto">
              <Deal game={game} me={me} other={other} gives={terms.give} gets={terms.receive} />
            </div>
          )}
          <Button variant="primary" className="short:max-w-64 short:flex-none" disabled={busy || problem !== null} onClick={() => run(propose)}>
            {problem ?? `Send to ${other?.name}`}
          </Button>
        </footer>
      </div>
    </Dialog>
  );
}

interface SideProps {
  title: string;
  game: GameState;
  owner: Player;
  isMe: boolean;
  side: TradeSide;
  onChange: (side: TradeSide) => void;
}

function SideEditor({ title, game, owner, isMe, side, onChange }: SideProps) {
  const deeds = SORTED.filter((tile) => game.properties[tile.id]?.ownerId === owner.id);
  const toggleDeed = (id: number): void =>
    onChange({ ...side, tileIds: side.tileIds.includes(id) ? side.tileIds.filter((other) => other !== id) : [...side.tileIds, id] });

  return (
    <section aria-label={title} className="min-h-0 space-y-2 overflow-y-auto overscroll-contain p-2 first:border-r first:border-line roomy:p-4">
      <h3 className="px-1 leading-tight font-bold">
        {title}
        <span className="block truncate text-sm font-normal text-soft">{isMe ? 'from what you have' : `from ${owner.name}`}</span>
      </h3>
      <label className="block px-1">
        <span className="tabular text-sm text-soft">Cash, up to {rupees(owner.cash)}</span>
        <span className="mt-0.5 flex min-h-11 items-center rounded-lg border border-line bg-ground pl-3 focus-within:outline-3 focus-within:outline-marigold">
          ₹
          <input
            inputMode="numeric"
            autoComplete="off"
            placeholder="0"
            aria-label={`${title}: cash`}
            value={side.cash === 0 ? '' : side.cash}
            onChange={(event) => onChange({ ...side, cash: Number(event.target.value.replace(/\D/g, '').slice(0, 7)) })}
            className="tabular min-w-0 flex-1 bg-transparent px-1.5 font-bold outline-none placeholder:font-normal placeholder:text-soft"
          />
        </span>
      </label>
      <ul className="space-y-1.5">
        {Array.from({ length: owner.jailFreeCards }, (_, i) => {
          const picked = i < side.jailFreeCards;
          return (
            <li key={`card${i}`}>
              <Choice picked={picked} onClick={() => onChange({ ...side, jailFreeCards: side.jailFreeCards + (picked ? -1 : 1) })}>
                <span className="flex-1 pl-2.5">Jail-free card</span>
              </Choice>
            </li>
          );
        })}
        {deeds.map((tile) => {
          const built = hasBuiltSet(game.properties, tile.id);
          const progress = setProgress(game, owner.id, tile.id);
          const note = built
            ? 'Has buildings'
            : [game.properties[tile.id]?.mortgaged && 'Mortgaged', progress && `${progress} cities`].filter(Boolean).join(', ') || rupees(tile.price);
          return (
            <li key={tile.id}>
              <Choice picked={side.tileIds.includes(tile.id)} disabled={built} onClick={() => toggleDeed(tile.id)}>
                <DeedSwatch tileId={tile.id} className="w-6 self-stretch" />
                <span className="min-w-0 flex-1 py-1 leading-tight">
                  <span className="block">{tile.name}</span>
                  <span className="block truncate text-xs font-normal text-ink-soft">{note}</span>
                </span>
              </Choice>
            </li>
          );
        })}
      </ul>
      {deeds.length === 0 && <p className="px-1 text-sm text-soft">{isMe ? 'You own no deeds.' : `${owner.name} owns no deeds.`}</p>}
    </section>
  );
}

function Choice({ picked, disabled, onClick, children }: { picked: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-11 w-full items-center gap-2 overflow-hidden rounded-lg bg-paper pr-2 text-left font-bold text-ink ring-marigold disabled:opacity-50 aria-pressed:ring-3"
    >
      {children}
      <span className={`grid size-5 flex-none place-items-center rounded border-2 ${picked ? 'border-marigold-deep bg-marigold' : 'border-ink-soft/50'}`}>
        {picked && <Check size={14} strokeWidth={4} aria-hidden />}
      </span>
    </button>
  );
}
