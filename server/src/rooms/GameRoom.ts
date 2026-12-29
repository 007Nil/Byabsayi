import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { BrowserIdentity, Deadline, GameEvent, GameState, PlayerProfile } from '@byabsayi/shared';
import { decide } from '../bots/decide.js';
import { botTask, type BotTask } from '../bots/task.js';
import { applyAction } from '../engine/reducer.js';
import type {
  Action,
  Durations,
  EngineState,
  InternalAction,
  PlayerIntent,
  Rng,
  RuleFailure,
} from '../engine/types.js';
import { MAX_REMOVED } from './browserId.js';
import type { SavedRoom } from './savedState.js';
import { toPublicState } from './serialize.js';
import { SingleTimer } from './timers.js';

interface Seat {
  token: string;
  /** The one connection that currently controls this seat. */
  socketId: string | null;
  /** Recognises the player if the host removes them. Null for pages that do not say. */
  browserId: string | null;
}

export interface BotTiming {
  /** Shortest and longest pause before a bot acts. Long enough for a thrown pair of dice to settle. */
  thinkMinMs: number;
  thinkMaxMs: number;
  /** How long a bot leaves its own trade offer open before giving up on an answer. */
  offerPatienceMs: number;
}

export interface RoomDeps {
  rng: Rng;
  /** Separate from the dice, so bots cannot influence or foresee them. */
  botRng: Rng;
  durations: Durations;
  botTiming: BotTiming;
  /** Called after every accepted action. */
  onUpdate: (room: GameRoom, events: GameEvent[]) => void;
}

const TOKEN_BYTES = 32;

function actionForDeadline({ id, kind }: Deadline): InternalAction {
  if (kind === 'MOVE') return { type: 'MOVE_DONE', deadlineId: id };
  if (kind === 'CARD') return { type: 'CARD_DONE', deadlineId: id };
  return { type: 'TIMEOUT', deadlineId: id };
}

function tokensMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** One game plus the seats controlling it. Owns the game's single deadline timer and the bots' timer. */
export class GameRoom {
  readonly code: string;
  readonly #deps: RoomDeps;
  readonly #seats = new Map<string, Seat>();
  /** Browser ids of those the host removed, who may not come back. */
  readonly #removed: string[];
  readonly #timer = new SingleTimer();
  readonly #botTimer = new SingleTimer();
  /** What the bot timer is running for, or null when it is not running. */
  #botTaskKey: string | null = null;
  #state: EngineState;
  #closed = false;

  /** `saved` has the seats of a saved game. Call `resume` to let such a game go on. */
  constructor(state: EngineState, deps: RoomDeps, saved?: Pick<SavedRoom, 'tokens' | 'browsers' | 'removed'>) {
    this.code = state.roomCode;
    this.#deps = deps;
    this.#state = state;
    this.#removed = [...(saved?.removed ?? [])];
    for (const [playerId, token] of Object.entries(saved?.tokens ?? {})) {
      this.#seats.set(playerId, { token, socketId: null, browserId: saved?.browsers[playerId] ?? null });
    }
  }

  /** The whole game with its secrets, for the save file only. The state is never changed in place, so it may be kept. */
  get saved(): Omit<SavedRoom, 'creator'> {
    const seats = [...this.#seats];
    return {
      state: this.#state,
      tokens: Object.fromEntries(seats.map(([playerId, seat]) => [playerId, seat.token])),
      browsers: Object.fromEntries(seats.flatMap(([playerId, { browserId }]) => (browserId === null ? [] : [[playerId, browserId]]))),
      removed: [...this.#removed],
    };
  }

  get publicState(): GameState {
    return toPublicState(this.#state);
  }

  get isFinished(): boolean {
    return this.#state.phase === 'GAME_OVER';
  }

  get isInLobby(): boolean {
    return this.#state.phase === 'LOBBY';
  }

  get isEmpty(): boolean {
    return this.#seats.size === 0;
  }

  get hasConnectedHuman(): boolean {
    return this.#state.players.some((p) => p.connected && !p.isBot);
  }

  playerName(playerId: string): string | undefined {
    return this.#state.players.find((p) => p.id === playerId)?.name;
  }

  controls(playerId: string, socketId: string): boolean {
    return this.#seats.get(playerId)?.socketId === socketId;
  }

  ownsToken(playerId: string, playerToken: string): boolean {
    const seat = this.#seats.get(playerId);
    return seat !== undefined && tokensMatch(seat.token, playerToken);
  }

  /** Whether the host removed a player who used this browser. */
  hasRemoved(browserId: string | undefined): boolean {
    return browserId !== undefined && this.#removed.includes(browserId);
  }

  join(profile: PlayerProfile & BrowserIdentity, socketId: string): { playerId: string; playerToken: string } | { error: RuleFailure } {
    const playerId = randomBytes(8).toString('hex');
    const playerToken = randomBytes(TOKEN_BYTES).toString('base64url');
    const { name, avatar, color, browserId = null } = profile;
    this.#seats.set(playerId, { token: playerToken, socketId, browserId });
    let error: RuleFailure | null;
    try {
      error = this.#dispatch({ type: 'ADD_PLAYER', playerId, name, avatar, color });
    } catch (failure) {
      // The player may be in the game already, holding a seat nobody was told about.
      this.leave(playerId);
      throw failure;
    }
    if (error) {
      this.#seats.delete(playerId);
      return { error };
    }
    return { playerId, playerToken };
  }

  /** Rebinds a seat to a new connection. Returns the connection it displaced, if any. */
  rejoin(playerToken: string, socketId: string, browserId?: string): { playerId: string; replacedSocketId: string | null } | null {
    for (const [playerId, seat] of this.#seats) {
      if (!tokensMatch(seat.token, playerToken)) continue;
      const replacedSocketId = seat.socketId === socketId ? null : seat.socketId;
      seat.socketId = socketId;
      seat.browserId = browserId ?? seat.browserId;
      if (!this.#isConnected(playerId)) this.#dispatch({ type: 'SET_CONNECTED', playerId, connected: true });
      return { playerId, replacedSocketId };
    }
    return null;
  }

  /** Ignored unless the socket still controls the seat: disconnects can arrive after a rejoin. */
  disconnect(playerId: string, socketId: string): void {
    const seat = this.#seats.get(playerId);
    if (seat?.socketId !== socketId) return;
    seat.socketId = null;
    this.#dispatch({ type: 'SET_CONNECTED', playerId, connected: false });
  }

  /**
   * Carries on with a saved game. Everyone lost their connection when it was saved, so the clock stopped
   * then, and the time since is given back once somebody returns.
   */
  resume(savedAt: number): void {
    for (const player of this.#state.players) {
      if (!player.isBot && player.connected) this.#dispatch({ type: 'SET_CONNECTED', playerId: player.id, connected: false }, savedAt);
    }
    this.#scheduleDeadline();
    this.#scheduleBot();
  }

  leave(playerId: string): void {
    this.#seats.delete(playerId);
    this.#dispatch({ type: 'FORFEIT', playerId });
  }

  /**
   * The host sends somebody away. Their seat is taken from them before anyone hears of it: `release` gets
   * the connection that controlled it, if there was one.
   */
  removePlayer(hostId: string, targetId: string, release: (socketId: string) => void): RuleFailure | null {
    return this.#dispatch({ type: 'REMOVE_PLAYER', playerId: hostId, targetId }, Date.now(), () => {
      const seat = this.#seats.get(targetId);
      if (!seat) return;
      this.#seats.delete(targetId);
      if (seat.browserId !== null && !this.#removed.includes(seat.browserId)) this.#removed.push(seat.browserId);
      if (this.#removed.length > MAX_REMOVED) this.#removed.shift();
      if (seat.socketId !== null) release(seat.socketId);
    });
  }

  addBot(hostId: string): RuleFailure | null {
    return this.#dispatch({ type: 'ADD_BOT', playerId: hostId, botId: randomBytes(8).toString('hex') });
  }

  perform(intent: PlayerIntent): RuleFailure | null {
    return this.#dispatch(intent);
  }

  close(): void {
    this.#closed = true;
    this.#timer.clear();
    this.#clearBotTimer();
  }

  #isConnected(playerId: string): boolean {
    return this.#state.players.some((p) => p.id === playerId && p.connected);
  }

  /** `onAccepted` runs before anybody is told of the change. */
  #dispatch(action: Action, now = Date.now(), onAccepted?: () => void): RuleFailure | null {
    const { rng, durations, onUpdate } = this.#deps;
    const result = applyAction(this.#state, action, { rng, durations, now });
    if (result.error) return result.error;
    if (result.state === this.#state) return null;

    this.#state = result.state;
    onAccepted?.();
    this.#dropRemovedSeats();
    this.#scheduleDeadline();
    this.#scheduleBot();
    onUpdate(this, result.events);
    return null;
  }

  /** The engine frees lobby seats whose grace period expired. */
  #dropRemovedSeats(): void {
    const present = new Set(this.#state.players.map((p) => p.id));
    for (const playerId of this.#seats.keys()) {
      if (!present.has(playerId)) this.#seats.delete(playerId);
    }
  }

  #scheduleDeadline(): void {
    const { deadline } = this.#state;
    if (!deadline || this.#closed) return this.#timer.clear();
    this.#timer.set(deadline.at, () => {
      try {
        this.#dispatch(actionForDeadline(deadline));
      } catch (error) {
        console.error(`Room ${this.code}: timed action failed`, error);
      }
    });
  }

  #clearBotTimer(): void {
    this.#botTimer.clear();
    this.#botTaskKey = null;
  }

  /**
   * Bots only ever act from here, once per accepted change of state. A refused or missing move
   * changes nothing, so it is not retried, and the deadline carries the game on as for anyone else.
   */
  #scheduleBot(): void {
    const task = this.#closed ? null : botTask(this.publicState);
    if (!task) return this.#clearBotTimer();
    if (task.key === this.#botTaskKey) return;
    this.#botTaskKey = task.key;
    this.#botTimer.set(Date.now() + this.#botDelay(task), () => {
      this.#botTaskKey = null;
      try {
        this.#actAsBot(task.key);
      } catch (error) {
        console.error(`Room ${this.code}: bot move failed`, error);
      }
    });
  }

  #botDelay({ awaitingAnswer }: BotTask): number {
    const { thinkMinMs, thinkMaxMs, offerPatienceMs } = this.#deps.botTiming;
    return awaitingAnswer ? offerPatienceMs : thinkMinMs + this.#deps.botRng.int(thinkMaxMs - thinkMinMs + 1);
  }

  #actAsBot(expectedKey: string): void {
    const state = this.publicState;
    const task = botTask(state);
    if (this.#closed || task?.key !== expectedKey) return;
    const botId = task.botIds[this.#deps.botRng.int(task.botIds.length)];
    const intent = botId === undefined ? null : decide(state, botId, this.#deps.botRng);
    if (!intent) return;
    const error = this.#dispatch(intent);
    if (error) console.warn(`Room ${this.code}: bot ${intent.type} refused: ${error.code} ${JSON.stringify(error.message)}`);
  }
}
