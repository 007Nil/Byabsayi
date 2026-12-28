export type DeckName = 'CHANCE' | 'COMMUNITY_CHEST';

export type CardEffect =
  /** Positive: the bank pays the player. Negative: the player pays the bank. */
  | { type: 'MONEY'; amount: number }
  /** Positive: every other player pays the drawer. Negative: the drawer pays every other player. */
  | { type: 'MONEY_EACH_PLAYER'; amount: number }
  | { type: 'MOVE_TO'; tileId: number }
  | { type: 'MOVE_BY'; steps: number }
  | { type: 'GO_TO_JAIL' }
  | { type: 'JAIL_FREE' }
  | { type: 'REPAIRS'; perHouse: number; perFactory: number; perHotel: number };

export interface Card {
  id: string;
  deck: DeckName;
  text: string;
  effect: CardEffect;
}
