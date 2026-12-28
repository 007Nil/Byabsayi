import { MIN_BID_INCREMENT, type AuctionState, type Player } from '@byabsayi/shared';
import { rupees } from './theme';

export interface BidderStatus {
  kind: 'leading' | 'passed' | 'short' | 'bid' | 'thinking';
  text: string;
}

/** Where a bidder stands. `short` means they cannot afford the next bid, so they are out as things are. */
export function bidderStatus(auction: AuctionState, player: Player): BidderStatus {
  const last = auction.bids[player.id];
  if (auction.highBidderId === player.id) return { kind: 'leading', text: rupees(auction.highBid) };
  if (auction.passedIds.includes(player.id)) return { kind: 'passed', text: 'Passed' };
  if (player.cash < auction.highBid + MIN_BID_INCREMENT) return { kind: 'short', text: 'Out' };
  return last === undefined ? { kind: 'thinking', text: 'No bid' } : { kind: 'bid', text: rupees(last) };
}

/** Why this player cannot bid right now, or null if they can. */
export function bidBlocker(auction: AuctionState, me: Player): { text: string; mayPass: boolean } | null {
  const minimum = auction.highBid + MIN_BID_INCREMENT;
  if (!auction.bidderIds.includes(me.id)) return { text: 'You are out of the game, so you cannot bid.', mayPass: false };
  if (auction.passedIds.includes(me.id)) return { text: 'You passed, so you cannot bid again. Waiting for the others.', mayPass: false };
  if (auction.highBidderId === me.id) return { text: 'It is yours unless someone bids more.', mayPass: false };
  if (me.cash < minimum) return { text: `The next bid is ${rupees(minimum)} and you have ${rupees(me.cash)}.`, mayPass: true };
  return null;
}
