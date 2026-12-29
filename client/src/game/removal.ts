import type { GameState, Player } from '@byabsayi/shared';

/** Whether to offer the host to send this person away. Somebody who left for good is gone already. */
export const mayRemove = (me: Player, player: Player): boolean =>
  me.isHost && player.id !== me.id && !player.isBot && (player.connected || player.graceEndsAt !== null);

/** What removing them does right now. */
export function removalText(game: GameState, player: Player): string {
  const isPlaying = game.phase !== 'LOBBY' && game.phase !== 'GAME_OVER' && !player.bankrupt;
  return `${isPlaying ? 'A bot will play on in their seat, with all they own. ' : ''}They cannot come back to this room.`;
}
