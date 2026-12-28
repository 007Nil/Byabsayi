import {
  LOG_LIMIT,
  type GameEvent,
  type MoneyReason,
  type PartyId,
  type PendingAction,
  type Player,
  type PropertyState,
  type TurnPhase,
  getCard,
  getTile,
} from '@byabsayi/shared';
import { RuleError, type EngineDeps, type EngineState } from './types.js';

/** One action in progress. `state` is a private draft, so engine modules may mutate it freely. */
export interface Ctx extends EngineDeps {
  state: EngineState;
  events: GameEvent[];
}

export function emit(ctx: Ctx, event: GameEvent): void {
  ctx.events.push(event);
}

export function log(ctx: Ctx, text: string): void {
  const entries = ctx.state.log;
  entries.push({ id: (entries.at(-1)?.id ?? 0) + 1, at: ctx.now, text });
  if (entries.length > LOG_LIMIT) entries.splice(0, entries.length - LOG_LIMIT);
}

const indianDigits = new Intl.NumberFormat('en-IN');
export const rupees = (amount: number): string => `₹${indianDigits.format(amount)}`;

export function getPlayer(state: EngineState, playerId: string): Player {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) throw new RuleError('NOT_ALLOWED', 'You are not in this game.');
  return player;
}

export function currentPlayer(state: EngineState): Player {
  if (state.currentPlayerId === null) throw new RuleError('WRONG_PHASE', 'The game has not started.');
  return getPlayer(state, state.currentPlayerId);
}

export const activePlayers = (state: EngineState): Player[] => state.players.filter((p) => !p.bankrupt);

export function getProperty(state: EngineState, tileId: number): PropertyState {
  const property = state.properties[tileId];
  if (!property) throw new RuleError('INVALID_TILE', 'That tile cannot be owned.');
  return property;
}

/** Begins a new timed step. Every phase change goes through here so its clock always restarts. */
export function beginStep(ctx: Ctx, phase: TurnPhase, pending: PendingAction | null, durationMs: number): void {
  ctx.state.phase = phase;
  ctx.state.pending = pending;
  ctx.state.secret.stepSeq += 1;
  ctx.state.secret.stepEndsAt = ctx.now + durationMs;
}

/** The only function that changes a wallet after the game starts. */
export function transfer(
  ctx: Ctx,
  from: PartyId,
  to: PartyId,
  amount: number,
  reason: MoneyReason,
  tileId?: number,
): void {
  if (amount === 0) return;
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`Invalid transfer amount ${amount}`);
  if (from !== 'BANK') {
    const payer = getPlayer(ctx.state, from);
    if (payer.cash < amount) throw new RuleError('INSUFFICIENT_FUNDS', `You need ${rupees(amount)}.`);
    payer.cash -= amount;
  }
  if (to !== 'BANK') getPlayer(ctx.state, to).cash += amount;
  emit(ctx, { type: 'MONEY', from, to, amount, reason, ...(tileId === undefined ? {} : { tileId }) });
}

export function acquireProperty(ctx: Ctx, player: Player, tileId: number, price: number, via: 'PURCHASE' | 'AUCTION'): void {
  transfer(ctx, player.id, 'BANK', price, via, tileId);
  getProperty(ctx.state, tileId).ownerId = player.id;
  emit(ctx, { type: 'PROPERTY_ACQUIRED', playerId: player.id, tileId, price });
  log(ctx, `${player.name} bought ${getTile(tileId).name} for ${rupees(price)}.`);
}

const heldCards = (state: EngineState, playerId: string): string[] => (state.secret.heldJailCards[playerId] ??= []);

/** Moves a jail-free card from its deck to the player. */
export function giveJailCard(ctx: Ctx, player: Player, cardId: string): void {
  const deck = ctx.state.secret.decks[getCard(cardId).deck];
  deck.splice(deck.indexOf(cardId), 1);
  heldCards(ctx.state, player.id).push(cardId);
  player.jailFreeCards += 1;
}

/** Returns one held jail-free card to the bottom of the deck it came from. */
export function returnJailCard(ctx: Ctx, player: Player): void {
  const cardId = heldCards(ctx.state, player.id).shift();
  if (cardId === undefined) throw new RuleError('NOT_ALLOWED', 'You have no jail-free card.');
  ctx.state.secret.decks[getCard(cardId).deck].push(cardId);
  player.jailFreeCards -= 1;
}

/** Moves the actual cards, so each one still returns to the deck it came from. */
export function transferJailCards(ctx: Ctx, from: Player, to: Player, count = from.jailFreeCards): void {
  const cards = heldCards(ctx.state, from.id).splice(0, count);
  if (cards.length !== count) throw new Error(`${from.id} does not hold ${count} jail-free cards`);
  heldCards(ctx.state, to.id).push(...cards);
  to.jailFreeCards += count;
  from.jailFreeCards -= count;
}
