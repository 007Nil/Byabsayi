import type { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Socket as TcpSocket } from 'node:net';
import type { Socket } from 'socket.io';
import type { ConnectionLimits } from '../config.js';
import { RateLimiter } from './rateLimit.js';

type Connection = Socket['conn'];

type GateLimits = Pick<ConnectionLimits, 'attempts' | 'total' | 'perAddress'>;

/** Limits how often an address may connect, and how many connections are open at once, in all and per address. */
export class ConnectionGate {
  readonly #limits: GateLimits;
  readonly #attempts: RateLimiter;
  readonly #byAddress = new Map<string, number>();
  #total = 0;

  constructor(limits: GateLimits) {
    this.#limits = limits;
    this.#attempts = new RateLimiter(limits.attempts);
  }

  get total(): number {
    return this.#total;
  }

  /** Addresses with at least one open connection. */
  get addresses(): number {
    return this.#byAddress.size;
  }

  /** Records an attempt to connect and reports whether it may go on. */
  mayAttempt(address: string): boolean {
    return this.#attempts.allow(address);
  }

  /**
   * Counts a connection until its TCP socket closes. That happens exactly once however the connection
   * ends, including a WebSocket handshake that fails after this point.
   */
  admit(socket: TcpSocket, address: string): boolean {
    const open = this.#byAddress.get(address) ?? 0;
    if (socket.destroyed || this.#total >= this.#limits.total || open >= this.#limits.perAddress) return false;
    this.#total += 1;
    this.#byAddress.set(address, open + 1);
    socket.once('close', () => this.#release(address));
    return true;
  }

  #release(address: string): void {
    this.#total -= 1;
    const left = (this.#byAddress.get(address) ?? 1) - 1;
    if (left > 0) this.#byAddress.set(address, left);
    else this.#byAddress.delete(address);
  }
}

/** Ends a connection now. A polite close would wait up to 30 seconds for an answer from the client. */
function drop(connection: Connection): void {
  connection.close(true);
  connection.request.socket.destroy();
}

/**
 * Drops a connection that sends too fast or reads too slowly. Works below Socket.io, so it also sees
 * unknown events and clients that never join. Neither engine.io nor ws caps what waits to be sent.
 */
export function guardConnection(connection: Connection, limits: ConnectionLimits): void {
  const { max, windowMs } = limits.packets;
  let windowEndsAt = 0;
  let received = 0;
  let dropped = false;

  function isBacklogged(): boolean {
    // engine.io hands over one batch at a time and keeps the rest in writeBuffer until it is sent. The
    // handed-over bytes, and pongs, which ws sends by itself, wait in the TCP socket instead.
    const { writeBuffer } = connection as unknown as { writeBuffer: unknown[] };
    return writeBuffer.length > limits.backlogPackets || connection.request.socket.writableLength > limits.backlogBytes;
  }

  function onReceived(): void {
    if (dropped) return;
    const now = Date.now();
    if (now >= windowEndsAt) {
      windowEndsAt = now + windowMs;
      received = 0;
    }
    received += 1;
    if (received <= max && !isBacklogged()) return;
    dropped = true;
    drop(connection);
  }

  connection.on('packet', onReceived);
  // Browsers never send these control frames themselves, and engine.io does not report them.
  const { websocket } = connection.request as IncomingMessage & { websocket?: EventEmitter };
  websocket?.on('ping', onReceived).on('pong', onReceived);

  // Emitted for everything sent to this connection, broadcasts included.
  connection.on('packetCreate', () => {
    if (dropped || !isBacklogged()) return;
    dropped = true;
    // Dropping a player updates the room, which must wait until the current update has gone to everyone.
    process.nextTick(drop, connection);
  });
}
