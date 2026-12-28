import type { GameState } from '@byabsayi/shared';
import { useSecondsLeft } from './hooks';

const HURRY_SECONDS = 10;

/** When the player who has to decide runs out of time, or null while nobody does. */
export const decisionDeadline = (game: GameState): number | null => (game.deadline?.kind === 'DECISION' ? game.deadline.at : null);

export function Countdown({ at }: { at: number | null }) {
  const seconds = useSecondsLeft(at);
  if (seconds === null) return null;
  return (
    <span
      role="timer"
      aria-label={`${seconds} seconds left`}
      className={`tabular rounded-md px-2 font-display text-lg font-bold @2xl/board:text-2xl ${seconds <= HURRY_SECONDS ? 'bg-chilli text-white' : 'bg-ground text-paper'}`}
    >
      {seconds}
    </span>
  );
}
