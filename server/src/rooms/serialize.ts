import type { GameState, PendingAction, Player, TradeSide } from '@byabsayi/shared';
import type { EngineState } from '../engine/types.js';

/*
 * Every field is named explicitly. Anything new on the server state stays private until someone
 * deliberately adds it here.
 */

function publicPlayer(p: Player): Player {
  return {
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    color: p.color,
    isBot: p.isBot,
    isHost: p.isHost,
    connected: p.connected,
    graceEndsAt: p.graceEndsAt,
    cash: p.cash,
    position: p.position,
    jail: { inJail: p.jail.inJail, attempts: p.jail.attempts },
    jailFreeCards: p.jailFreeCards,
    bankrupt: p.bankrupt,
    place: p.place,
    skippedTurns: p.skippedTurns,
  };
}

function publicPending(pending: PendingAction | null): PendingAction | null {
  switch (pending?.type) {
    case undefined:
      return null;
    case 'BUY_OR_AUCTION':
      return { type: pending.type, tileId: pending.tileId };
    case 'AUCTION': {
      const { tileId, highBid, highBidderId, bidderIds, passedIds, bids, endsAt } = pending.auction;
      return { type: pending.type, auction: { tileId, highBid, highBidderId, bidderIds, passedIds, bids, endsAt } };
    }
    case 'CARD': {
      const { id, deck, text, effect } = pending.card;
      return { type: pending.type, card: { id, deck, text, effect } };
    }
    case 'DEBT_RESOLUTION':
      return {
        type: pending.type,
        debts: pending.debts.map(({ debtorId, creditorId, amount, reason }) => ({
          debtorId,
          creditorId,
          amount,
          reason,
        })),
        resume: pending.resume,
      };
  }
}

const publicSide = ({ cash, tileIds, jailFreeCards }: TradeSide): TradeSide => ({ cash, tileIds, jailFreeCards });

export function toPublicState(s: EngineState): GameState {
  return {
    roomCode: s.roomCode,
    version: s.version,
    settings: { startingCash: s.settings.startingCash, maxPlayers: s.settings.maxPlayers, roundLimit: s.settings.roundLimit },
    phase: s.phase,
    pending: publicPending(s.pending),
    players: s.players.map(publicPlayer),
    currentPlayerId: s.currentPlayerId,
    dice: s.dice,
    doublesCount: s.doublesCount,
    turn: s.turn,
    round: s.round,
    properties: Object.fromEntries(
      Object.entries(s.properties).map(([id, { ownerId, buildingLevel, mortgaged }]) => [id, { ownerId, buildingLevel, mortgaged }]),
    ),
    trades: s.trades.map(({ id, fromId, toId, give, receive }) => ({
      id, fromId, toId, give: publicSide(give), receive: publicSide(receive),
    })),
    pastTrades: s.pastTrades.map(({ turn, fromId, toId, tileIds, accepted }) => ({ turn, fromId, toId, tileIds, accepted })),
    endVote: s.endVote && { byId: s.endVote.byId, turn: s.endVote.turn, agreedIds: s.endVote.agreedIds, isAgreed: s.endVote.isAgreed },
    log: s.log,
    deadline: s.deadline && { id: s.deadline.id, kind: s.deadline.kind, at: s.deadline.at },
    winnerId: s.winnerId,
  };
}
