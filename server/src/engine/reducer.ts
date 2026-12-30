import { getTile, isOwnable, MAX_CONSECUTIVE_DOUBLES, MAX_SKIPPED_TURNS, type Player } from '@byabsayi/shared';
import { closeAuction, passAuction, placeBid, removeBidder, startAuction } from './auction.js';
import { eliminatePlayer } from './bankruptcy.js';
import { build, mortgage, sellBuilding, unmortgage } from './building.js';
import { applyCard } from './cards.js';
import { acquireProperty, currentPlayer, emit, getPlayer, log, type Ctx } from './context.js';
import { deriveDeadline } from './deadline.js';
import { activeDebt, autoResolveDebt, declareBankruptcy, removeFromDebts, settleDebt } from './debt.js';
import { answerEnd, proposeEnd, settleEndVote } from './endVote.js';
import { payJailFine, rollInJail, sendToJail, useJailCard } from './jail.js';
import { resolveLanding } from './landing.js';
import { addBot, addPlayer, removeBot, removeFromLobby, reopenLobby, setRoundLimit, startGame } from './lobby.js';
import { startMove } from './movement.js';
import { pauseOrResume } from './pause.js';
import { removePlayer } from './removal.js';
import { cancelTrade, dropLapsedOffers, proposeTrade, respondToTrade } from './trade.js';
import { advanceTurn, endTurn, finishTileAction } from './turn.js';
import { RuleError, type Action, type ActionResult, type EngineDeps, type EngineState } from './types.js';

/**
 * The whole game as a pure function: never mutates `state`, performs no I/O, and takes time and
 * randomness only from `deps`. A stale timer action returns the same state object with no events.
 */
export function applyAction(state: EngineState, action: Action, deps: EngineDeps): ActionResult {
  if ('deadlineId' in action && action.deadlineId !== state.deadline?.id) return { state, events: [] };

  const ctx: Ctx = { ...deps, state: structuredClone(state), events: [] };
  try {
    dispatch(ctx, action);
  } catch (error) {
    if (error instanceof RuleError) return { error: { code: error.code, message: error.message } };
    throw error;
  }
  pauseOrResume(ctx);
  settleEndVote(ctx);
  dropLapsedOffers(ctx, state);
  transferHostIfGone(ctx);
  ctx.state.deadline = deriveDeadline(ctx.state);
  ctx.state.version += 1;
  return { state: ctx.state, events: ctx.events };
}

function dispatch(ctx: Ctx, action: Action): void {
  const { state } = ctx;
  switch (action.type) {
    case 'ADD_PLAYER':
      return addPlayer(ctx, action);
    case 'SET_CONNECTED':
      return setConnected(ctx, getPlayer(state, action.playerId), action.connected);
    case 'FORFEIT':
      return leaveForGood(ctx, getPlayer(state, action.playerId));
    case 'MOVE_DONE':
      if (state.phase === 'MOVING') resolveLanding(ctx, currentPlayer(state));
      return;
    case 'CARD_DONE':
      if (state.pending?.type === 'CARD') applyCard(ctx, currentPlayer(state), state.pending.card);
      return;
    case 'TIMEOUT':
      return handleTimeout(ctx);

    case 'START':
      return startGame(ctx, getPlayer(state, action.playerId));
    case 'REMATCH':
      return reopenLobby(ctx, getPlayer(state, action.playerId));
    case 'ROLL':
      return roll(ctx, requireTurn(ctx, action.playerId, 'ROLL_DICE'));
    case 'JAIL_PAY':
      return payJailFine(ctx, requireTurn(ctx, action.playerId, 'ROLL_DICE'));
    case 'JAIL_USE_CARD':
      return useJailCard(ctx, requireTurn(ctx, action.playerId, 'ROLL_DICE'));
    case 'END_TURN':
      requireTurn(ctx, action.playerId, 'MANAGE_PROPERTIES');
      return endTurn(ctx);
    case 'BUY':
      return buy(ctx, action.playerId);
    case 'DECLINE':
      return decline(ctx, action.playerId);
    case 'BUILD':
      return build(ctx, requireTurn(ctx, action.playerId, 'MANAGE_PROPERTIES'), action.tileId);
    case 'UNMORTGAGE':
      return unmortgage(ctx, requireTurn(ctx, action.playerId, 'MANAGE_PROPERTIES'), action.tileId);
    case 'SELL_BUILDING':
      return sellBuilding(ctx, requireCanRaiseCash(ctx, action.playerId), action.tileId);
    case 'MORTGAGE':
      return mortgage(ctx, requireCanRaiseCash(ctx, action.playerId), action.tileId);
    case 'BID':
      return placeBid(ctx, getPlayer(state, action.playerId), action.tileId, action.amount);
    case 'PASS':
      return passAuction(ctx, getPlayer(state, action.playerId), action.tileId);
    case 'SETTLE_DEBT':
      return settleDebt(ctx, getPlayer(state, action.playerId));
    case 'DECLARE_BANKRUPTCY':
      return declareBankruptcy(ctx, getPlayer(state, action.playerId));
    case 'TRADE_PROPOSE':
      return proposeTrade(ctx, getPlayer(state, action.playerId), action);
    case 'TRADE_RESPOND':
      return respondToTrade(ctx, getPlayer(state, action.playerId), action.tradeId, action.accept);
    case 'TRADE_CANCEL':
      return cancelTrade(ctx, getPlayer(state, action.playerId), action.tradeId);
    case 'PROPOSE_END':
      return proposeEnd(ctx, getPlayer(state, action.playerId));
    case 'ANSWER_END':
      return answerEnd(ctx, getPlayer(state, action.playerId), action.agree);
    case 'ADD_BOT':
      return addBot(ctx, getPlayer(state, action.playerId), action.botId);
    case 'REMOVE_BOT':
      return removeBot(ctx, getPlayer(state, action.playerId), action.botId);
    case 'SET_ROUND_LIMIT':
      return setRoundLimit(ctx, getPlayer(state, action.playerId), action.roundLimit);
    case 'REMOVE_PLAYER':
      return removePlayer(ctx, getPlayer(state, action.playerId), action.targetId);
  }
}

function requireTurn(ctx: Ctx, playerId: string, phase: 'ROLL_DICE' | 'MANAGE_PROPERTIES' | 'ACTION_REQUIRED'): Player {
  const player = getPlayer(ctx.state, playerId);
  if (ctx.state.phase !== phase) throw new RuleError('WRONG_PHASE', 'You cannot do that right now.');
  if (ctx.state.currentPlayerId !== playerId) throw new RuleError('NOT_YOUR_TURN', 'It is not your turn.');
  return player;
}

/** Selling and mortgaging are open to the active debtor, or to the current player while managing. */
function requireCanRaiseCash(ctx: Ctx, playerId: string): Player {
  const debt = activeDebt(ctx.state);
  if (!debt) return requireTurn(ctx, playerId, 'MANAGE_PROPERTIES');
  if (debt.debtorId !== playerId) throw new RuleError('NOT_YOUR_TURN', 'Another player is resolving a debt.');
  return getPlayer(ctx.state, playerId);
}

function roll(ctx: Ctx, player: Player): void {
  const dice: [number, number] = [ctx.rng.die(), ctx.rng.die()];
  ctx.state.dice = dice;
  emit(ctx, { type: 'DICE_ROLLED', playerId: player.id, dice });
  log(ctx, `${player.name} rolled ${dice[0]} and ${dice[1]}.`);
  if (player.jail.inJail) return rollInJail(ctx, player, dice);

  ctx.state.doublesCount = dice[0] === dice[1] ? ctx.state.doublesCount + 1 : 0;
  if (ctx.state.doublesCount >= MAX_CONSECUTIVE_DOUBLES) {
    sendToJail(ctx, player);
    advanceTurn(ctx);
    return;
  }
  startMove(ctx, player, dice[0] + dice[1]);
}

function requirePurchase(ctx: Ctx, playerId: string): { player: Player; tileId: number } {
  const player = requireTurn(ctx, playerId, 'ACTION_REQUIRED');
  const { pending } = ctx.state;
  if (pending?.type !== 'BUY_OR_AUCTION') throw new RuleError('WRONG_PHASE', 'There is nothing to buy.');
  return { player, tileId: pending.tileId };
}

function buy(ctx: Ctx, playerId: string): void {
  const { player, tileId } = requirePurchase(ctx, playerId);
  const tile = getTile(tileId);
  if (!isOwnable(tile)) throw new RuleError('INVALID_TILE', 'That tile cannot be bought.');
  acquireProperty(ctx, player, tileId, tile.price, 'PURCHASE');
  finishTileAction(ctx);
}

function decline(ctx: Ctx, playerId: string): void {
  const { player, tileId } = requirePurchase(ctx, playerId);
  log(ctx, `${player.name} declined ${getTile(tileId).name}.`);
  startAuction(ctx, tileId);
}

function handleTimeout(ctx: Ctx): void {
  const { state } = ctx;
  if (state.phase === 'LOBBY') return releaseExpiredSeats(ctx);
  if (state.phase === 'ROLL_DICE') {
    const player = currentPlayer(state);
    return player.connected ? roll(ctx, player) : skipTurn(ctx, player);
  }
  if (state.phase === 'MANAGE_PROPERTIES') return endTurn(ctx);
  switch (state.pending?.type) {
    case 'BUY_OR_AUCTION':
      return decline(ctx, currentPlayer(state).id);
    case 'AUCTION':
      return closeAuction(ctx);
    case 'DEBT_RESOLUTION':
      return autoResolveDebt(ctx);
  }
}

function releaseExpiredSeats(ctx: Ctx): void {
  const dueAt = ctx.state.deadline?.at ?? ctx.now;
  for (const player of [...ctx.state.players]) {
    if (player.graceEndsAt !== null && player.graceEndsAt <= dueAt) removeFromLobby(ctx, player);
  }
}

function skipTurn(ctx: Ctx, player: Player): void {
  player.skippedTurns += 1;
  emit(ctx, { type: 'TURN_SKIPPED', playerId: player.id });
  log(ctx, `${player.name} is away and misses a turn.`);
  if (player.skippedTurns >= MAX_SKIPPED_TURNS) forfeit(ctx, player);
  else advanceTurn(ctx);
}

function setConnected(ctx: Ctx, player: Player, connected: boolean): void {
  if (player.connected === connected) return;
  player.connected = connected;
  player.graceEndsAt = connected ? null : ctx.now + ctx.durations.graceMs;
  if (connected) player.skippedTurns = 0;
  emit(ctx, { type: 'CONNECTION_CHANGED', playerId: player.id, connected });
  log(ctx, `${player.name} ${connected ? 'reconnected' : 'lost connection'}.`);
}

function leaveForGood(ctx: Ctx, player: Player): void {
  if (ctx.state.phase === 'LOBBY') return removeFromLobby(ctx, player);
  player.connected = false;
  player.graceEndsAt = null;
  emit(ctx, { type: 'PLAYER_LEFT', playerId: player.id });
  log(ctx, `${player.name} left.`);
  if (ctx.state.phase !== 'GAME_OVER' && !player.bankrupt) forfeit(ctx, player);
}

/** Takes a player out mid-game and repairs whatever they were part of. */
function forfeit(ctx: Ctx, player: Player): void {
  const { state } = ctx;
  const debt = activeDebt(state);
  if (eliminatePlayer(ctx, player, debt?.debtorId === player.id ? debt.creditorId : 'BANK')) return;
  // Auctions and debts finish first even if the current player left; finishTileAction then moves on.
  if (state.pending?.type === 'AUCTION') removeBidder(ctx, player.id);
  else if (state.pending?.type === 'DEBT_RESOLUTION') removeFromDebts(ctx, player.id);
  else if (state.currentPlayerId === player.id) advanceTurn(ctx);
}

/** Moves host rights to another human once the host has left or outstayed their grace period. */
function transferHostIfGone(ctx: Ctx): void {
  const { players } = ctx.state;
  const host = players.find((p) => p.isHost);
  if (host && (host.connected || (host.graceEndsAt !== null && host.graceEndsAt > ctx.now))) return;
  const humans = players.filter((p) => p !== host && !p.isBot);
  const next = humans.find((p) => p.connected) ?? (host ? undefined : humans[0]);
  if (!next) return;
  if (host) host.isHost = false;
  next.isHost = true;
  emit(ctx, { type: 'HOST_CHANGED', playerId: next.id });
  log(ctx, `${next.name} is now the host.`);
}
