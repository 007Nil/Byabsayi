import { createServer, type Server as HttpServer } from 'node:http';
import { join } from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { DEFAULT_BOT_TIMING, DEFAULT_DURATIONS, DEFAULT_LIFETIMES, DEFAULT_RATE_LIMITS, type RateLimits } from './config.js';
import type { Durations, Rng } from './engine/types.js';
import { cryptoRng } from './rng.js';
import type { BotTiming } from './rooms/GameRoom.js';
import { RoomManager, type RoomLifetimes } from './rooms/RoomManager.js';
import { gameUpdate, registerHandlers, type GameServer } from './sockets/handlers.js';

export interface AppOptions {
  corsOrigins: string[];
  rng?: Rng;
  /** Randomness for bots' choices and pauses. */
  botRng?: Rng;
  durations?: Partial<Durations>;
  botTiming?: Partial<BotTiming>;
  lifetimes?: Partial<RoomLifetimes>;
  rateLimits?: Partial<RateLimits>;
  /** Folder with the built web client. Omit to serve only the API. */
  clientDir?: string;
}

export interface App {
  http: HttpServer;
  rooms: RoomManager;
  close(): Promise<void>;
}

/** Largest legitimate request is a chat message, so refuse anything much bigger. */
const MAX_REQUEST_BYTES = 16 * 1024;

export function createApp(options: AppOptions): App {
  const web = express();
  web.disable('x-powered-by');
  const http = createServer(web);
  const io: GameServer = new Server(http, {
    cors: { origin: options.corsOrigins },
    maxHttpBufferSize: MAX_REQUEST_BYTES,
  });

  const rooms = new RoomManager({
    rng: options.rng ?? cryptoRng,
    botRng: options.botRng ?? cryptoRng,
    durations: { ...DEFAULT_DURATIONS, ...options.durations },
    botTiming: { ...DEFAULT_BOT_TIMING, ...options.botTiming },
    lifetimes: { ...DEFAULT_LIFETIMES, ...options.lifetimes },
    onUpdate: (room, events) => io.to(room.code).emit('game:update', gameUpdate(room, events)),
    onDelete: (code) => io.socketsLeave(code),
  });
  registerHandlers(io, rooms, { ...DEFAULT_RATE_LIMITS, ...options.rateLimits });

  web.get('/health', (_req, res) => {
    res.json({ status: 'ok', rooms: rooms.size });
  });
  if (options.clientDir) {
    // Names under /assets contain a content hash, so they never change; everything else is revalidated.
    web.use('/assets', express.static(join(options.clientDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    web.use(express.static(options.clientDir));
  }

  return {
    http,
    rooms,
    async close() {
      await io.close();
      rooms.closeAll();
    },
  };
}
