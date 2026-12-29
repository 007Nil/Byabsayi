export const BOARD_SIZE = 36;
export const START_TILE_ID = 0;
export const JAIL_TILE_ID = 9;

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const STARTING_CASH_OPTIONS = [15000, 20000] as const;
/** After this many rounds a short game ends and the richest player wins. */
export const SHORT_GAME_ROUNDS = 20;

export const START_SALARY = 2000;
export const JAIL_FINE = 500;
export const MAX_JAIL_ATTEMPTS = 3;
export const MAX_CONSECUTIVE_DOUBLES = 3;
/** Building levels 1-3 are that many houses; a factory replaces the houses, and a hotel the factory. */
export const FACTORY_LEVEL = 4;
export const HOTEL_LEVEL = 5;
/** How many buildings of each kind the bank has for the whole game. */
export const BUILDING_POOL = { house: 24, factory: 10, hotel: 10 } as const;
export const MORTGAGE_INTEREST_PERCENT = 10;
/** Both the opening bid and the smallest raise. */
export const MIN_BID_INCREMENT = 100;
export const MAX_SKIPPED_TURNS = 3;
export const LOG_LIMIT = 100;
/** Settled trades remembered in the public state. */
export const PAST_TRADES_LIMIT = 40;

export const ROOM_CODE_LENGTH = 5;
/** No 0/O, 1/I/L: they are easily confused when read aloud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Counted in visible letters: see `isNameTooLong`. */
export const MAX_NAME_LENGTH = 20;
/** UTF-16 units in a name. Room for 20 letters in any script, but not for 20 of the longest emoji. */
export const MAX_NAME_UNITS = 100;
export const MAX_CHAT_LENGTH = 200;

export const AVATARS = [
  'elephant',
  'tiger',
  'peacock',
  'autorickshaw',
  'lotus',
  'kite',
  'cricket-bat',
  'steam-engine',
] as const;

export const PLAYER_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'teal', 'pink'] as const;

/** Cost to lift a mortgage: the mortgage value plus interest, rounded up. */
export function unmortgageCost(mortgageValue: number): number {
  return mortgageValue + Math.ceil((mortgageValue * MORTGAGE_INTEREST_PERCENT) / 100);
}
