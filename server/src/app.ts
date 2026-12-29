import { createServer, type Server as HttpServer } from 'node:http';
import { join, relative } from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import {
  DEFAULT_BOT_TIMING,
  DEFAULT_CONNECTION_LIMITS,
  DEFAULT_DURATIONS,
  DEFAULT_LIFETIMES,
  DEFAULT_MAX_ROOMS,
  DEFAULT_MAX_ROOMS_PER_ADDRESS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_SAVE_DELAY_MS,
  type ConnectionLimits,
  type RateLimits,
} from './config.js';
import type { Durations, Rng } from './engine/types.js';
import { buildIdOf } from './buildId.js';
import { notFound, plainError, setSecurityHeaders } from './http.js';
import { cryptoRng } from './rng.js';
import type { BotTiming } from './rooms/GameRoom.js';
import { GameSaver, loadGames } from './rooms/persistence.js';
import { RoomManager, type RoomLifetimes } from './rooms/RoomManager.js';
import { clientAddress } from './sockets/address.js';
import { ConnectionGate, guardConnection } from './sockets/connections.js';
import { gameUpdate, registerHandlers, releaseRoom, type GameServer } from './sockets/handlers.js';
import { isOriginAllowed } from './sockets/origin.js';

export interface AppOptions {
  /** Origins that may connect besides the one serving the page. */
  corsOrigins: string[];
  /** Where players open the game, when it is known. Turns on HSTS if it is https. */
  publicOrigin?: string | undefined;
  /** Reverse proxies in front of this server. 0 ignores X-Forwarded-For. */
  trustProxyHops?: number;
  rng?: Rng;
  /** Randomness for bots' choices and pauses. */
  botRng?: Rng;
  durations?: Partial<Durations>;
  botTiming?: Partial<BotTiming>;
  lifetimes?: Partial<RoomLifetimes>;
  rateLimits?: Partial<RateLimits>;
  connectionLimits?: Partial<ConnectionLimits>;
  maxRooms?: number;
  maxRoomsPerAddress?: number;
  /** Folder with the built web client. Omit to serve only the API. */
  clientDir?: string;
  /** File that keeps the games while the server restarts. Omit to keep them in memory only. */
  saveFile?: string | undefined;
  saveDelayMs?: number;
}

export interface App {
  http: HttpServer;
  rooms: RoomManager;
  /** Open WebSocket connections, seated or not. */
  connections: Pick<ConnectionGate, 'total' | 'addresses'>;
  close(): Promise<void>;
}

/** Largest legitimate request is a chat message, so refuse anything much bigger. */
const MAX_REQUEST_BYTES = 16 * 1024;
const SOCKET_PATH = '/socket.io/';

export function createApp(options: AppOptions): App {
  const { publicOrigin, trustProxyHops = 0, clientDir, saveFile } = options;
  if (clientDir && saveFile && !relative(clientDir, saveFile).startsWith('..')) {
    throw new Error('The save file must not be in the folder that is served to players');
  }
  const limits: ConnectionLimits = { ...DEFAULT_CONNECTION_LIMITS, ...options.connectionLimits };
  const allowedOrigins = publicOrigin ? [publicOrigin, ...options.corsOrigins] : options.corsOrigins;
  const connections = new ConnectionGate(limits);

  let closing = false;
  let saver: GameSaver | undefined;

  const web = express();
  web.disable('x-powered-by');
  const http = createServer(web);
  const io: GameServer = new Server(http, {
    // Long polling would let one player hold many requests open, and every supported browser has WebSockets.
    transports: ['websocket'],
    serveClient: false,
    maxHttpBufferSize: MAX_REQUEST_BYTES,
    allowRequest: (req, callback) => {
      // Asked for its seat now, a returning player would be told that the room is gone.
      if (closing) return callback('Shutting down', false);
      const address = clientAddress(req, trustProxyHops);
      // First, because it is the cheapest check and has to count the attempts that the others refuse.
      if (!connections.mayAttempt(address)) return callback('Too many attempts', false);
      if (!isOriginAllowed(req, allowedOrigins)) return callback('Origin not allowed', false);
      if (!connections.admit(req.socket, address)) return callback('Too many connections', false);
      callback(null, true);
    },
  });
  // A session id asks to upgrade from long polling. engine.io skips allowRequest for those, which would
  // let one accepted connection open any number of uncounted ones.
  io.engine.use((req: { _query: Record<string, unknown> }, _res: unknown, next: (error?: Error) => void) => {
    next(req._query.sid === undefined ? undefined : new Error('Upgrades are not supported'));
  });
  io.engine.on('connection', (connection) => guardConnection(connection, limits));
  // Socket.io answers its own path without going through Express, so headers are set ahead of both.
  http.prependListener('request', (req, res) => setSecurityHeaders(req, res, publicOrigin));
  // Otherwise such a connection stays open for as long as the client likes.
  http.prependListener('upgrade', (req, socket) => {
    if (!req.url?.startsWith(SOCKET_PATH)) socket.destroy();
  });

  const rooms = new RoomManager({
    rng: options.rng ?? cryptoRng,
    botRng: options.botRng ?? cryptoRng,
    durations: { ...DEFAULT_DURATIONS, ...options.durations },
    botTiming: { ...DEFAULT_BOT_TIMING, ...options.botTiming },
    lifetimes: { ...DEFAULT_LIFETIMES, ...options.lifetimes },
    maxRooms: options.maxRooms ?? DEFAULT_MAX_ROOMS,
    maxRoomsPerAddress: options.maxRoomsPerAddress ?? DEFAULT_MAX_ROOMS_PER_ADDRESS,
    onUpdate: (room, events) => {
      saver?.touch();
      io.to(room.code).emit('game:update', gameUpdate(room, events));
    },
    onDelete: (code, reason) => {
      saver?.touch();
      releaseRoom(io, code, reason);
    },
  });
  // Without a saver if the file there still holds games that could not be used: saving would destroy them.
  if (saveFile && loadGames(saveFile, (room, savedAt) => rooms.restore(room, savedAt))) {
    saver = new GameSaver(saveFile, () => rooms.save(), options.saveDelayMs ?? DEFAULT_SAVE_DELAY_MS);
    // Shows at once, rather than after the first game is lost, whether the file can be written.
    saver.saveNow();
  }
  registerHandlers(io, rooms, {
    limits: { ...DEFAULT_RATE_LIMITS, ...options.rateLimits },
    seatlessMs: limits.seatlessMs,
    trustProxyHops,
    buildId: clientDir ? buildIdOf(clientDir) : null,
  });

  web.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  if (clientDir) {
    // Names under /assets contain a content hash, so they never change; everything else is revalidated.
    web.use('/assets', express.static(join(clientDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false, redirect: false }));
    web.use(express.static(clientDir, { redirect: false }));
  }
  web.use(notFound);
  web.use(plainError);

  return {
    http,
    rooms,
    connections,
    async close() {
      closing = true;
      // Before anyone is disconnected, so that the file has the games as they were being played.
      await saver?.finish();
      await io.close();
      // Tells nobody anything: with a save file the rooms will be back, and without one browsers find out on their own.
      rooms.closeAll();
    },
  };
}
