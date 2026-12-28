import { buildingsAt, isOwnable, type Player, type PropertyState, type Tile } from '@byabsayi/shared';
import { buildingsText } from '../../game/deed';
import { cellOf, type Edge } from '../../game/layout';
import { GROUP_COLORS, PLAYER_HEX, rupees, SHORT_NAMES } from '../../game/theme';
import { openTile } from '../../store';
import { TileIcon } from './TileIcon';

/** Stacks band, text and owner bar from the inner edge of the board outwards. */
const DIRECTION: Record<Edge, string> = {
  bottom: 'flex-col',
  top: 'flex-col-reverse',
  left: 'flex-row-reverse',
  right: 'flex-row',
};

const PHONE_NAMES: Partial<Record<Tile['type'], string>> = {
  AIRPORT: 'Air',
  UTILITY: '',
  TAX: 'Tax',
  START: 'Start',
  JAIL: 'Jail',
  CLUB: 'Club',
  GO_TO_JAIL: 'Go to Jail',
  CHANCE: '',
  COMMUNITY_CHEST: '',
};

function describe(tile: Tile, property: PropertyState | undefined, owner: Player | undefined): string {
  const parts = [tile.name];
  if (isOwnable(tile)) {
    parts.push(rupees(tile.price), owner ? `owned by ${owner.name}` : 'for sale');
    if (property?.mortgaged) parts.push('mortgaged');
    if (property?.buildingLevel) parts.push(buildingsText(property.buildingLevel));
  }
  return parts.join(', ');
}

interface Props {
  tile: Tile;
  property: PropertyState | undefined;
  owner: Player | undefined;
  active: boolean;
}

export function BoardTile({ tile, property, owner, active }: Props) {
  const { row, col, edge, corner } = cellOf(tile.id);
  const sideways = edge === 'left' || edge === 'right';
  const ownerColor = owner && PLAYER_HEX[owner.color];
  const mortgaged = property?.mortgaged ?? false;
  const shortName = SHORT_NAMES[tile.id] ?? PHONE_NAMES[tile.type] ?? tile.name;

  return (
    <button
      type="button"
      aria-label={describe(tile, property, owner)}
      data-tile={tile.id}
      onClick={() => openTile(tile.id)}
      className={`relative flex overflow-hidden bg-paper text-ink hover:brightness-95 focus-visible:z-10 focus-visible:outline-offset-[-3px] ${corner ? 'flex-col' : DIRECTION[edge]}`}
      style={{
        gridRow: row,
        gridColumn: col,
        ...(ownerColor && { background: `color-mix(in srgb, ${ownerColor} 16%, var(--color-paper))` }),
      }}
    >
      {tile.type === 'CITY' && (
        <span
          className={`flex flex-none items-center justify-center gap-[0.25cqw] ${sideways ? 'w-[2.7cqw] flex-col' : 'h-[2.7cqw]'}`}
          style={{ background: GROUP_COLORS[tile.group] }}
        >
          <Buildings buildingLevel={property?.buildingLevel ?? 0} />
        </span>
      )}
      <span
        className={`flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-[0.3cqw] p-[0.3cqw] text-center leading-[1.1] ${mortgaged ? 'mortgaged' : ''}`}
      >
        <TileIcon tile={tile} className={corner ? 'size-[5.5cqw]' : 'size-[4cqw] @2xl/board:size-[2.7cqw]'} />
        {shortName && (
          <span className={`font-bold @2xl/board:hidden ${corner ? 'text-[2.8cqw]' : 'text-[2.55cqw]'}`}>{shortName}</span>
        )}
        <span className={`hidden font-bold @2xl/board:block ${corner ? 'text-[1.75cqw]' : 'text-[max(10px,1.42cqw)]'}`}>{tile.name}</span>
        <span className="tabular hidden text-[max(10px,1.4cqw)] text-ink-soft @2xl/board:block">
          {mortgaged ? 'Mortgaged' : isOwnable(tile) ? rupees(tile.price) : tile.type === 'TAX' ? `Pay ${rupees(tile.amount)}` : null}
        </span>
      </span>
      {ownerColor && <span className={`flex-none ${sideways ? 'w-[1.1cqw]' : 'h-[1.1cqw]'}`} style={{ background: ownerColor }} />}
      {active && <span className="pointer-events-none absolute inset-0 border-[0.6cqw] border-marigold motion-safe:animate-pulse" />}
    </button>
  );
}

function Buildings({ buildingLevel }: { buildingLevel: number }) {
  const { tier, count } = buildingsAt(buildingLevel);
  if (tier === 'hotel') {
    return <span data-hotel className="size-[2cqw] rotate-45 border-[0.3cqw] border-white bg-chilli" />;
  }
  if (tier === 'factory') {
    // A chimney and a saw-tooth roof: a different outline from the houses and the hotel, not just another colour.
    return (
      <svg data-factory viewBox="0 0 12 10" className="h-[2cqw] w-[2.4cqw] flex-none fill-ink stroke-white" strokeLinejoin="round" aria-hidden>
        <path d="M1 9V1h2.5v4L7 2.5V5l4-2.5V9z" />
      </svg>
    );
  }
  return Array.from({ length: count }, (_, i) => (
    <span key={i} data-house className="size-[1.5cqw] rounded-[0.3cqw] border border-white bg-leaf" />
  ));
}
