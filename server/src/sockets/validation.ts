import {
  AVATARS,
  BOARD_SIZE,
  isNameTooLong,
  MAX_CHAT_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MIN_PLAYERS,
  OWNABLE_TILES,
  PLAYER_COLORS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SHORT_GAME_ROUNDS,
  STARTING_CASH_OPTIONS,
} from '@byabsayi/shared';
import { z } from 'zod';
import { BROWSER_ID } from '../rooms/browserId.js';
import { cleanText, hasVisibleCharacter, isBlank } from '../text.js';

/**
 * Text cleaned before use. Cleaning can lengthen it, because some Bengali and Hindi letters have only a
 * two-character standard form, so what was typed within the limit is accepted.
 */
const cleaned = (maxLength: number, isTooLong = (text: string): boolean => text.length > maxLength) =>
  z.string().transform((typed, context) => {
    const text = cleanText(typed);
    if (!isTooLong(typed) || !isTooLong(text)) return text;
    context.addIssue({ code: 'custom', message: `Use at most ${maxLength} characters.` });
    return z.NEVER;
  });

const roomCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`), 'That is not a valid room code');

const browserId = z.string().regex(BROWSER_ID, 'That is not a valid browser id').optional();

const profile = {
  name: cleaned(MAX_NAME_LENGTH, isNameTooLong).refine(hasVisibleCharacter, 'Use at least one letter, number or emoji in your name.'),
  avatar: z.enum(AVATARS),
  color: z.enum(PLAYER_COLORS),
  browserId,
};

const tileId = z.int().min(0).max(BOARD_SIZE - 1);

export const createRoomSchema = z.object({
  ...profile,
  settings: z.object({
    startingCash: z.literal(STARTING_CASH_OPTIONS),
    maxPlayers: z.int().min(MIN_PLAYERS).max(MAX_PLAYERS),
  }),
});
export const joinRoomSchema = z.object({ ...profile, roomCode });
export const rejoinRoomSchema = z.object({ roomCode, playerToken: z.string().min(1).max(200), browserId });
export const tileSchema = z.object({ tileId });
export const bidSchema = z.object({ tileId, amount: z.int().positive() });

const seatId = z.string().min(1).max(40);
const tradeId = z.string().min(1).max(40);
const tradeSide = z.object({
  cash: z.int().min(0),
  tileIds: z
    .array(tileId)
    .max(OWNABLE_TILES.length)
    .refine((ids) => new Set(ids).size === ids.length, 'The same deed is listed twice'),
  jailFreeCards: z.int().min(0),
});
export const proposeTradeSchema = z.object({ toId: seatId, give: tradeSide, receive: tradeSide, counterTo: tradeId.optional() });
export const respondTradeSchema = z.object({ tradeId, accept: z.boolean() });
export const cancelTradeSchema = z.object({ tradeId });
/** Whom the host removes: a bot or a person. */
export const removeSeatSchema = z.object({ playerId: seatId });
export const roundLimitSchema = z.object({ roundLimit: z.literal(SHORT_GAME_ROUNDS).nullable() });
export const answerEndSchema = z.object({ agree: z.boolean() });

export const chatSchema = z.object({ text: cleaned(MAX_CHAT_LENGTH).refine((text) => !isBlank(text), 'Write a message first.') });
/** Events without a payload. Whatever a client sends anyway is ignored. */
export const emptySchema = z.unknown();
