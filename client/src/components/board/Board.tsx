import { BOARD, type GameState, type Player } from '@byabsayi/shared';
import { GRID_TEMPLATE } from '../../game/layout';
import { litTiles } from '../../game/spotlight';
import { useStore } from '../../store';
import { Centre } from './Centre';
import { BoardTile } from './BoardTile';
import { Tokens } from './Tokens';

/** Fills the width it is given and stays square. Everything inside scales with it. */
export function Board({ game, me }: { game: GameState; me: Player }) {
  const animating = useStore((s) => s.animating);
  const spotlight = useStore((s) => s.spotlight);
  const lit = litTiles(game.properties, spotlight);
  const { pending } = game;
  const activeTile = animating
    ? null
    : pending?.type === 'BUY_OR_AUCTION'
      ? pending.tileId
      : pending?.type === 'AUCTION'
        ? pending.auction.tileId
        : null;

  return (
    <div className="@container/board relative aspect-square w-full bg-ink p-px shadow-2xl">
      <div className="relative grid size-full gap-px" style={{ gridTemplate: `${GRID_TEMPLATE} / ${GRID_TEMPLATE}` }}>
        {/* First in the document, so the keyboard reaches the actions before 36 tiles. */}
        <section aria-label="Table" className="jaali overflow-hidden" style={{ gridArea: '2 / 2 / span 8 / span 8' }}>
          <Centre game={game} me={me} />
        </section>
        {BOARD.map((tile) => {
          const property = game.properties[tile.id];
          return (
            <BoardTile
              key={tile.id}
              tile={tile}
              property={property}
              owner={game.players.find((p) => p.id === property?.ownerId)}
              active={tile.id === activeTile}
              dimmed={lit !== null && !lit.has(tile.id) && tile.id !== activeTile}
            />
          );
        })}
        <Tokens players={game.players} currentId={game.currentPlayerId} />
      </div>
    </div>
  );
}
