import { getTile, MIN_BID_INCREMENT, type AuctionState, type Player } from '@byabsayi/shared';
import { acquireProperty, activePlayers, beginStep, emit, getPlayer, log, rupees, type Ctx } from './context.js';
import { finishTileAction } from './turn.js';
import { RuleError } from './types.js';

export const nextMinimumBid = (auction: AuctionState): number => auction.highBid + MIN_BID_INCREMENT;

export function startAuction(ctx: Ctx, tileId: number): void {
  openBidding(ctx, tileId, activePlayers(ctx.state).map((p) => p.id));
  emit(ctx, { type: 'AUCTION_STARTED', tileId });
  log(ctx, `${getTile(tileId).name} goes to auction.`);
  closeIfDecided(ctx);
}

function openBidding(ctx: Ctx, tileId: number, bidderIds: string[]): void {
  const auction: AuctionState = {
    tileId,
    highBid: 0,
    highBidderId: null,
    bidderIds,
    passedIds: [],
    bids: {},
    endsAt: ctx.now + ctx.durations.auctionMs,
  };
  beginStep(ctx, 'ACTION_REQUIRED', { type: 'AUCTION', auction }, ctx.durations.auctionMs);
}

function currentAuction(ctx: Ctx): AuctionState | null {
  return ctx.state.pending?.type === 'AUCTION' ? ctx.state.pending.auction : null;
}

function requireBidder(ctx: Ctx, player: Player, tileId: number): AuctionState {
  const auction = currentAuction(ctx);
  if (!auction || auction.tileId !== tileId || ctx.now >= auction.endsAt) {
    throw new RuleError('AUCTION_CLOSED', 'That auction is over.');
  }
  if (!auction.bidderIds.includes(player.id)) throw new RuleError('NOT_ALLOWED', 'You are not in this auction.');
  if (auction.passedIds.includes(player.id)) throw new RuleError('NOT_ALLOWED', 'You already passed.');
  if (auction.highBidderId === player.id) throw new RuleError('NOT_ALLOWED', 'You already have the high bid.');
  return auction;
}

export function placeBid(ctx: Ctx, player: Player, tileId: number, amount: number): void {
  const auction = requireBidder(ctx, player, tileId);
  const minimum = nextMinimumBid(auction);
  if (!Number.isInteger(amount) || amount < minimum) {
    throw new RuleError('BID_TOO_LOW', `The next bid must be at least ${rupees(minimum)}.`);
  }
  if (amount > player.cash) throw new RuleError('INSUFFICIENT_FUNDS', 'You cannot bid more than your cash.');
  auction.highBid = amount;
  auction.highBidderId = player.id;
  auction.bids[player.id] = amount;
  auction.endsAt = Math.max(auction.endsAt, ctx.now + ctx.durations.auctionExtendMs);
  emit(ctx, { type: 'AUCTION_BID', tileId, playerId: player.id, amount });
  log(ctx, `${player.name} bid ${rupees(amount)}.`);
  closeIfDecided(ctx);
}

export function passAuction(ctx: Ctx, player: Player, tileId: number): void {
  const auction = requireBidder(ctx, player, tileId);
  auction.passedIds.push(player.id);
  emit(ctx, { type: 'AUCTION_PASSED', tileId, playerId: player.id });
  closeIfDecided(ctx);
}

/** Ends the auction early once nobody except the high bidder could still bid. */
function closeIfDecided(ctx: Ctx): void {
  const auction = currentAuction(ctx);
  if (!auction) return;
  const someoneCanAct = auction.bidderIds.some(
    (id) =>
      id !== auction.highBidderId &&
      !auction.passedIds.includes(id) &&
      getPlayer(ctx.state, id).cash >= nextMinimumBid(auction),
  );
  if (!someoneCanAct) closeAuction(ctx);
}

export function closeAuction(ctx: Ctx): void {
  const auction = currentAuction(ctx);
  if (!auction) return;
  const { tileId, highBidderId, highBid } = auction;
  if (highBidderId) acquireProperty(ctx, getPlayer(ctx.state, highBidderId), tileId, highBid, 'AUCTION');
  else log(ctx, `Nobody bid for ${getTile(tileId).name}.`);
  emit(ctx, { type: 'AUCTION_ENDED', tileId, winnerId: highBidderId, amount: highBid });
  finishTileAction(ctx);
}

/** A bidder left the game. If they held the high bid, bidding reopens from scratch. */
export function removeBidder(ctx: Ctx, playerId: string): void {
  const auction = currentAuction(ctx);
  if (!auction) return;
  auction.bidderIds = auction.bidderIds.filter((id) => id !== playerId);
  auction.passedIds = auction.passedIds.filter((id) => id !== playerId);
  delete auction.bids[playerId];
  if (auction.highBidderId === playerId) {
    openBidding(ctx, auction.tileId, auction.bidderIds);
    log(ctx, `The high bidder left. Bidding for ${getTile(auction.tileId).name} restarts.`);
  }
  closeIfDecided(ctx);
}
