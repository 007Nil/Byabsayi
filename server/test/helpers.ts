import { AVATARS, PLAYER_COLORS, type GameEvent, type Player, type RoundLimit, type StartingCash } from '@byabsayi/shared';
import { DEFAULT_DURATIONS } from '../src/config.js';
import { createGame } from '../src/engine/lobby.js';
import { applyAction } from '../src/engine/reducer.js';
import type { Action, EngineState, Rng } from '../src/engine/types.js';

export const durations = DEFAULT_DURATIONS;

/** Dice come from the script, in order; running out is a test bug. Shuffles are deterministic. */
export function scriptedRng(...dice: number[]): Rng {
  return {
    die: () => {
      const next = dice.shift();
      if (next === undefined) throw new Error('Scripted dice ran out');
      return next;
    },
    int: () => 0,
  };
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/**
 * Drives the pure engine. Every state is frozen before use, so any mutation of the input throws.
 */
export class Game {
  state: EngineState;
  now = 1_000_000;
  events: GameEvent[] = [];

  constructor(playerCount = 3, options: { startingCash?: StartingCash; roundLimit?: RoundLimit; started?: boolean } = {}) {
    this.state = createGame({ roomCode: 'TESTS', settings: { startingCash: options.startingCash ?? 15000, maxPlayers: 6 } });
    for (let i = 0; i < playerCount; i++) this.add(`p${i}`);
    if (options.roundLimit) this.do({ type: 'SET_ROUND_LIMIT', playerId: 'p0', roundLimit: options.roundLimit });
    if (options.started ?? true) this.do({ type: 'START', playerId: 'p0' });
  }

  add(playerId: string): void {
    const seat = this.state.players.length;
    this.do({ type: 'ADD_PLAYER', playerId, name: playerId, avatar: AVATARS[seat]!, color: PLAYER_COLORS[seat]! });
  }

  /** Applies an action that must succeed. */
  do(action: Action, ...dice: number[]): this {
    const result = applyAction(deepFreeze(this.state), action, { rng: scriptedRng(...dice), now: this.now, durations });
    if (result.error) throw new Error(`${action.type} rejected: ${result.error.code} ${result.error.message}`);
    this.state = result.state;
    this.events = result.events;
    return this;
  }

  /** Applies an action that must be rejected, and returns the error code. */
  rejects(action: Action): string {
    const result = applyAction(deepFreeze(this.state), action, { rng: scriptedRng(1, 2), now: this.now, durations });
    if (!result.error) throw new Error(`${action.type} was unexpectedly accepted`);
    return result.error.code;
  }

  /** Advances the clock to the current deadline and fires it, as GameRoom would. */
  expire(...dice: number[]): this {
    const { deadline } = this.state;
    if (!deadline) throw new Error('No deadline to expire');
    this.now = Math.max(this.now, deadline.at);
    const type = deadline.kind === 'MOVE' ? 'MOVE_DONE' : deadline.kind === 'CARD' ? 'CARD_DONE' : 'TIMEOUT';
    return this.do({ type, deadlineId: deadline.id }, ...dice);
  }

  /** Rolls for the current player and finishes the token movement. */
  roll(a: number, b: number): this {
    this.do({ type: 'ROLL', playerId: this.current.id }, a, b);
    return this.state.phase === 'MOVING' ? this.expire() : this;
  }

  endTurn(): this {
    return this.do({ type: 'END_TURN', playerId: this.current.id });
  }

  /** Edits the state directly to set up a scenario. */
  arrange(edit: (state: EngineState) => void): this {
    const draft = structuredClone(this.state);
    edit(draft);
    this.state = draft;
    return this;
  }

  place(playerId: string, position: number): this {
    return this.arrange((s) => void (s.players.find((p) => p.id === playerId)!.position = position));
  }

  cash(playerId: string, cash: number): this {
    return this.arrange((s) => void (s.players.find((p) => p.id === playerId)!.cash = cash));
  }

  give(playerId: string, tileIds: number[], extra: { buildingLevel?: number; mortgaged?: boolean } = {}): this {
    return this.arrange((s) => {
      for (const id of tileIds) s.properties[id] = { ownerId: playerId, buildingLevel: 0, mortgaged: false, ...extra };
    });
  }

  jail(playerId: string, attempts = 0): this {
    return this.arrange((s) => {
      const player = s.players.find((p) => p.id === playerId)!;
      player.position = 9;
      player.jail = { inJail: true, attempts };
    });
  }

  /** Puts a card on top of its deck. */
  stack(cardId: string): this {
    return this.arrange((s) => {
      const deck = cardId.startsWith('chance') ? s.secret.decks.CHANCE : s.secret.decks.COMMUNITY_CHEST;
      deck.splice(deck.indexOf(cardId), 1);
      deck.unshift(cardId);
    });
  }

  /** Lands p0 on a chance tile (15), showing the given chance card. */
  drawChance(cardId: string): this {
    return this.stack(cardId).place('p0', 12).roll(1, 2);
  }

  player(id: string): Player {
    return this.state.players.find((p) => p.id === id)!;
  }

  get current(): Player {
    return this.player(this.state.currentPlayerId!);
  }

  get auction() {
    if (this.state.pending?.type !== 'AUCTION') throw new Error(`No auction: ${this.state.phase}`);
    return this.state.pending.auction;
  }

  get debts() {
    if (this.state.pending?.type !== 'DEBT_RESOLUTION') throw new Error(`No debts: ${this.state.phase}`);
    return this.state.pending.debts;
  }

  eventTypes(): string[] {
    return this.events.map((e) => e.type);
  }
}
