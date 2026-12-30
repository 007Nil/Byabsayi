import type {
  Avatar,
  DeckName,
  GameEvent,
  GameSettings,
  GameState,
  PlayerColor,
  RoomSettings,
  RoundLimit,
  RuleErrorCode,
  TradeSide,
} from '@byabsayi/shared';

/** Server-only state. It must never be copied into a client payload; see rooms/serialize.ts. */
export interface SecretState {
  /** Card ids; index 0 is drawn next. */
  decks: Record<DeckName, string[]>;
  /** Jail-free card ids by holder, so each card returns to the deck it came from. */
  heldJailCards: Record<string, string[]>;
  /** Incremented whenever a new timed step begins. */
  stepSeq: number;
  /** When the current step expires for a connected player. */
  stepEndsAt: number;
  /** Numbers trade offers. */
  tradeSeq: number;
  /** When the last human the clock runs for disconnected, or null while it is running. */
  pausedAt: number | null;
  /** The value of `turn` when each player last asked to end the game, by player id. */
  endAsked: Record<string, number>;
}

export interface EngineState extends GameState {
  secret: SecretState;
}

export interface Rng {
  /** A die roll, 1-6. */
  die(): number;
  /** A uniform integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
}

export interface Durations {
  decisionMs: number;
  graceMs: number;
  auctionMs: number;
  /** A bid with less time than this remaining resets the clock to this. */
  auctionExtendMs: number;
  moveBaseMs: number;
  moveStepMs: number;
  cardMs: number;
}

export interface EngineDeps {
  rng: Rng;
  now: number;
  durations: Durations;
}

/** Actions a player may request over a socket. */
export type PlayerIntent = { playerId: string } & (
  | { type: 'START' }
  | { type: 'REMATCH' }
  | { type: 'ROLL' }
  | { type: 'END_TURN' }
  | { type: 'JAIL_PAY' }
  | { type: 'JAIL_USE_CARD' }
  | { type: 'BUY' }
  | { type: 'DECLINE' }
  | { type: 'BUILD'; tileId: number }
  | { type: 'SELL_BUILDING'; tileId: number }
  | { type: 'MORTGAGE'; tileId: number }
  | { type: 'UNMORTGAGE'; tileId: number }
  | { type: 'BID'; tileId: number; amount: number }
  | { type: 'PASS'; tileId: number }
  | { type: 'SETTLE_DEBT' }
  | { type: 'DECLARE_BANKRUPTCY' }
  | { type: 'TRADE_PROPOSE'; toId: string; give: TradeSide; receive: TradeSide; counterTo?: string | undefined }
  | { type: 'TRADE_RESPOND'; tradeId: string; accept: boolean }
  | { type: 'TRADE_CANCEL'; tradeId: string }
  | { type: 'PROPOSE_END' }
  | { type: 'ANSWER_END'; agree: boolean }
  /** Host only. The server chooses `botId`; the client only asks for a bot. */
  | { type: 'ADD_BOT'; botId: string }
  | { type: 'REMOVE_BOT'; botId: string }
  /** Host only. */
  | { type: 'SET_ROUND_LIMIT'; roundLimit: RoundLimit }
  | { type: 'REMOVE_PLAYER'; targetId: string }
);

/** Actions only the server itself may create. */
export type InternalAction =
  | { type: 'ADD_PLAYER'; playerId: string; name: string; avatar: Avatar; color: PlayerColor }
  | { type: 'MOVE_DONE'; deadlineId: string }
  | { type: 'CARD_DONE'; deadlineId: string }
  | { type: 'TIMEOUT'; deadlineId: string }
  | { type: 'SET_CONNECTED'; playerId: string; connected: boolean }
  /** The player left for good. */
  | { type: 'FORFEIT'; playerId: string };

export type Action = PlayerIntent | InternalAction;

export interface NewGame {
  roomCode: string;
  /** Without a round limit it is an ordinary game. */
  settings: RoomSettings & Partial<GameSettings>;
}

export interface RuleFailure {
  code: RuleErrorCode;
  message: string;
}

export type ActionResult =
  | { state: EngineState; events: GameEvent[]; error?: undefined }
  | { error: RuleFailure };

/** Thrown inside the engine to reject an action; applyAction turns it into an error result. */
export class RuleError extends Error {
  readonly code: RuleErrorCode;

  constructor(code: RuleErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
