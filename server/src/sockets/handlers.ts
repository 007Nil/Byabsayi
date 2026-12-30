import { randomUUID } from 'node:crypto';
import type {
  AckFailure,
  ClientToServerEvents,
  ErrorCode,
  GameEvent,
  GameUpdate,
  RoomClosedReason,
  SeatCredentials,
  ServerToClientEvents,
} from '@byabsayi/shared';
import type { Server, Socket } from 'socket.io';
import type { z } from 'zod';
import type { RateLimits } from '../config.js';
import { freeColors } from '../engine/lobby.js';
import type { PlayerIntent, RuleFailure } from '../engine/types.js';
import type { GameRoom } from '../rooms/GameRoom.js';
import type { RoomManager } from '../rooms/RoomManager.js';
import { SingleTimer } from '../rooms/timers.js';
import { clientAddress } from './address.js';
import { RateLimiter } from './rateLimit.js';
import {
  answerEndSchema,
  bidSchema,
  cancelTradeSchema,
  chatSchema,
  createRoomSchema,
  emptySchema,
  joinRoomSchema,
  proposeTradeSchema,
  rejoinRoomSchema,
  removeSeatSchema,
  respondTradeSchema,
  roundLimitSchema,
  tileSchema,
} from './validation.js';

export interface SocketData {
  /** Set only by the server. The sole source of a connection's identity. */
  seat?: { roomCode: string; playerId: string };
  /** Takes the seat from this connection, which then has a limited time to get another. */
  unseat?: () => void;
}

export interface HandlerOptions {
  limits: RateLimits;
  seatlessMs: number;
  trustProxyHops: number;
  /** Which build of the web client this server serves, if any. */
  buildId: string | null;
}

export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

type Reply = { ok: true; data?: unknown } | AckFailure;

const fail = (code: ErrorCode, message: string): AckFailure => ({ ok: false, code, message });
const NOT_IN_ROOM = fail('NOT_IN_ROOM', 'You are not in a room.');
const RATE_LIMITED = fail('RATE_LIMITED', 'Too many attempts. Wait a moment and try again.');
const REMOVED = fail('REMOVED', 'The host removed you from this room, so you cannot join it again.');
const TOO_MANY_ROOMS = fail('RATE_LIMITED', 'Too many rooms are open from your network. Close one, or try again later.');

function toReply(error: RuleFailure | null): Reply {
  return error ? fail(error.code, error.message) : { ok: true };
}

export function gameUpdate(room: GameRoom, events: GameEvent[]): GameUpdate {
  return { serverNow: Date.now(), state: room.publicState, events };
}

export function registerHandlers(io: GameServer, rooms: RoomManager, { limits, seatlessMs, trustProxyHops, buildId }: HandlerOptions): void {
  const creations = new RateLimiter(limits.create);
  const joins = new RateLimiter(limits.join);
  const rejoins = new RateLimiter(limits.rejoin);
  const chatMessages = new RateLimiter(limits.chat);
  const tradeProposals = new RateLimiter(limits.tradeProposals);
  const hostActions = new RateLimiter(limits.hostActions);

  io.on('connection', (socket) => {
    const address = clientAddress(socket.request, trustProxyHops);
    const seatless = new SingleTimer();

    function unseat(): void {
      delete socket.data.seat;
      seatless.set(Date.now() + seatlessMs, () => socket.disconnect(true));
    }
    socket.data.unseat = unseat;
    unseat();
    if (buildId !== null) socket.emit('server:build', buildId);

    /** Validates input, guards against exceptions, and always answers the ack if there is one. */
    function on<Schema extends z.ZodType>(
      event: keyof ClientToServerEvents,
      schema: Schema,
      handle: (payload: z.output<Schema>) => Reply,
    ): void {
      const listener = (...args: unknown[]): void => {
        const last = args.at(-1);
        const ack = typeof last === 'function' ? (last as (reply: Reply) => void) : () => {};
        const parsed = schema.safeParse(typeof args[0] === 'function' ? undefined : args[0]);
        if (!parsed.success) {
          ack(fail('INVALID_PAYLOAD', parsed.error.issues[0]?.message ?? 'Invalid request.'));
          return;
        }
        try {
          ack(handle(parsed.data));
        } catch (error) {
          console.error(`Handler for ${event} failed`, error);
          ack(fail('INTERNAL', 'Something went wrong.'));
        }
      };
      // Clients can send anything, so arguments are treated as unknown rather than as the typed contract.
      (socket as unknown as { on(event: string, listener: (...args: unknown[]) => void): void }).on(event, listener);
    }

    /** The seat this connection controls right now, or null. */
    function boundSeat(): { room: GameRoom; playerId: string } | null {
      const { seat } = socket.data;
      const room = seat && rooms.get(seat.roomCode);
      if (seat && room?.controls(seat.playerId, socket.id)) return { room, playerId: seat.playerId };
      if (seat) unseat();
      return null;
    }

    function bind(room: GameRoom, playerId: string): void {
      socket.data.seat = { roomCode: room.code, playerId };
      seatless.clear();
      void socket.join(room.code);
    }

    function onIntent<Schema extends z.ZodType>(
      event: keyof ClientToServerEvents,
      schema: Schema,
      toIntent: (playerId: string, payload: z.output<Schema>) => PlayerIntent,
    ): void {
      on(event, schema, (payload) => {
        const seat = boundSeat();
        return seat ? toReply(seat.room.perform(toIntent(seat.playerId, payload))) : NOT_IN_ROOM;
      });
    }

    function enterRoom(room: GameRoom, profile: z.output<typeof createRoomSchema> | z.output<typeof joinRoomSchema>): Reply {
      const joined = room.join(profile, socket.id);
      if ('error' in joined) {
        const failure = fail(joined.error.code, joined.error.message);
        return failure.code === 'COLOR_TAKEN' ? { ...failure, freeColors: freeColors(room.publicState) } : failure;
      }
      try {
        bind(room, joined.playerId);
        // The join broadcast went out before this socket was in the room, so send it a snapshot.
        socket.emit('game:update', gameUpdate(room, []));
      } catch (error) {
        unseat();
        void socket.leave(room.code);
        room.leave(joined.playerId);
        throw error;
      }
      const data: SeatCredentials = { roomCode: room.code, ...joined };
      return { ok: true, data };
    }

    on('room:create', createRoomSchema, (payload) => {
      if (!creations.allow(address)) return RATE_LIMITED;
      if (boundSeat()) return fail('ALREADY_IN_ROOM', 'Leave your current room first.');
      if (rooms.hasTooManyOpen(address)) return TOO_MANY_ROOMS;
      const room = rooms.create(payload.settings, address);
      if (!room) return fail('SERVER_BUSY', 'Every room is in use right now. Try again in a few minutes.');
      let reply: Reply | undefined;
      try {
        reply = enterRoom(room, payload);
        return reply;
      } finally {
        if (!reply?.ok) rooms.delete(room.code);
      }
    });

    on('room:join', joinRoomSchema, (payload) => {
      if (!joins.allow(address)) return RATE_LIMITED;
      if (boundSeat()) return fail('ALREADY_IN_ROOM', 'Leave your current room first.');
      const room = rooms.get(payload.roomCode);
      if (!room) return fail('ROOM_NOT_FOUND', 'No room has that code.');
      return room.hasRemoved(payload.browserId) ? REMOVED : enterRoom(room, payload);
    });

    on('room:rejoin', rejoinRoomSchema, ({ roomCode, playerToken, browserId }) => {
      if (!rejoins.allow(address)) return RATE_LIMITED;
      const room = rooms.get(roomCode);
      if (!room) return fail('ROOM_NOT_FOUND', 'That room no longer exists.');
      const current = boundSeat();
      if (current && !room.ownsToken(current.playerId, playerToken)) {
        return fail('ALREADY_IN_ROOM', 'Leave your current room first.');
      }
      const rejoined = room.rejoin(playerToken, socket.id, browserId);
      if (!rejoined) return room.hasRemoved(browserId) ? REMOVED : fail('INVALID_TOKEN', 'That seat is no longer yours.');
      if (rejoined.replacedSocketId) releaseReplaced(io, rejoined.replacedSocketId, room.code);
      bind(room, rejoined.playerId);
      const update = gameUpdate(room, []);
      socket.emit('game:update', update);
      return { ok: true, data: { playerId: rejoined.playerId, state: update.state } };
    });

    on('room:leave', emptySchema, () => {
      const seat = boundSeat();
      if (!seat) return NOT_IN_ROOM;
      unseat();
      void socket.leave(seat.room.code);
      seat.room.leave(seat.playerId);
      return { ok: true };
    });

    on('room:addBot', emptySchema, () => {
      const seat = boundSeat();
      return seat ? toReply(seat.room.addBot(seat.playerId)) : NOT_IN_ROOM;
    });
    onIntent('room:removeBot', removeSeatSchema, (playerId, bot) => ({ type: 'REMOVE_BOT', playerId, botId: bot.playerId }));

    /** What only the host may do to the others. Counted per seat, so reconnecting does not reset the limit. */
    function onHostAction<Schema extends z.ZodType>(
      event: keyof ClientToServerEvents,
      schema: Schema,
      act: (room: GameRoom, playerId: string, payload: z.output<Schema>) => RuleFailure | null,
    ): void {
      on(event, schema, (payload) => {
        const seat = boundSeat();
        if (!seat) return NOT_IN_ROOM;
        if (!hostActions.allow(`${seat.room.code}:${seat.playerId}`)) return RATE_LIMITED;
        return toReply(act(seat.room, seat.playerId, payload));
      });
    }
    onHostAction('room:setRoundLimit', roundLimitSchema, (room, playerId, { roundLimit }) => room.perform({ type: 'SET_ROUND_LIMIT', playerId, roundLimit }));
    onHostAction('room:removePlayer', removeSeatSchema, (room, playerId, target) =>
      room.removePlayer(playerId, target.playerId, (socketId) => releaseRemoved(io, socketId, room.code)),
    );

    onIntent('room:start', emptySchema, (playerId) => ({ type: 'START', playerId }));
    onIntent('room:rematch', emptySchema, (playerId) => ({ type: 'REMATCH', playerId }));
    onIntent('turn:roll', emptySchema, (playerId) => ({ type: 'ROLL', playerId }));
    onIntent('turn:end', emptySchema, (playerId) => ({ type: 'END_TURN', playerId }));
    onIntent('jail:pay', emptySchema, (playerId) => ({ type: 'JAIL_PAY', playerId }));
    onIntent('jail:useCard', emptySchema, (playerId) => ({ type: 'JAIL_USE_CARD', playerId }));
    onIntent('property:buy', emptySchema, (playerId) => ({ type: 'BUY', playerId }));
    onIntent('property:decline', emptySchema, (playerId) => ({ type: 'DECLINE', playerId }));
    onIntent('property:build', tileSchema, (playerId, { tileId }) => ({ type: 'BUILD', playerId, tileId }));
    onIntent('property:sellBuilding', tileSchema, (playerId, { tileId }) => ({ type: 'SELL_BUILDING', playerId, tileId }));
    onIntent('property:mortgage', tileSchema, (playerId, { tileId }) => ({ type: 'MORTGAGE', playerId, tileId }));
    onIntent('property:unmortgage', tileSchema, (playerId, { tileId }) => ({ type: 'UNMORTGAGE', playerId, tileId }));
    onIntent('auction:bid', bidSchema, (playerId, { tileId, amount }) => ({ type: 'BID', playerId, tileId, amount }));
    onIntent('auction:pass', tileSchema, (playerId, { tileId }) => ({ type: 'PASS', playerId, tileId }));
    // Counted per seat, so reconnecting does not reset the limit.
    on('trade:propose', proposeTradeSchema, (offer) => {
      const seat = boundSeat();
      if (!seat) return NOT_IN_ROOM;
      if (!tradeProposals.allow(`${seat.room.code}:${seat.playerId}`)) return RATE_LIMITED;
      return toReply(seat.room.perform({ type: 'TRADE_PROPOSE', ...offer, playerId: seat.playerId }));
    });
    onIntent('trade:respond', respondTradeSchema, (playerId, answer) => ({ type: 'TRADE_RESPOND', ...answer, playerId }));
    onIntent('trade:cancel', cancelTradeSchema, (playerId, { tradeId }) => ({ type: 'TRADE_CANCEL', playerId, tradeId }));
    onIntent('debt:settle', emptySchema, (playerId) => ({ type: 'SETTLE_DEBT', playerId }));
    onIntent('debt:bankrupt', emptySchema, (playerId) => ({ type: 'DECLARE_BANKRUPTCY', playerId }));
    onIntent('game:proposeEnd', emptySchema, (playerId) => ({ type: 'PROPOSE_END', playerId }));
    onIntent('game:answerEnd', answerEndSchema, (playerId, { agree }) => ({ type: 'ANSWER_END', playerId, agree }));

    on('chat:send', chatSchema, ({ text }) => {
      const seat = boundSeat();
      if (!seat) return NOT_IN_ROOM;
      if (!chatMessages.allow(socket.id)) return RATE_LIMITED;
      const { room, playerId } = seat;
      const name = room.playerName(playerId) ?? '';
      io.to(room.code).emit('chat:message', { id: randomUUID(), playerId, name, text, at: Date.now() });
      return { ok: true };
    });

    socket.on('disconnect', () => {
      try {
        chatMessages.forget(socket.id);
        const seat = boundSeat();
        seat?.room.disconnect(seat.playerId, socket.id);
      } catch (error) {
        console.error('Handler for disconnect failed', error);
      } finally {
        seatless.clear();
      }
    });
  });
}

/** Detaches every connection from a room that no longer exists, telling them why if there is a reason. */
export function releaseRoom(io: GameServer, roomCode: string, reason?: RoomClosedReason): void {
  if (reason) io.to(roomCode).emit('room:closed', reason);
  for (const socketId of io.sockets.adapter.rooms.get(roomCode) ?? []) io.sockets.sockets.get(socketId)?.data.unseat?.();
  io.socketsLeave(roomCode);
}

/** Takes one connection out of a room, which goes on without it. */
function detach(io: GameServer, socketId: string, roomCode: string): GameSocket | undefined {
  const socket: GameSocket | undefined = io.sockets.sockets.get(socketId);
  socket?.data.unseat?.();
  void socket?.leave(roomCode);
  return socket;
}

/** Tells an older connection that its seat moved to a newer one. */
function releaseReplaced(io: GameServer, socketId: string, roomCode: string): void {
  detach(io, socketId, roomCode)?.emit('session:replaced');
}

/** Tells a player that the host removed them. */
function releaseRemoved(io: GameServer, socketId: string, roomCode: string): void {
  detach(io, socketId, roomCode)?.emit('room:closed', 'REMOVED');
}
