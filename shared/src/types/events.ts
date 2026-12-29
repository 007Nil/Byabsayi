import type { Card } from './cards.js';
import type { DebtReason, GameSettings, GameState, PartyId, TradeOffer, TradeSide } from './game.js';
import type { Avatar, PlayerColor } from './player.js';

export type MoneyReason =
  | DebtReason
  | 'START_SALARY'
  | 'PURCHASE'
  | 'AUCTION'
  | 'BUILD'
  | 'SELL_BUILDING'
  | 'MORTGAGE'
  | 'UNMORTGAGE'
  | 'TRADE'
  | 'BANKRUPTCY';

export type TradeEndReason =
  /** The proposer took it back. */
  | 'WITHDRAWN'
  /** The proposer sent the same player a new offer. */
  | 'REPLACED'
  /** The recipient answered with an offer of their own. */
  | 'COUNTERED'
  | 'TURN_ENDED'
  | 'PLAYER_LEFT'
  /** Something it promised was spent, sold, mortgaged or redeemed. */
  | 'CHANGED';

/** Things that happened during one server action, in order. For animation, sound and feeds. */
export type GameEvent =
  | { type: 'PLAYER_JOINED'; playerId: string }
  | { type: 'PLAYER_LEFT'; playerId: string }
  | { type: 'CONNECTION_CHANGED'; playerId: string; connected: boolean }
  | { type: 'HOST_CHANGED'; playerId: string }
  | { type: 'GAME_STARTED' }
  /** The host took the group of a finished game back to the lobby. */
  | { type: 'LOBBY_REOPENED' }
  | { type: 'TURN_STARTED'; playerId: string }
  | { type: 'TURN_SKIPPED'; playerId: string }
  | { type: 'EXTRA_ROLL'; playerId: string }
  | { type: 'DICE_ROLLED'; playerId: string; dice: [number, number] }
  | { type: 'MOVED'; playerId: string; from: number; to: number; steps: number }
  | { type: 'JAILED'; playerId: string }
  | { type: 'LEFT_JAIL'; playerId: string; how: 'PAID' | 'CARD' | 'DOUBLES' }
  /** Every change to any wallet after the game starts is reported here exactly once. */
  | { type: 'MONEY'; from: PartyId; to: PartyId; amount: number; reason: MoneyReason; tileId?: number }
  | { type: 'CARD_DRAWN'; playerId: string; card: Card }
  | { type: 'JAIL_CARD_GAINED'; playerId: string }
  | { type: 'PROPERTY_ACQUIRED'; playerId: string; tileId: number; price: number }
  | { type: 'AUCTION_STARTED'; tileId: number }
  | { type: 'AUCTION_BID'; tileId: number; playerId: string; amount: number }
  | { type: 'AUCTION_PASSED'; tileId: number; playerId: string }
  | { type: 'AUCTION_ENDED'; tileId: number; winnerId: string | null; amount: number }
  | { type: 'BUILDING_CHANGED'; playerId: string; tileId: number; buildingLevel: number }
  | { type: 'MORTGAGE_CHANGED'; playerId: string; tileId: number; mortgaged: boolean }
  | { type: 'TRADE_PROPOSED'; trade: TradeOffer; isCounter: boolean }
  | { type: 'TRADE_ACCEPTED'; trade: TradeOffer }
  | { type: 'TRADE_DECLINED'; trade: TradeOffer }
  | { type: 'TRADE_CANCELLED'; trade: TradeOffer; reason: TradeEndReason }
  | { type: 'DEBT_OWED'; debtorId: string; creditorId: PartyId; amount: number }
  | { type: 'PLAYER_BANKRUPT'; playerId: string; creditorId: PartyId }
  | { type: 'GAME_OVER'; winnerId: string };

export type RuleErrorCode =
  | 'WRONG_PHASE'
  | 'NOT_YOUR_TURN'
  | 'NOT_HOST'
  | 'NOT_ENOUGH_PLAYERS'
  | 'ROOM_FULL'
  | 'NAME_TAKEN'
  | 'COLOR_TAKEN'
  | 'GAME_IN_PROGRESS'
  | 'INSUFFICIENT_FUNDS'
  | 'INVALID_TILE'
  | 'NOT_OWNER'
  | 'NOT_ALLOWED'
  | 'AUCTION_CLOSED'
  | 'BID_TOO_LOW'
  | 'INVALID_TRADE'
  | 'TRADE_CLOSED';

export type ErrorCode =
  | RuleErrorCode
  | 'INVALID_PAYLOAD'
  | 'ROOM_NOT_FOUND'
  | 'INVALID_TOKEN'
  | 'NOT_IN_ROOM'
  | 'ALREADY_IN_ROOM'
  | 'RATE_LIMITED'
  | 'SERVER_BUSY'
  | 'INTERNAL';

export interface AckFailure {
  ok: false;
  code: ErrorCode;
  message: string;
  /** Present when code is COLOR_TAKEN. */
  freeColors?: PlayerColor[];
}

export type AckResult<T = void> = ([T] extends [void] ? { ok: true } : { ok: true; data: T }) | AckFailure;
export type Ack<T = void> = (result: AckResult<T>) => void;

export interface PlayerProfile {
  name: string;
  avatar: Avatar;
  color: PlayerColor;
}

export interface SeatCredentials {
  roomCode: string;
  playerId: string;
  /** Secret. Keep it in localStorage and send it only in room:rejoin. */
  playerToken: string;
}

export interface ClientToServerEvents {
  'room:create': (payload: PlayerProfile & { settings: GameSettings }, ack: Ack<SeatCredentials>) => void;
  'room:join': (payload: PlayerProfile & { roomCode: string }, ack: Ack<SeatCredentials>) => void;
  'room:rejoin': (
    payload: { roomCode: string; playerToken: string },
    ack: Ack<{ playerId: string; state: GameState }>,
  ) => void;
  'room:leave': (ack: Ack) => void;
  'room:start': (ack: Ack) => void;
  /** Host only, before the game starts. */
  'room:addBot': (ack: Ack) => void;
  'room:removeBot': (payload: { playerId: string }, ack: Ack) => void;
  /** Host only, once the game is over: back to the lobby with everyone who is still here. */
  'room:rematch': (ack: Ack) => void;
  'turn:roll': (ack: Ack) => void;
  'turn:end': (ack: Ack) => void;
  'jail:pay': (ack: Ack) => void;
  'jail:useCard': (ack: Ack) => void;
  'property:buy': (ack: Ack) => void;
  'property:decline': (ack: Ack) => void;
  'property:build': (payload: { tileId: number }, ack: Ack) => void;
  'property:sellBuilding': (payload: { tileId: number }, ack: Ack) => void;
  'property:mortgage': (payload: { tileId: number }, ack: Ack) => void;
  'property:unmortgage': (payload: { tileId: number }, ack: Ack) => void;
  'auction:bid': (payload: { tileId: number; amount: number }, ack: Ack) => void;
  'auction:pass': (payload: { tileId: number }, ack: Ack) => void;
  /** With `counterTo`, the offer replaces the one it answers. */
  'trade:propose': (payload: { toId: string; give: TradeSide; receive: TradeSide; counterTo?: string | undefined }, ack: Ack) => void;
  'trade:respond': (payload: { tradeId: string; accept: boolean }, ack: Ack) => void;
  'trade:cancel': (payload: { tradeId: string }, ack: Ack) => void;
  'debt:settle': (ack: Ack) => void;
  'debt:bankrupt': (ack: Ack) => void;
  'chat:send': (payload: { text: string }, ack: Ack) => void;
}

export interface GameUpdate {
  /** Server clock when sent, for correcting countdowns. */
  serverNow: number;
  state: GameState;
  /** Empty for the snapshot sent after a rejoin. */
  events: GameEvent[];
}

export interface ChatMessage {
  id: string;
  playerId: string;
  name: string;
  text: string;
  at: number;
}

/** Why the server closed a room its players had not finished with. */
export type RoomClosedReason =
  /** Nobody started the game in time. */
  'LOBBY_EXPIRED';

export interface ServerToClientEvents {
  /** Sent once on connecting: the build of the web client that the server has now. A page from another build is out of date. */
  'server:build': (buildId: string) => void;
  'game:update': (update: GameUpdate) => void;
  'chat:message': (message: ChatMessage) => void;
  /** This seat was taken over by a newer connection. */
  'session:replaced': () => void;
  /** The room is gone, and this connection has no seat any more. */
  'room:closed': (reason: RoomClosedReason) => void;
}
