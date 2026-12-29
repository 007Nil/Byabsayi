import { OWNABLE_TILES, ownsFullSet, unmortgageCost, type GameState, type OwnableTile, type Player } from '@byabsayi/shared';
import { ChevronRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { buildingsText } from '../../game/deed';
import { GROUP_COLORS, rupees } from '../../game/theme';
import { send } from '../../net/client';
import { openTile, useStore } from '../../store';
import { TileIcon } from '../board/TileIcon';
import { Button } from '../ui/Button';

/** Cities by colour first, then everything else, both in board order. */
const SORTED: readonly OwnableTile[] = [...OWNABLE_TILES.filter((t) => t.type === 'CITY'), ...OWNABLE_TILES.filter((t) => t.type !== 'CITY')];

export function DeedList({ game, player, isMe }: { game: GameState; player: Player; isMe: boolean }) {
  const deeds = SORTED.filter((tile) => game.properties[tile.id]?.ownerId === player.id);
  const ref = useRef<HTMLDivElement>(null);
  const nudged = useStore((s) => s.deedsNudged) && isMe;
  useEffect(() => {
    if (nudged) ref.current?.querySelector<HTMLElement>('[data-deed]')?.focus();
  }, [nudged]);

  return (
    <div ref={ref} className={`p-3 ${nudged ? 'bg-marigold/20 ring-3 ring-marigold ring-inset' : ''}`} data-nudged={nudged || undefined}>
      {isMe && <DebtReminder game={game} me={player} />}
      {deeds.length === 0 ? (
        <p className="py-4 text-center text-soft">
          {isMe ? 'You own nothing yet. Land on a city and buy it.' : `${player.name} owns nothing.`}
        </p>
      ) : (
        <ul className="space-y-1.5" aria-label={isMe ? 'My deeds' : `${player.name}’s deeds`}>
          {deeds.map((tile) => {
            const { buildingLevel, mortgaged } = game.properties[tile.id]!;
            const fullSet = tile.type === 'CITY' && ownsFullSet(game.properties, player.id, tile.group);
            const state = mortgaged
              ? 'Mortgaged'
              : buildingLevel > 0
                ? buildingsText(buildingLevel)
                : fullSet
                  ? 'Full set'
                  : null;
            return (
              <li key={tile.id}>
                <button
                  type="button"
                  data-deed={tile.id}
                  onClick={() => openTile(tile.id)}
                  className={`flex min-h-11 w-full items-center gap-2.5 overflow-hidden rounded-lg bg-paper pr-2 text-left text-ink hover:brightness-95 ${mortgaged ? 'opacity-80' : ''}`}
                >
                  <span
                    className="grid w-8 flex-none place-items-center self-stretch bg-paper-line"
                    style={tile.type === 'CITY' ? { background: GROUP_COLORS[tile.group] } : undefined}
                  >
                    <TileIcon tile={tile} className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1 py-1 leading-tight">
                    <span className="block truncate font-bold">{tile.name}</span>
                    {mortgaged && <span className="tabular block truncate text-sm">Redeem for {rupees(unmortgageCost(tile.mortgageValue))}</span>}
                  </span>
                  <span className="tabular flex-none text-sm text-ink-soft first-letter:uppercase">{state ?? rupees(tile.price)}</span>
                  <ChevronRight size={16} className="flex-none text-ink-soft" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Keeps the target in view while a phone's drawer covers the board. */
function DebtReminder({ game, me }: { game: GameState; me: Player }) {
  const debt = game.pending?.type === 'DEBT_RESOLUTION' ? game.pending.debts[0] : undefined;
  if (debt?.debtorId !== me.id) return null;
  const short = debt.amount - me.cash;
  return (
    <div className="mb-3 flex min-h-14 items-center justify-between gap-3 rounded-lg bg-chilli px-3 py-1.5 text-white" role="status">
      <p className="tabular leading-snug">
        You owe <strong>{rupees(debt.amount)}</strong>
        <br />
        {short > 0 ? `Short by ${rupees(short)}` : 'You have enough now'}
      </p>
      {short <= 0 && (
        <Button variant="primary" onClick={() => void send('debt:settle')}>
          Pay now
        </Button>
      )}
    </div>
  );
}
