import { getTile, type GameState, type Player, type TradeSide } from '@byabsayi/shared';
import { Star, TriangleAlert } from 'lucide-react';
import { setChanges } from '../../game/trade';
import { GROUP_COLORS, rupees } from '../../game/theme';
import { TileIcon } from '../board/TileIcon';

/** A deed's colour, or its symbol if it is not a city. */
export function DeedSwatch({ tileId, className }: { tileId: number; className: string }) {
  const tile = getTile(tileId);
  return (
    <span
      aria-hidden
      className={`grid flex-none place-items-center bg-paper-line ${className}`}
      style={tile.type === 'CITY' ? { background: GROUP_COLORS[tile.group] } : undefined}
    >
      <TileIcon tile={tile} className="size-4" />
    </span>
  );
}

const CHIP = 'inline-flex min-h-6 items-center gap-1.5 overflow-hidden rounded bg-paper pr-1.5 text-sm leading-none font-bold text-ink';

/** One side of a deal, in a line of small deeds, cash and cards. */
function DealSide({ label, side, game }: { label: string; side: TradeSide; game: GameState }) {
  const empty = side.cash === 0 && side.tileIds.length === 0 && side.jailFreeCards === 0;
  return (
    <div className="flex gap-2">
      <dt className="w-16 flex-none text-sm leading-6 text-soft">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap gap-1">
        {side.tileIds.map((id) => (
          <span key={id} className={CHIP}>
            <DeedSwatch tileId={id} className="w-5 self-stretch" />
            {getTile(id).name}
            {game.properties[id]?.mortgaged && <span className="font-normal text-chilli">mortgaged</span>}
          </span>
        ))}
        {side.cash > 0 && <span className={`${CHIP} tabular pl-1.5`}>{rupees(side.cash)}</span>}
        {side.jailFreeCards > 0 && (
          <span className={`${CHIP} pl-1.5`}>{side.jailFreeCards === 1 ? 'Jail-free card' : `${side.jailFreeCards} jail-free cards`}</span>
        )}
        {empty && <span className="text-sm leading-6 text-soft">Nothing yet</span>}
      </dd>
    </div>
  );
}

interface Props {
  game: GameState;
  me: Player;
  other: Player;
  gives: TradeSide;
  gets: TradeSide;
}

/** The whole deal from this player's side, with a warning about any colour set it completes or breaks. */
export function Deal({ game, me, other, gives, gets }: Props) {
  const changes = setChanges(game, me.id, other.id, gives, gets);
  return (
    <div className="space-y-1.5">
      <dl className="space-y-1.5">
        <DealSide label="You give" side={gives} game={game} />
        <DealSide label="You get" side={gets} game={game} />
      </dl>
      {changes.map(({ playerId, group, kind }) => {
        const mine = playerId === me.id;
        const good = mine === (kind === 'completes');
        const Icon = good ? Star : TriangleAlert;
        return (
          <p key={`${playerId}${group}`} className={`flex items-center gap-1.5 text-sm leading-tight font-semibold ${good ? 'text-marigold' : 'text-[#ffb4a8]'}`}>
            <Icon size={15} className="flex-none" aria-hidden />
            {kind === 'completes' ? 'Completes' : 'Breaks up'} {mine ? 'your' : `${other.name}’s`} {group} set
          </p>
        );
      })}
    </div>
  );
}
