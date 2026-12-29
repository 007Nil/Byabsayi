import {
  getTile,
  PAST_TRADES_LIMIT,
  tradeProblem,
  type Player,
  type TradeEndReason,
  type TradeOffer,
  type TradeSide,
} from '@byabsayi/shared';
import { emit, getPlayer, getProperty, log, rupees, transfer, transferJailCards, type Ctx } from './context.js';
import { RuleError, type EngineState, type PlayerIntent } from './types.js';

type Proposal = Omit<Extract<PlayerIntent, { type: 'TRADE_PROPOSE' }>, 'type' | 'playerId'>;

const copySide = ({ cash, tileIds, jailFreeCards }: TradeSide): TradeSide => ({ cash, tileIds: [...tileIds], jailFreeCards });

function describe({ cash, tileIds, jailFreeCards }: TradeSide): string {
  const parts = tileIds.map((id) => getTile(id).name);
  if (cash > 0) parts.push(rupees(cash));
  if (jailFreeCards > 0) parts.push(jailFreeCards === 1 ? 'a jail-free card' : `${jailFreeCards} jail-free cards`);
  const last = parts.pop() ?? 'nothing';
  return parts.length > 0 ? `${parts.join(', ')} and ${last}` : last;
}

const nameOf = (ctx: Ctx, playerId: string): string => getPlayer(ctx.state, playerId).name;

/** Takes an offer off the table and remembers how it ended. */
function removeOffer(ctx: Ctx, trade: TradeOffer, accepted: boolean): void {
  const { state } = ctx;
  state.trades = state.trades.filter((open) => open.id !== trade.id);
  state.pastTrades.push({
    turn: state.turn,
    fromId: trade.fromId,
    toId: trade.toId,
    tileIds: [...trade.give.tileIds, ...trade.receive.tileIds],
    accepted,
  });
  if (state.pastTrades.length > PAST_TRADES_LIMIT) state.pastTrades.shift();
}

function cancelOffer(ctx: Ctx, trade: TradeOffer, reason: TradeEndReason): void {
  removeOffer(ctx, trade, false);
  emit(ctx, { type: 'TRADE_CANCELLED', trade, reason });
}

function openOffer(ctx: Ctx, tradeId: string): TradeOffer {
  const trade = ctx.state.trades.find((open) => open.id === tradeId);
  if (!trade) throw new RuleError('TRADE_CLOSED', 'That offer is no longer open.');
  return trade;
}

export function proposeTrade(ctx: Ctx, player: Player, { toId, give, receive, counterTo }: Proposal): void {
  const { state } = ctx;
  const terms = { fromId: player.id, toId, give: copySide(give), receive: copySide(receive) };
  const problem = tradeProblem(state, terms);
  if (problem) throw new RuleError(problem.code, problem.message);
  const recipient = getPlayer(state, toId);
  if (!recipient.connected) throw new RuleError('INVALID_TRADE', `${recipient.name} is away.`);

  if (counterTo !== undefined) {
    const original = openOffer(ctx, counterTo);
    if (original.fromId !== toId || original.toId !== player.id) {
      throw new RuleError('NOT_ALLOWED', 'You can only counter an offer made to you.');
    }
    cancelOffer(ctx, original, 'COUNTERED');
  }
  // One offer in each direction between two players, one of whom has the turn: at most 2 * (players - 1).
  const earlier = state.trades.find((open) => open.fromId === player.id && open.toId === toId);
  if (earlier) cancelOffer(ctx, earlier, 'REPLACED');

  state.secret.tradeSeq += 1;
  const trade: TradeOffer = { id: `trade-${state.secret.tradeSeq}`, ...terms };
  state.trades.push(trade);
  const isCounter = counterTo !== undefined;
  emit(ctx, { type: 'TRADE_PROPOSED', trade, isCounter });
  log(ctx, `${player.name} ${isCounter ? 'countered: ' : ''}offered ${recipient.name} ${describe(give)} for ${describe(receive)}.`);
}

export function respondToTrade(ctx: Ctx, player: Player, tradeId: string, accept: boolean): void {
  const trade = openOffer(ctx, tradeId);
  if (trade.toId !== player.id) throw new RuleError('NOT_ALLOWED', 'That offer was not made to you.');
  if (!accept) {
    removeOffer(ctx, trade, false);
    emit(ctx, { type: 'TRADE_DECLINED', trade });
    log(ctx, `${player.name} declined ${nameOf(ctx, trade.fromId)}’s offer.`);
    return;
  }
  // Offers that stop being possible are dropped at once, so this is a second line of defence.
  const problem = tradeProblem(ctx.state, trade);
  if (problem) throw new RuleError(problem.code, problem.message);

  removeOffer(ctx, trade, true);
  const from = getPlayer(ctx.state, trade.fromId);
  handOver(ctx, from, player, trade.give);
  handOver(ctx, player, from, trade.receive);
  emit(ctx, { type: 'TRADE_ACCEPTED', trade });
  log(ctx, `${player.name} accepted: ${from.name} gave ${describe(trade.give)} for ${describe(trade.receive)}.`);
}

function handOver(ctx: Ctx, from: Player, to: Player, side: TradeSide): void {
  for (const tileId of side.tileIds) getProperty(ctx.state, tileId).ownerId = to.id;
  transferJailCards(ctx, from, to, side.jailFreeCards);
  transfer(ctx, from.id, to.id, side.cash, 'TRADE');
}

export function cancelTrade(ctx: Ctx, player: Player, tradeId: string): void {
  const trade = openOffer(ctx, tradeId);
  if (trade.fromId !== player.id) throw new RuleError('NOT_ALLOWED', 'Only the player who made the offer can cancel it.');
  cancelOffer(ctx, trade, 'WITHDRAWN');
  log(ctx, `${player.name} withdrew the offer to ${nameOf(ctx, trade.toId)}.`);
}

/** Ends every offer to or from a player who is no longer there to stand by it. */
export function cancelOffersOf(ctx: Ctx, player: Player): void {
  for (const trade of ctx.state.trades.filter((open) => open.fromId === player.id || open.toId === player.id)) {
    lapse(ctx, trade, 'PLAYER_LEFT');
  }
}

function lapse(ctx: Ctx, trade: TradeOffer, reason: TradeEndReason): void {
  cancelOffer(ctx, trade, reason);
  log(ctx, `The offer from ${nameOf(ctx, trade.fromId)} to ${nameOf(ctx, trade.toId)} lapsed.`);
}

/**
 * Runs after every action, so an open offer always means what it meant when it was made: it ends with
 * the step, with either player, and as soon as anything it promises changes.
 */
export function dropLapsedOffers(ctx: Ctx, before: EngineState): void {
  const { state } = ctx;
  for (const trade of [...state.trades]) {
    const reason = lapseReason(state, before, trade);
    if (reason) lapse(ctx, trade, reason);
  }
}

function lapseReason(state: EngineState, before: EngineState, trade: TradeOffer): TradeEndReason | null {
  if (state.players.some((p) => p.bankrupt && (p.id === trade.fromId || p.id === trade.toId))) return 'PLAYER_LEFT';
  if (state.phase !== 'MANAGE_PROPERTIES' || state.secret.stepSeq !== before.secret.stepSeq) return 'TURN_ENDED';
  // Mortgaging a deed that is on the table would otherwise change what the other player agreed to.
  const changed = [...trade.give.tileIds, ...trade.receive.tileIds].some(
    (tileId) => state.properties[tileId]?.mortgaged !== before.properties[tileId]?.mortgaged,
  );
  return changed || tradeProblem(state, trade) ? 'CHANGED' : null;
}
