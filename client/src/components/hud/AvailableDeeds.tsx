import { OWNABLE_TILES, type GameState, type OwnableTile, type Player } from '@byabsayi/shared';
import { ChevronRight } from 'lucide-react';
import { UNSOLD } from '../../game/spotlight';
import { rupees } from '../../game/theme';
import { deedGroups, stockText, unsoldCount, unsoldNote, type DeedGroup, type Holder } from '../../game/unsold';
import { openTile, showOnBoard, useStore } from '../../store';
import { DeedSwatch } from '../trade/parts';
import { Button } from '../ui/Button';
import { PlayerToken } from '../ui/PlayerToken';

/** The deeds nobody has bought yet. For information only: they are bought on the board or at auction. */
export function AvailableDeeds({ game, me }: { game: GameState; me: Player }) {
  const animating = useStore((s) => s.animating);
  const isOver = game.phase === 'GAME_OVER';
  const left = unsoldCount(game);
  const groups = deedGroups(game);
  const soldOut = groups.filter((group) => group.unsold.length === 0);
  const info =
    left > 0
      ? isOver
        ? null
        : 'Land on a deed to buy it, or win it at auction.'
      : `Every deed is sold.${isOver ? '' : ' You can still get deeds by trading.'}`;

  return (
    <div className="space-y-4 p-3">
      <div>
        <h3 className="tabular font-display text-lg leading-tight font-bold">
          {left} of {OWNABLE_TILES.length} left
        </h3>
        {info && <p className="text-sm text-soft">{info}</p>}
        {left > 0 && (
          <Button className="mt-2 w-full" onClick={() => showOnBoard(UNSOLD)}>
            Show on board
          </Button>
        )}
      </div>

      {groups
        .filter((group) => group.unsold.length > 0)
        .map((group) => (
          <section key={group.label} aria-label={group.label}>
            <GroupHeading group={group} meId={me.id} />
            <ul className="mt-1.5 space-y-1.5">
              {group.unsold.map((tile) => (
                <li key={tile.id}>
                  <UnsoldRow tile={tile} note={unsoldNote(game, me.id, tile, animating)} />
                </li>
              ))}
            </ul>
          </section>
        ))}

      {soldOut.length > 0 && (
        <section aria-label="All sold">
          <h4 className="font-bold">All sold</h4>
          <ul className="mt-1 space-y-1.5">
            {soldOut.map((group) => (
              <li key={group.label} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <GroupName group={group} />
                <Holders holders={group.holders} meId={me.id} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="tabular text-sm text-soft">Bank also has {stockText(game)} left.</p>
    </div>
  );
}

function GroupHeading({ group, meId }: { group: DeedGroup; meId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h4 className="font-bold">
        <GroupName group={group} />
      </h4>
      <span className="tabular text-sm text-soft">
        {group.unsold.length} of {group.tiles.length} left
      </span>
      <Holders holders={group.holders} meId={meId} />
    </div>
  );
}

function GroupName({ group }: { group: DeedGroup }) {
  const [sample] = group.tiles;
  return (
    <span className="flex items-center gap-1.5">
      {sample && <DeedSwatch tileId={sample.id} className="size-5 rounded-sm" />}
      {group.label}
    </span>
  );
}

function Holders({ holders, meId }: { holders: Holder[]; meId: string }) {
  return holders.map(({ player, count }) => (
    <span key={player.id} className="tabular flex min-w-0 items-center gap-1.5 text-sm text-soft">
      <PlayerToken player={player} className="size-5 text-xs" />
      <span className="truncate">
        {player.id === meId ? 'You' : player.name} {count}
      </span>
    </span>
  ));
}

function UnsoldRow({ tile, note }: { tile: OwnableTile; note: string | null }) {
  return (
    <button
      type="button"
      data-unsold={tile.id}
      onClick={() => openTile(tile.id)}
      className="flex min-h-11 w-full items-center gap-2.5 rounded-lg bg-paper py-1 pr-2 pl-3 text-left text-ink hover:brightness-95"
    >
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate font-bold">{tile.name}</span>
        {note && <span className="block truncate text-sm font-semibold text-chilli">{note}</span>}
      </span>
      <span className="tabular flex-none text-sm text-ink-soft">{rupees(tile.price)}</span>
      <ChevronRight size={16} className="flex-none text-ink-soft" aria-hidden />
    </button>
  );
}
