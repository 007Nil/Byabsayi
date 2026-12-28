import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, type GameEvent, type GameSettings } from '@byabsayi/shared';
import type { Durations, Rng } from '../engine/types.js';
import { GameRoom, type BotTiming } from './GameRoom.js';
import { SingleTimer } from './timers.js';

export interface RoomLifetimes {
  /** How long a room survives with no connected humans. */
  idleMs: number;
  /** How long a finished room stays open for its players. */
  finishedMs: number;
}

export interface RoomManagerDeps {
  rng: Rng;
  botRng: Rng;
  durations: Durations;
  botTiming: BotTiming;
  lifetimes: RoomLifetimes;
  onUpdate: (room: GameRoom, events: GameEvent[]) => void;
  onDelete: (roomCode: string) => void;
  generateCode?: () => string;
}

interface Entry {
  room: GameRoom;
  expiry: SingleTimer;
  expiryReason: 'idle' | 'finished' | null;
}

const MAX_CODE_ATTEMPTS = 50;

function randomRoomCode(): string {
  return Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]).join('');
}

export class RoomManager {
  readonly #rooms = new Map<string, Entry>();
  readonly #deps: RoomManagerDeps;

  constructor(deps: RoomManagerDeps) {
    this.#deps = deps;
  }

  get size(): number {
    return this.#rooms.size;
  }

  get(code: string): GameRoom | undefined {
    return this.#rooms.get(code)?.room;
  }

  /** Returns null if no unused room code could be found. */
  create(settings: GameSettings): GameRoom | null {
    const code = this.#unusedCode();
    if (code === null) return null;
    const { rng, botRng, durations, botTiming, onUpdate } = this.#deps;
    const room = new GameRoom(code, settings, {
      rng,
      botRng,
      durations,
      botTiming,
      onUpdate: (updated, events) => {
        onUpdate(updated, events);
        this.#reviewLifetime(updated.code);
      },
    });
    this.#rooms.set(code, { room, expiry: new SingleTimer(), expiryReason: null });
    return room;
  }

  delete(code: string): void {
    const entry = this.#rooms.get(code);
    if (!entry) return;
    entry.expiry.clear();
    entry.room.close();
    this.#rooms.delete(code);
    this.#deps.onDelete(code);
  }

  closeAll(): void {
    for (const code of [...this.#rooms.keys()]) this.delete(code);
  }

  #unusedCode(): string | null {
    const generate = this.#deps.generateCode ?? randomRoomCode;
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const code = generate();
      if (!this.#rooms.has(code)) return code;
    }
    return null;
  }

  #reviewLifetime(code: string): void {
    const entry = this.#rooms.get(code);
    if (!entry) return;
    const { room, expiry } = entry;
    if (room.isEmpty) return this.delete(code);

    const reason = room.isFinished ? 'finished' : room.hasConnectedHuman ? null : 'idle';
    // Keep the running countdown when the reason is unchanged.
    if (reason === entry.expiryReason) return;
    entry.expiryReason = reason;
    if (reason === null) return expiry.clear();
    const { idleMs, finishedMs } = this.#deps.lifetimes;
    expiry.set(Date.now() + (reason === 'idle' ? idleMs : finishedMs), () => this.delete(code));
  }
}
