import {
  AVATARS,
  BOARD_SIZE,
  DECKS,
  getCard,
  HOTEL_LEVEL,
  LOG_LIMIT,
  MAX_PLAYERS,
  MIN_PLAYERS,
  OWNABLE_TILES,
  PAST_TRADES_LIMIT,
  PLAYER_COLORS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SHORT_GAME_ROUNDS,
  STARTING_CASH_OPTIONS,
  type Card,
  type DeckName,
} from '@byabsayi/shared';
import { z } from 'zod';
import type { EngineState } from '../engine/types.js';
import { BROWSER_ID, MAX_REMOVED } from './browserId.js';

/*
 * What a saved game must look like before the engine may continue it. The schema covers the shape and
 * `inconsistency` covers what the engine takes for granted, so that a damaged file is refused at
 * start-up instead of failing in the middle of a game.
 */

const id = z.string().min(1).max(40);
const count = z.int().min(0);
const time = z.number().min(0);
const tileId = z.int().min(0).max(BOARD_SIZE - 1);
const text = z.string().max(4_000);

const player = z.object({
  id,
  name: z.string().min(1).max(400),
  avatar: z.enum(AVATARS),
  color: z.enum(PLAYER_COLORS),
  isBot: z.boolean(),
  isHost: z.boolean(),
  connected: z.boolean(),
  graceEndsAt: time.nullable(),
  cash: count,
  position: tileId,
  jail: z.object({ inJail: z.boolean(), attempts: count }),
  jailFreeCards: count,
  bankrupt: z.boolean(),
  place: z.int().min(1).max(MAX_PLAYERS).nullable(),
  skippedTurns: count,
});

const auction = z.object({
  tileId,
  highBid: count,
  highBidderId: id.nullable(),
  bidderIds: z.array(id).max(MAX_PLAYERS),
  passedIds: z.array(id).max(MAX_PLAYERS),
  bids: z.record(id, count),
  endsAt: time,
});

const CARD_IDS = new Set(Object.values(DECKS).flatMap((deck) => deck.map((card) => card.id)));
const cardId = z.string().refine((value) => CARD_IDS.has(value), 'unknown card');
/** Only the card's id is trusted. What it says and does comes from the game's own data. */
const card = z.object({ id: cardId }).transform((saved): Card => getCard(saved.id));

const debt = z.object({
  debtorId: id,
  creditorId: id,
  amount: z.int().positive(),
  reason: z.enum(['RENT', 'TAX', 'CARD', 'JAIL_FINE']),
});

const pending = z.discriminatedUnion('type', [
  z.object({ type: z.literal('BUY_OR_AUCTION'), tileId }),
  z.object({ type: z.literal('AUCTION'), auction }),
  z.object({ type: z.literal('CARD'), card }),
  z.object({
    type: z.literal('DEBT_RESOLUTION'),
    debts: z.array(debt).min(1).max(MAX_PLAYERS),
    resume: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('MANAGE') }),
      z.object({ kind: z.literal('MOVE'), steps: z.int().min(1).max(12) }),
    ]),
  }),
]);

const tradeSide = z.object({ cash: count, tileIds: z.array(tileId).max(OWNABLE_TILES.length), jailFreeCards: count });
const die = z.int().min(1).max(6);

const engineShape = z.object({
  roomCode: z.string().regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`)),
  version: count,
  settings: z.object({
    startingCash: z.literal(STARTING_CASH_OPTIONS),
    maxPlayers: z.int().min(MIN_PLAYERS).max(MAX_PLAYERS),
    // Files from before short games existed have neither this nor `round`.
    roundLimit: z.literal(SHORT_GAME_ROUNDS).nullable().default(null),
  }),
  phase: z.enum(['LOBBY', 'ROLL_DICE', 'MOVING', 'ACTION_REQUIRED', 'MANAGE_PROPERTIES', 'GAME_OVER']),
  pending: pending.nullable(),
  players: z.array(player).min(1).max(MAX_PLAYERS),
  currentPlayerId: id.nullable(),
  dice: z.tuple([die, die]).nullable(),
  doublesCount: count,
  turn: count,
  round: count.optional(),
  properties: z.record(
    z.string(),
    z.object({ ownerId: id.nullable(), buildingLevel: z.int().min(0).max(HOTEL_LEVEL), mortgaged: z.boolean() }),
  ),
  trades: z.array(z.object({ id, fromId: id, toId: id, give: tradeSide, receive: tradeSide })).max(2 * MAX_PLAYERS),
  pastTrades: z
    .array(z.object({ turn: count, fromId: id, toId: id, tileIds: z.array(tileId), accepted: z.boolean() }))
    .max(PAST_TRADES_LIMIT),
  // Files from before games could be ended early have neither this nor `endAsked`.
  endVote: z.object({ byId: id, turn: count, agreedIds: z.array(id).max(MAX_PLAYERS), isAgreed: z.boolean() }).nullable().default(null),
  log: z.array(z.object({ id: count, at: time, text })).max(LOG_LIMIT),
  deadline: z.object({ id: z.string().max(80), kind: z.enum(['LOBBY_GRACE', 'MOVE', 'CARD', 'AUCTION', 'DECISION']), at: time }).nullable(),
  winnerId: id.nullable(),
  secret: z.object({
    decks: z.object({ CHANCE: z.array(cardId), COMMUNITY_CHEST: z.array(cardId) }),
    heldJailCards: z.record(id, z.array(cardId)),
    stepSeq: count,
    stepEndsAt: time,
    tradeSeq: count,
    pausedAt: time.nullable(),
    endAsked: z.record(id, count).default({}),
  }),
});

/**
 * Such a game is in no earlier round than this, and in exactly this one if nobody has gone out. Without a
 * limit nothing depends on it.
 */
const earliestRound = (turn: number, seats: number): number => Math.ceil(turn / seats);

const engineState = engineShape.transform((state) => ({
  ...state,
  round: state.round ?? earliestRound(state.turn, state.players.length),
})) satisfies z.ZodType<EngineState>;

/** Everything needed to carry on with one room. */
export interface SavedRoom {
  /** Address key of whoever created it, for the limit on rooms per address. */
  creator: string;
  /** Seat tokens by player id. */
  tokens: Record<string, string>;
  /** Browser ids by player id, for the seats where they are known. */
  browsers: Record<string, string>;
  /** Browser ids of those the host removed. */
  removed: string[];
  state: EngineState;
}

const browser = z.string().regex(BROWSER_ID);

const savedRoom = z.object({
  creator: z.string().min(1).max(100),
  tokens: z.record(id, z.string().min(20).max(200)),
  // Missing in files from before players could be removed.
  browsers: z.record(id, browser).default({}),
  removed: z.array(browser).max(MAX_REMOVED).default([]),
  state: engineState,
}) satisfies z.ZodType<SavedRoom>;

const isUnique = (values: readonly unknown[]): boolean => new Set(values).size === values.length;

/** What the engine relies on and the saved state breaks, or null if there is nothing. */
function inconsistency({ tokens, browsers, state }: SavedRoom): string | null {
  const { players, phase, properties, secret } = state;
  const find = (playerId: string | null) => players.find((p) => p.id === playerId);
  const areActive = (ids: string[]): boolean => ids.every((playerId) => find(playerId)?.bankrupt === false);

  if (!isUnique(players.map((p) => p.id))) return 'two players share an id';
  if (Object.keys(tokens).length === 0 || !isUnique(Object.values(tokens))) return 'seat tokens are missing or repeated';
  if (Object.keys(tokens).some((playerId) => find(playerId)?.isBot !== false)) return 'a seat token belongs to nobody';
  if (Object.keys(browsers).some((playerId) => tokens[playerId] === undefined)) return 'a browser is known for a seat without a token';
  if (players.filter((p) => p.isHost).length > 1) return 'there are two hosts';

  if (Object.keys(properties).length !== OWNABLE_TILES.length) return 'deeds are missing';
  for (const tile of OWNABLE_TILES) {
    const property = properties[tile.id];
    if (!property) return 'deeds are missing';
    const { ownerId, buildingLevel, mortgaged } = property;
    if (ownerId === null ? buildingLevel > 0 || mortgaged : !areActive([ownerId])) return 'a deed has the wrong owner';
    if (buildingLevel > 0 && tile.type !== 'CITY') return 'a building stands where none can';
  }

  const { CHANCE, COMMUNITY_CHEST } = secret.decks;
  const isFrom = (deck: DeckName) => (cardId: string) => getCard(cardId).deck === deck;
  if (!CHANCE.every(isFrom('CHANCE')) || !COMMUNITY_CHEST.every(isFrom('COMMUNITY_CHEST'))) return 'a card is in the wrong deck';
  const held = secret.heldJailCards;
  if (!isUnique([...CHANCE, ...COMMUNITY_CHEST, ...Object.values(held).flat()])) return 'a card exists twice';
  if (players.some((p) => (held[p.id] ?? []).length !== p.jailFreeCards)) return 'jail-free cards do not add up';

  const { round, turn, settings } = state;
  if (phase === 'LOBBY' ? round !== 0 : round < earliestRound(turn, players.length) || round > turn) return 'the round does not fit the turn';
  if (settings.roundLimit !== null && round > settings.roundLimit) return 'the game went on after its last round';

  const { endVote } = state;
  if (Object.entries(secret.endAsked).some(([playerId, asked]) => !find(playerId) || asked > turn)) return 'a request to end the game does not fit';
  if (endVote) {
    const { byId, agreedIds, isAgreed } = endVote;
    if (phase === 'LOBBY' || endVote.turn > turn) return 'a vote to end the game does not fit the turn';
    if (!isUnique(agreedIds) || !agreedIds.includes(byId) || !agreedIds.every(find)) return 'a vote to end the game counts the wrong players';
    if (phase === 'GAME_OVER' && !isAgreed) return 'a vote is open after the game';
  }

  if (phase === 'LOBBY') return state.pending || state.currentPlayerId !== null || state.trades.length > 0 ? 'the lobby is in play' : null;
  if (!find(state.currentPlayerId)) return 'nobody has the turn';
  const active = players.filter((p) => !p.bankrupt);
  if (phase === 'GAME_OVER') {
    if (find(state.winnerId)?.bankrupt !== false || state.pending || state.trades.length > 0) return 'the game is not really over';
    return active.length > 1 && round !== settings.roundLimit && !endVote?.isAgreed ? 'the game ended with several players left' : null;
  }
  if (active.length < 2) return 'too few players are left';
  if ((phase === 'ACTION_REQUIRED') !== (state.pending !== null)) return `the pending action does not fit ${phase}`;

  const { pending } = state;
  switch (pending?.type) {
    case 'BUY_OR_AUCTION':
      if (properties[pending.tileId]?.ownerId !== null) return 'the deed on offer is not for sale';
      break;
    case 'AUCTION': {
      const { auction } = pending;
      if (properties[auction.tileId]?.ownerId !== null) return 'the deed at auction is not for sale';
      const bidders = [...auction.bidderIds, ...auction.passedIds, ...Object.keys(auction.bids), ...(auction.highBidderId ? [auction.highBidderId] : [])];
      if (!areActive(bidders)) return 'a bidder is not in the game';
      if ((auction.highBidderId === null) !== (auction.highBid === 0)) return 'the high bid belongs to nobody';
      if (auction.highBid > (find(auction.highBidderId)?.cash ?? 0)) return 'the high bid cannot be paid';
      break;
    }
    case 'CARD':
      if (!secret.decks[pending.card.deck].includes(pending.card.id)) return 'the card shown is not in its deck';
      break;
    case 'DEBT_RESOLUTION':
      if (!areActive(pending.debts.flatMap((d) => (d.creditorId === 'BANK' ? [d.debtorId] : [d.debtorId, d.creditorId])))) return 'a debt involves someone who is out';
  }
  const mayBeOut = pending?.type === 'AUCTION' || pending?.type === 'DEBT_RESOLUTION';
  if (!mayBeOut && find(state.currentPlayerId)?.bankrupt) return 'a player who is out has the turn';
  if (state.trades.some((trade) => !find(trade.fromId) || !find(trade.toId))) return 'a trade involves a stranger';
  return null;
}

/** Checks one room from a save file. The reason for refusing it never quotes what the file holds. */
export function parseSavedRoom(raw: unknown): { room: SavedRoom } | { problem: string } {
  const parsed = savedRoom.safeParse(raw);
  if (!parsed.success) return { problem: `${parsed.error.issues[0]?.path.join('.') || 'the room'} is not valid` };
  const problem = inconsistency(parsed.data);
  return problem ? { problem } : { room: parsed.data };
}
