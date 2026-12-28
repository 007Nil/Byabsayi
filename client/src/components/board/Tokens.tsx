import type { Player } from '@byabsayi/shared';
import { motion, useReducedMotion } from 'framer-motion';
import { cellOf, tileCentre } from '../../game/layout';
import { STEP_MS } from '../../game/timeline';
import { useStore } from '../../store';
import { PlayerToken } from '../ui/PlayerToken';

/** Distance between tokens sharing a tile, as a percentage of the board. */
const SPREAD = 3.6;

/** Offset of one of `count` tokens on a tile: two across the narrow way, up to three along the deep way. */
function fanOut(index: number, count: number, sideways: boolean): { x: number; y: number } {
  const perLine = Math.min(count, 2);
  const lines = Math.ceil(count / 2);
  const across = ((index % 2) - (perLine - 1) / 2) * SPREAD;
  const along = (Math.floor(index / 2) - (lines - 1) / 2) * SPREAD;
  return sideways ? { x: along, y: across } : { x: across, y: along };
}

/** Players' tokens, drawn over the board so they can walk from tile to tile. */
export function Tokens({ players, currentId }: { players: Player[]; currentId: string | null }) {
  const positions = useStore((s) => s.positions);
  const reduced = useReducedMotion();
  const present = players.filter((p) => !p.bankrupt);

  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {present.map((player) => {
        const tileId = positions[player.id] ?? player.position;
        const sharing = present.filter((p) => (positions[p.id] ?? p.position) === tileId);
        const { edge } = cellOf(tileId);
        const centre = tileCentre(tileId);
        const offset = fanOut(sharing.indexOf(player), sharing.length, edge === 'left' || edge === 'right');
        const isCurrent = player.id === currentId;
        return (
          <motion.div
            key={player.id}
            data-token={player.id}
            data-at={tileId}
            className="absolute size-[5cqw] -translate-1/2 @2xl/board:size-[3.7cqw]"
            style={{ zIndex: isCurrent ? 2 : 1 }}
            initial={false}
            animate={{ left: `${centre.x + offset.x}%`, top: `${centre.y + offset.y}%` }}
            transition={{ duration: reduced ? 0 : (STEP_MS * 0.85) / 1000, ease: 'easeInOut' }}
          >
            <PlayerToken
              player={player}
              className={`size-full text-[3cqw] shadow-[0_2px_5px_rgb(0_0_0/0.5)] @2xl/board:text-[2.3cqw] ${isCurrent ? 'outline-2 outline-offset-1 outline-ink' : ''}`}
            />
          </motion.div>
        );
      })}
    </div>
  );
}
