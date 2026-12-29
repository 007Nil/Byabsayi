import {
  bankStock,
  buildingsAt,
  COLOR_GROUPS,
  HOTEL_LEVEL,
  isOwnable,
  saleValue,
  tierCost,
  unmortgageCost,
  type GameState,
  type OwnableTile,
  type Player,
  type Tile,
} from '@byabsayi/shared';
import { deedActions, type DeedAction } from '../../game/availability';
import { buildingsText, deedHint, describeSpecial, rentTiers } from '../../game/deed';
import { GROUP_COLORS, rupees } from '../../game/theme';
import { send } from '../../net/client';
import { useStore } from '../../store';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { PlayerToken } from '../ui/PlayerToken';
import { useAction } from './actions/useAction';
import { TileIcon } from './TileIcon';

interface Props {
  tile: Tile;
  game: GameState;
  me: Player;
  onClose: () => void;
}

export function DeedDialog({ tile, game, me, onClose }: Props) {
  return (
    <Dialog label={tile.name} onClose={onClose} className="bg-paper! text-ink!">
      {isOwnable(tile) ? (
        <TitleDeed tile={tile} game={game} me={me} />
      ) : (
        <div className="p-6 text-center">
          <TileIcon tile={tile} className="mx-auto size-14" />
          <h2 className="mt-2 font-display text-2xl font-bold">{tile.name}</h2>
          <p className="mt-1 text-lg text-ink-soft">{describeSpecial(tile)}</p>
        </div>
      )}
    </Dialog>
  );
}

function TitleDeed({ tile, game, me }: { tile: OwnableTile; game: GameState; me: Player }) {
  const property = game.properties[tile.id];
  const owner = game.players.find((p) => p.id === property?.ownerId);
  const buildingLevel = property?.buildingLevel ?? 0;
  const band = tile.type === 'CITY' ? GROUP_COLORS[tile.group] : '#3b4a4a';
  const stock = bankStock(game.properties);
  const costs: [label: string, amount: number, note?: string][] = [
    ['Price', tile.price],
    ...(tile.type === 'CITY'
      ? ([
          ['Each house', COLOR_GROUPS[tile.group].house, `bank has ${stock.house} left`],
          ['Factory', COLOR_GROUPS[tile.group].factory, `bank has ${stock.factory} left`],
          ['Hotel', COLOR_GROUPS[tile.group].hotel, `bank has ${stock.hotel} left`],
        ] satisfies [string, number, string][])
      : []),
    ['Mortgage value', tile.mortgageValue],
    ['To redeem', unmortgageCost(tile.mortgageValue)],
  ];

  return (
    <>
      <header className="px-12 py-3 text-center text-white" style={{ background: band }}>
        {/* The darker strip keeps white text readable on every group colour. */}
        <div className="rounded-lg bg-black/45 px-2 py-1.5">
          <p className="text-sm leading-tight">Title deed</p>
          <h2 className="font-display text-2xl leading-tight font-bold">{tile.name}</h2>
        </div>
      </header>
      <div className="space-y-3 p-4">
        <p className="flex min-h-8 items-center justify-center gap-2 text-center font-semibold">
          {owner ? (
            <>
              <PlayerToken player={owner} className="size-7 text-base" />
              {owner.id === me.id ? 'You own this' : `Owned by ${owner.name}`}
              {property?.mortgaged && ', mortgaged'}
              {buildingLevel > 0 && `, ${buildingsText(buildingLevel)}`}
            </>
          ) : game.phase === 'GAME_OVER' ? (
            'Not sold'
          ) : (
            'Not sold yet. Land on it to buy it, or win it at auction.'
          )}
        </p>
        {property?.mortgaged && (
          <div className="text-center leading-snug">
            <p className="text-chilli">No rent is due while mortgaged.</p>
            {/* Up here, because the buttons may be below the edge of a phone's screen. */}
            <p className="tabular">{deedHint(game, me.id, tile)}</p>
          </div>
        )}

        <table className="tabular w-full">
          <caption className="sr-only">Rent</caption>
          <tbody>
            {rentTiers(game, tile).map((tier) => (
              <tr key={tier.label} aria-current={tier.current || undefined} className={tier.current ? 'bg-marigold/35 font-bold' : ''}>
                <th scope="row" className={`rounded-l-md roomy:py-0.5 pl-2 text-left ${tier.current ? 'font-bold' : 'font-normal'}`}>
                  {tier.label}
                  {tier.current && <span className="sr-only"> (now)</span>}
                </th>
                <td className="rounded-r-md roomy:py-0.5 pr-2 text-right">{tier.text}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="tabular border-t border-paper-line pt-2 leading-tight roomy:leading-normal">
          {costs.map(([label, amount, note]) => (
            <div key={label} className="flex justify-between px-2 text-ink-soft">
              <dt>
                {label}
                {note && <span className="text-sm"> ({note})</span>}
              </dt>
              <dd>{rupees(amount)}</dd>
            </div>
          ))}
        </dl>

        {owner?.id === me.id && game.phase !== 'GAME_OVER' && <DeedControls tile={tile} game={game} me={me} />}
      </div>
    </>
  );
}

function DeedControls({ tile, game, me }: { tile: OwnableTile; game: GameState; me: Player }) {
  const { busy, run } = useAction();
  const animating = useStore((s) => s.animating);
  const allowed = deedActions(game, me.id, tile.id);
  const property = game.properties[tile.id];
  const mortgaged = property?.mortgaged ?? false;
  const hint = mortgaged ? null : deedHint(game, me.id, tile);
  const { id: tileId } = tile;
  // Both buttons always show a price, even where there is nothing to sell or no more to build.
  const level = property?.buildingLevel ?? 0;
  const nextLevel = Math.min(level + 1, HOTEL_LEVEL);

  const control = (action: DeedAction, label: string, amount: string, request: () => Promise<unknown>) => (
    <Button
      key={action}
      variant={action === 'build' || action === 'unmortgage' ? 'primary' : 'secondary'}
      className={`tabular flex-col gap-0! px-2 leading-tight ${action === 'unmortgage' ? 'col-span-2' : ''}`}
      disabled={busy || animating || !allowed.has(action)}
      onClick={() => run(request)}
    >
      {label}
      <span className="text-sm font-semibold opacity-90">{amount}</span>
    </Button>
  );

  return (
    <div className="border-t border-paper-line pt-3">
      <p className="tabular mb-2 text-center">
        Your cash: <strong>{rupees(me.cash)}</strong>
      </p>
      <div className="grid grid-cols-2 gap-2">
        {/* Redeeming is the only thing to do with a mortgaged deed. */}
        {tile.type === 'CITY' && !mortgaged && [
          control('build', `Build ${buildingsAt(nextLevel).tier}`, `Pay ${rupees(tierCost(tile.group, nextLevel))}`, () =>
            send('property:build', { tileId }),
          ),
          control('sellBuilding', 'Sell building', `Get ${rupees(saleValue(tile.group, Math.max(level, 1)))}`, () => send('property:sellBuilding', { tileId })),
        ]}
        {mortgaged
          ? control('unmortgage', 'Redeem', `Pay ${rupees(unmortgageCost(tile.mortgageValue))}`, () => send('property:unmortgage', { tileId }))
          : control('mortgage', 'Mortgage', `Get ${rupees(tile.mortgageValue)}`, () => send('property:mortgage', { tileId }))}
      </div>
      {hint && <p className="mt-2 text-center text-sm text-ink-soft">{hint}</p>}
    </div>
  );
}
