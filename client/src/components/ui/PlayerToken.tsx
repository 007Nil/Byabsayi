import type { Player } from '@byabsayi/shared';
import { AVATAR_EMOJI, PLAYER_HEX } from '../../game/theme';

/** A player's avatar on a disc of their colour. Size and font size come from the caller. */
export function PlayerToken({ player, className = 'size-9 text-xl' }: { player: Pick<Player, 'avatar' | 'color'>; className?: string }) {
  return (
    <span
      aria-hidden
      className={`grid flex-none place-items-center rounded-full leading-none ring-2 ring-paper ${className}`}
      style={{ background: PLAYER_HEX[player.color] }}
    >
      {AVATAR_EMOJI[player.avatar]}
    </span>
  );
}
