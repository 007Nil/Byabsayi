import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, type GameEvent, type GameSettings, type RoomClosedReason } from '@byabsayi/shared';
import type { Durations, Rng } from '../engine/types.js';
import { GameRoom, type BotTiming } from './GameRoom.js';
import { SingleTimer } from './timers.js';

export interface RoomLifetimes {
  /** How long a room survives with no connected humans. */
  idleMs: number;
  /** How long a finished room stays open for its players. */
  finishedMs: number;
  /** How long a room may wait for its game to start, whoever is connected. */
  lobbyMs: number;
}

export interface RoomManagerDeps {
  rng: Rng;
  botRng: Rng;
  durations: Durations;
  botTiming: BotTiming;
  lifetimes: RoomLifetimes;
  /** How many rooms may exist at once. */
  maxRooms: number;
  /** How many of them may have been created from one address. */
  maxRoomsPerAddress: number;
  onUpdate: (room: GameRoom, events: GameEvent[]) => void;
  /** The reason is given only when players should be told why. */
  onDelete: (roomCode: string, reason?: RoomClosedReason) => void;
  generateCode?: () => string;
}

interface Entry {
  room: GameRoom;
  /** Address key of whoever created the room. Kept here so that it never becomes part of the game's state. */
  creator: string;
  expiry: SingleTimer;
  expiryReason: 'idle' | 'finished' | null;
  /** Runs until the game starts. */
  lobby: SingleTimer;
}

const MAX_CODE_ATTEMPTS = 50;

function randomRoomCode(): string {
  return Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]).join('');
}

export class RoomManager {
  readonly #rooms = new Map<string, Entry>();
  /** Open rooms per creator's address key, whether or not the creator is still in them. */
  readonly #byCreator = new Map<string, number>();
  readonly #deps: RoomManagerDeps;

  constructor(deps: RoomManagerDeps) {
    this.#deps = deps;
  }

  get size(): number {
    return this.#rooms.size;
  }

  /** Addresses that created a room which still exists. */
  get creators(): number {
    return this.#byCreator.size;
  }

  get(code: string): GameRoom | undefined {
    return this.#rooms.get(code)?.room;
  }

  hasTooManyOpen(creator: string): boolean {
    return (this.#byCreator.get(creator) ?? 0) >= this.#deps.maxRoomsPerAddress;
  }

  /** Returns null if there are too many rooms, in all or from this creator, or no unused room code could be found. */
  create(settings: GameSettings, creator: string): GameRoom | null {
    if (this.#rooms.size >= this.#deps.maxRooms || this.hasTooManyOpen(creator)) return null;
    const code = this.#unusedCode();
    if (code === null) return null;
    const { rng, botRng, durations, botTiming, lifetimes, onUpdate } = this.#deps;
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
    const lobby = new SingleTimer();
    lobby.set(Date.now() + lifetimes.lobbyMs, () => this.delete(code, 'LOBBY_EXPIRED'));
    this.#rooms.set(code, { room, creator, expiry: new SingleTimer(), expiryReason: null, lobby });
    this.#byCreator.set(creator, (this.#byCreator.get(creator) ?? 0) + 1);
    return room;
  }

  delete(code: string, reason?: RoomClosedReason): void {
    const entry = this.#rooms.get(code);
    if (!entry) return;
    entry.expiry.clear();
    entry.lobby.clear();
    entry.room.close();
    this.#rooms.delete(code);
    this.#release(entry.creator);
    this.#deps.onDelete(code, reason);
  }

  closeAll(): void {
    for (const code of [...this.#rooms.keys()]) this.delete(code);
  }

  #release(creator: string): void {
    const left = (this.#byCreator.get(creator) ?? 1) - 1;
    if (left > 0) this.#byCreator.set(creator, left);
    else this.#byCreator.delete(creator);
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
    if (!room.isInLobby) entry.lobby.clear();

    const reason = room.isFinished ? 'finished' : room.hasConnectedHuman ? null : 'idle';
    // Keep the running countdown when the reason is unchanged.
    if (reason === entry.expiryReason) return;
    entry.expiryReason = reason;
    if (reason === null) return expiry.clear();
    const { idleMs, finishedMs } = this.#deps.lifetimes;
    expiry.set(Date.now() + (reason === 'idle' ? idleMs : finishedMs), () => this.delete(code));
  }
}
