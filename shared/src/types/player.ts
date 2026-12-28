import type { AVATARS, PLAYER_COLORS } from '../constants.js';

export type Avatar = (typeof AVATARS)[number];
export type PlayerColor = (typeof PLAYER_COLORS)[number];

export interface Player {
  id: string;
  name: string;
  avatar: Avatar;
  color: PlayerColor;
  isBot: boolean;
  isHost: boolean;
  connected: boolean;
  /** When a disconnected player's grace period ends. Null while connected or after leaving for good. */
  graceEndsAt: number | null;
  cash: number;
  position: number;
  jail: { inJail: boolean; attempts: number };
  jailFreeCards: number;
  bankrupt: boolean;
  /** Final position, 1 for the winner. Null while still playing. */
  place: number | null;
  /** Consecutive turns skipped while disconnected; reset on reconnect. */
  skippedTurns: number;
}
