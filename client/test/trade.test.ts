import type { AuctionState, GameEvent, TradeOffer, TradeSide } from '@byabsayi/shared';
import { describe, expect, it } from 'vitest';
import { Game } from '../../server/test/helpers.js';
import { bidBlocker, bidderStatus } from '../src/game/auction';
import { noticeFor } from '../src/game/notices';
import { setChanges, tradePartners } from '../src/game/trade';

const side = (partial: Partial<TradeSide> = {}): TradeSide => ({ cash: 0, tileIds: [], jailFreeCards: 0, ...partial });
const managing = () => new Game(3).arrange((s) => void (s.phase = 'MANAGE_PROPERTIES'));

describe('trade partners', () => {
  it('are everyone on your own turn, and otherwise only the player whose turn it is', () => {
    const { state } = managing();
    const names = (id: string) => tradePartners(state, state.players.find((p) => p.id === id)!).map((p) => p.id);
    expect(names('p0')).toEqual(['p1', 'p2']);
    expect(names('p1')).toEqual(['p0']);
    const rolling = new Game(3).state;
    expect(tradePartners(rolling, rolling.players[0]!)).toEqual([]);
  });
});

describe('colour sets in a deal', () => {
  it('are reported for whichever side they are completed or broken', () => {
    const game = managing().give('p0', [1, 3, 7, 8, 10]).give('p1', [4]);
    expect(setChanges(game.state, 'p0', 'p1', side({ tileIds: [7] }), side({ tileIds: [4] }))).toEqual([
      { playerId: 'p0', group: 'sky', kind: 'breaks' },
      { playerId: 'p0', group: 'brown', kind: 'completes' },
    ]);
    expect(setChanges(game.state, 'p0', 'p1', side({ tileIds: [1, 3] }), side({ cash: 50 }))).toEqual([
      { playerId: 'p1', group: 'brown', kind: 'completes' },
    ]);
    expect(setChanges(game.state, 'p0', 'p1', side({ cash: 5 }), side())).toEqual([]);
  });
});

describe('notices', () => {
  const { state } = managing();
  const trade: TradeOffer = { id: 't', fromId: 'p0', toId: 'p1', give: side({ cash: 1 }), receive: side({ cash: 2 }) };
  const said = (event: GameEvent, id: string) => noticeFor([event], state, id);

  it('announce auction results to everyone', () => {
    const won: GameEvent = { type: 'AUCTION_ENDED', tileId: 16, winnerId: 'p1', amount: 900 };
    expect(said(won, 'p0')).toBe('p1 won Surat for ₹900');
    expect(said(won, 'p1')).toBe('You won Surat for ₹900');
    expect(said({ ...won, winnerId: null, amount: 0 }, 'p0')).toBe('Nobody bid for Surat');
  });

  it('tell each side of a trade what concerns them, and nobody else about offers', () => {
    expect(said({ type: 'TRADE_PROPOSED', trade, isCounter: false }, 'p1')).toBe('p0 offers you a trade');
    expect(said({ type: 'TRADE_PROPOSED', trade, isCounter: false }, 'p0')).toBeNull();
    expect(said({ type: 'TRADE_DECLINED', trade }, 'p0')).toBe('p1 declined your offer');
    expect(said({ type: 'TRADE_ACCEPTED', trade }, 'p2')).toBe('p0 and p1 made a trade');
    const lapsed: GameEvent = { type: 'TRADE_CANCELLED', trade, reason: 'TURN_ENDED' };
    expect(said(lapsed, 'p0')).toBe('Your offer to p1 lapsed: the turn ended');
    expect(said(lapsed, 'p1')).toBe('p0’s offer lapsed: the turn ended');
    expect(said(lapsed, 'p2')).toBeNull();
  });

  it('show the new offer, not the end of the old one, when an offer is countered', () => {
    const counter: TradeOffer = { ...trade, id: 'u', fromId: 'p1', toId: 'p0' };
    const events: GameEvent[] = [{ type: 'TRADE_CANCELLED', trade, reason: 'COUNTERED' }, { type: 'TRADE_PROPOSED', trade: counter, isCounter: true }];
    expect(noticeFor(events, state, 'p0')).toBe('p1 made a counter-offer');
  });
});

describe('auction status', () => {
  const auction: AuctionState = {
    tileId: 16, highBid: 900, highBidderId: 'p1', bidderIds: ['p0', 'p1', 'p2'], passedIds: ['p2'], bids: { p0: 700, p1: 900 }, endsAt: 0,
  };
  const player = (id: string, cash = 15_000) => ({ ...managing().player(id), cash });

  it('says who leads, who bid, who passed and who cannot go on', () => {
    expect(bidderStatus(auction, player('p1'))).toEqual({ kind: 'leading', text: '₹900' });
    expect(bidderStatus(auction, player('p0'))).toEqual({ kind: 'bid', text: '₹700' });
    expect(bidderStatus(auction, player('p2')).kind).toBe('passed');
    expect(bidderStatus(auction, player('p0', 999)).kind).toBe('short');
  });

  it('explains why you cannot bid, exactly when the server would refuse the lowest bid', () => {
    const cases = [player('p0'), player('p0', 999), player('p1'), player('p2')];
    for (const me of cases) {
      const game = managing().cash(me.id, me.cash).arrange((s) => {
        s.phase = 'ACTION_REQUIRED';
        s.pending = { type: 'AUCTION', auction: { ...auction, endsAt: 9e12 } };
      });
      const bid = { type: 'BID', playerId: me.id, tileId: 16, amount: 1_000 } as const;
      const blocker = bidBlocker(auction, me);
      if (blocker) expect(() => game.rejects(bid)).not.toThrow();
      else expect(() => game.do(bid)).not.toThrow();
    }
    expect(bidBlocker({ ...auction, bidderIds: ['p1'] }, player('p0'))).toMatchObject({ mayPass: false });
    expect(bidBlocker(auction, player('p0', 999))).toEqual({ text: 'The next bid is ₹1,000 and you have ₹999.', mayPass: true });
  });
});
