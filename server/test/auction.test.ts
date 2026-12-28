import { describe, expect, it } from 'vitest';
import { durations, Game } from './helpers.js';

const TILE = 7;
const bid = (playerId: string, amount: number, tileId = TILE) => ({ type: 'BID', playerId, tileId, amount }) as const;
const pass = (playerId: string, tileId = TILE) => ({ type: 'PASS', playerId, tileId }) as const;
const forfeit = (playerId: string) => ({ type: 'FORFEIT', playerId }) as const;

function auctionGame(players = 3, prepare: (game: Game) => void = () => {}): Game {
  const game = new Game(players);
  prepare(game);
  return game.roll(3, 4).do({ type: 'DECLINE', playerId: 'p0' });
}

describe('auctions', () => {
  it('open to every active player, including the decliner, the jailed and the disconnected', () => {
    const game = auctionGame(4, (g) => {
      g.jail('p1').do({ type: 'SET_CONNECTED', playerId: 'p2', connected: false });
      g.arrange((s) => void (s.players[3]!.bankrupt = true));
    });
    expect(game.auction).toMatchObject({ bidderIds: ['p0', 'p1', 'p2'], endsAt: game.now + durations.auctionMs });
  });

  it('sell to the high bidder when time runs out', () => {
    const game = auctionGame().do(bid('p1', 100)).do(bid('p0', 700)).expire();
    expect(game.state.properties[TILE]?.ownerId).toBe('p0');
    expect(game.player('p0').cash).toBe(14300);
    expect(game.player('p1').cash).toBe(15000);
    expect(game.state).toMatchObject({ phase: 'MANAGE_PROPERTIES', currentPlayerId: 'p0' });
  });

  it('leave the tile unowned without bids', () => {
    const game = auctionGame().expire();
    expect(game.state.properties[TILE]?.ownerId).toBeNull();
    expect(game.state.phase).toBe('MANAGE_PROPERTIES');
  });

  it('enforce the minimum bid, the increment and the cash cap', () => {
    const game = auctionGame(3, (g) => g.cash('p2', 1000));
    expect(game.rejects(bid('p1', 99))).toBe('BID_TOO_LOW');
    game.do(bid('p1', 500));
    expect(game.rejects(bid('p2', 599))).toBe('BID_TOO_LOW');
    expect(game.rejects(bid('p2', 1001))).toBe('INSUFFICIENT_FUNDS');
    expect(game.rejects(bid('p1', 900))).toBe('NOT_ALLOWED');
    expect(game.rejects(pass('p1'))).toBe('NOT_ALLOWED');
  });

  it('reject bids for another tile, after passing, and at or after the end', () => {
    const game = auctionGame();
    expect(game.rejects(bid('p1', 100, 8))).toBe('AUCTION_CLOSED');
    expect(game.rejects(pass('p1', 8))).toBe('AUCTION_CLOSED');
    game.do(pass('p1'));
    expect(game.rejects(bid('p1', 100))).toBe('NOT_ALLOWED');
    game.now = game.auction.endsAt;
    expect(game.rejects(bid('p2', 100))).toBe('AUCTION_CLOSED');
  });

  it('extend to five seconds only for late bids', () => {
    const game = auctionGame();
    const { endsAt } = game.auction;
    game.now = endsAt - 5_000;
    expect(game.do(bid('p1', 100)).auction.endsAt).toBe(endsAt);
    game.now = endsAt - 1_000;
    const stale = game.state.deadline!.id;
    game.do(bid('p2', 200));
    expect(game.auction.endsAt).toBe(game.now + 5_000);
    game.now = endsAt;
    game.do({ type: 'TIMEOUT', deadlineId: stale });
    expect(game.state.pending?.type).toBe('AUCTION');
  });

  it('end early once everyone else has passed or cannot afford the next bid', () => {
    const game = auctionGame(3, (g) => g.cash('p2', 550)).do(bid('p1', 500));
    expect(game.state.pending?.type).toBe('AUCTION');
    game.do(pass('p0'));
    expect(game.state.properties[TILE]?.ownerId).toBe('p1');
  });

  it('end early when everyone passes, and at once when nobody can bid', () => {
    const passed = auctionGame().do(pass('p0')).do(pass('p1'));
    expect(passed.state.pending?.type).toBe('AUCTION');
    expect(passed.do(pass('p2')).state.phase).toBe('MANAGE_PROPERTIES');
    const broke = auctionGame(3, (g) => g.cash('p0', 99).cash('p1', 0).cash('p2', 50));
    expect(broke.state.phase).toBe('MANAGE_PROPERTIES');
    expect(broke.state.properties[TILE]?.ownerId).toBeNull();
  });

  it('freeze building and mortgages', () => {
    const game = auctionGame(3, (g) => g.give('p0', [1, 3, 4]));
    expect(game.rejects({ type: 'BUILD', playerId: 'p0', tileId: 1 })).toBe('WRONG_PHASE');
    expect(game.rejects({ type: 'MORTGAGE', playerId: 'p0', tileId: 1 })).toBe('WRONG_PHASE');
  });

  it('void the bid, clear passes and restart when the high bidder leaves', () => {
    const game = auctionGame(4).do(pass('p2')).do(bid('p1', 900));
    game.now += 9_000;
    game.do(forfeit('p1'));
    expect(game.auction).toEqual({
      tileId: TILE,
      highBid: 0,
      highBidderId: null,
      bidderIds: ['p0', 'p2', 'p3'],
      passedIds: [],
      bids: {},
      endsAt: game.now + durations.auctionMs,
    });
    expect(game.do(bid('p2', 100)).auction.highBidderId).toBe('p2');
  });

  it('close if the last undecided bidder leaves', () => {
    const game = auctionGame(3).do(bid('p1', 300)).do(pass('p0')).do(forfeit('p2'));
    expect(game.state.properties[TILE]?.ownerId).toBe('p1');
  });

  it('finish before the turn advances when the current player leaves', () => {
    const game = auctionGame(3).do(bid('p1', 300)).do(forfeit('p0'));
    expect(game.auction.highBidderId).toBe('p1');
    expect(game.state.currentPlayerId).toBe('p0');
    game.expire();
    expect(game.state.properties[TILE]?.ownerId).toBe('p1');
    expect(game.state).toMatchObject({ phase: 'ROLL_DICE', currentPlayerId: 'p1' });
  });

  it('are abandoned when only one player remains', () => {
    const game = auctionGame(2).do(forfeit('p1'));
    expect(game.state).toMatchObject({ phase: 'GAME_OVER', pending: null, deadline: null, winnerId: 'p0' });
  });
});
