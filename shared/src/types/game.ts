import type { SHORT_GAME_ROUNDS, STARTING_CASH_OPTIONS } from '../constants.js';
import type { Card } from './cards.js';
import type { Player } from './player.js';

/** END_TURN is transient: the server passes through it and never broadcasts it. */
export type TurnPhase =
  | 'LOBBY'
  | 'ROLL_DICE'
  | 'MOVING'
  | 'ACTION_REQUIRED'
  | 'MANAGE_PROPERTIES'
  | 'END_TURN'
  | 'GAME_OVER';

export type StartingCash = (typeof STARTING_CASH_OPTIONS)[number];

/** Null plays until one player is left. */
export type RoundLimit = typeof SHORT_GAME_ROUNDS | null;

/** Chosen when the room is created. */
export interface RoomSettings {
  startingCash: StartingCash;
  maxPlayers: number;
}

export interface GameSettings extends RoomSettings {
  /** The host can change it in the lobby. */
  roundLimit: RoundLimit;
}

export interface PropertyState {
  ownerId: string | null;
  /** 0 = empty, 1-3 houses, 4 = factory, 5 = hotel. */
  buildingLevel: number;
  mortgaged: boolean;
}

export type PartyId = string | 'BANK';
export type DebtReason = 'RENT' | 'TAX' | 'CARD' | 'JAIL_FINE';

export interface Debt {
  debtorId: string;
  creditorId: PartyId;
  amount: number;
  reason: DebtReason;
}

/** What the current player does once every queued debt is resolved. */
export type DebtResume = { kind: 'MANAGE' } | { kind: 'MOVE'; steps: number };

export interface AuctionState {
  tileId: number;
  /** 0 until the first bid. */
  highBid: number;
  highBidderId: string | null;
  bidderIds: string[];
  passedIds: string[];
  /** Each bidder's latest bid, by player id. */
  bids: Record<string, number>;
  endsAt: number;
}

export type PendingAction =
  | { type: 'BUY_OR_AUCTION'; tileId: number }
  | { type: 'AUCTION'; auction: AuctionState }
  | { type: 'CARD'; card: Card }
  /** Only debts[0] is active. */
  | { type: 'DEBT_RESOLUTION'; debts: Debt[]; resume: DebtResume };

export interface TradeSide {
  cash: number;
  tileIds: number[];
  jailFreeCards: number;
}

/** `give` and `receive` are from the proposer's point of view. */
export interface TradeOffer {
  id: string;
  fromId: string;
  toId: string;
  give: TradeSide;
  receive: TradeSide;
}

/** A trade that is no longer open. */
export interface PastTrade {
  /** The value of `GameState.turn` when it was settled. */
  turn: number;
  fromId: string;
  toId: string;
  tileIds: number[];
  accepted: boolean;
}

/** A request to end the game early, which everyone in `endVoters` has to agree to. */
export interface EndVote {
  /** Who asked, which counts as agreeing. */
  byId: string;
  /** The value of `GameState.turn` when they asked. */
  turn: number;
  /** May include players who have left since. */
  agreedIds: string[];
  /** Final: the game ends as soon as the current move, auction or debt is settled. */
  isAgreed: boolean;
}

export type DeadlineKind = 'LOBBY_GRACE' | 'MOVE' | 'CARD' | 'AUCTION' | 'DECISION';

export interface Deadline {
  id: string;
  kind: DeadlineKind;
  /** Epoch milliseconds on the server clock. */
  at: number;
}

export interface LogEntry {
  id: number;
  at: number;
  text: string;
}

export interface GameState {
  roomCode: string;
  version: number;
  settings: GameSettings;
  phase: TurnPhase;
  pending: PendingAction | null;
  /** Seat order. */
  players: Player[];
  currentPlayerId: string | null;
  dice: [number, number] | null;
  /** Consecutive doubles this turn. Above zero means another roll is due after this move. */
  doublesCount: number;
  /** Turns begun since the game started. */
  turn: number;
  /** Rounds begun since the game started. In a round everyone still in the game has one turn, in seat order. */
  round: number;
  /** Keyed by tile id; contains every ownable tile. */
  properties: Record<number, PropertyState>;
  /** Open offers. Every one of them could be carried out as the state stands. */
  trades: TradeOffer[];
  /** Oldest first, up to a limit. */
  pastTrades: PastTrade[];
  /** The open request to end the game early. Kept once the game is over if everyone agreed to it. */
  endVote: EndVote | null;
  log: LogEntry[];
  deadline: Deadline | null;
  winnerId: string | null;
}
