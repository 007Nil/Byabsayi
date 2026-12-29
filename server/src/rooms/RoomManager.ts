import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, type GameEvent, type GameSettings, type RoomClosedReason } from '@byabsayi/shared';
import { createGame } from '../engine/lobby.js';
import type { Durations, EngineState, Rng } from '../engine/types.js';
import { GameRoom, type BotTiming, type RoomDeps } from './GameRoom.js';
import type { SavedRoom } from './savedState.js';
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
  /** Runs while the room is in the lobby. */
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
    return this.#open(createGame({ roomCode: code, settings }), creator).room;
  }

  /** Every room as it stands, for the save file. */
  save(): SavedRoom[] {
    return [...this.#rooms.values()].map(({ room, creator }) => ({ creator, ...room.saved }));
  }

  /**
   * Opens a saved room again, even if there are more than the limits now allow. All its players count as
   * away, and what was left of its lifetime starts over.
   */
  restore({ state, tokens, creator }: SavedRoom, savedAt: number): void {
    const code = state.roomCode;
    if (this.#rooms.has(code)) throw new Error(`Room ${code} exists already`);
    try {
      this.#open(state, creator, tokens).room.resume(savedAt);
      this.#reviewLifetime(code);
    } catch (error) {
      this.delete(code);
      throw error;
    }
  }

  #open(state: EngineState, creator: string, tokens?: Record<string, string>): Entry {
    const { rng, botRng, durations, botTiming, onUpdate } = this.#deps;
    const deps: RoomDeps = {
      rng,
      botRng,
      durations,
      botTiming,
      onUpdate: (updated, events) => {
        onUpdate(updated, events);
        this.#reviewLifetime(updated.code);
      },
    };
    const entry: Entry = { room: new GameRoom(state, deps, tokens), creator, expiry: new SingleTimer(), expiryReason: null, lobby: new SingleTimer() };
    this.#rooms.set(state.roomCode, entry);
    this.#byCreator.set(creator, (this.#byCreator.get(creator) ?? 0) + 1);
    this.#reviewLobby(entry);
    return entry;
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

  /** Counts down from when the room entered the lobby, whatever happens there. */
  #reviewLobby({ room, lobby }: Entry): void {
    if (!room.isInLobby) return lobby.clear();
    if (!lobby.isSet) lobby.set(Date.now() + this.#deps.lifetimes.lobbyMs, () => this.delete(room.code, 'LOBBY_EXPIRED'));
  }

  #reviewLifetime(code: string): void {
    const entry = this.#rooms.get(code);
    if (!entry) return;
    const { room, expiry } = entry;
    if (room.isEmpty) return this.delete(code);
    this.#reviewLobby(entry);

    const reason = room.isFinished ? 'finished' : room.hasConnectedHuman ? null : 'idle';
    // Keep the running countdown when the reason is unchanged.
    if (reason === entry.expiryReason) return;
    entry.expiryReason = reason;
    if (reason === null) return expiry.clear();
    const { idleMs, finishedMs } = this.#deps.lifetimes;
    expiry.set(Date.now() + (reason === 'idle' ? idleMs : finishedMs), () => this.delete(code));
  }
}
