import {
  AVATARS,
  BOARD_SIZE,
  MAX_CHAT_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MIN_PLAYERS,
  OWNABLE_TILES,
  PLAYER_COLORS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  STARTING_CASH_OPTIONS,
} from '@byabsayi/shared';
import { z } from 'zod';

const roomCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`), 'That is not a valid room code');

const profile = {
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  avatar: z.enum(AVATARS),
  color: z.enum(PLAYER_COLORS),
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
export const rejoinRoomSchema = z.object({ roomCode, playerToken: z.string().min(1).max(200) });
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
export const removeBotSchema = z.object({ playerId: seatId });

export const chatSchema = z.object({ text: z.string().trim().min(1).max(MAX_CHAT_LENGTH) });
/** Events without a payload. Whatever a client sends anyway is ignored. */
export const emptySchema = z.unknown();
