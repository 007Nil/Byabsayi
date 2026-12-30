import { getTile, type GameEvent, type GameState, type TradeEndReason } from '@byabsayi/shared';
import { rupees } from './theme';

const LAPSED: Partial<Record<TradeEndReason, string>> = {
  TURN_ENDED: 'the turn ended',
  PLAYER_LEFT: 'a player left',
  CHANGED: 'something in it changed',
};

/** One line about the most recent event that deserves a message on this player's screen, or null. */
export function noticeFor(events: readonly GameEvent[], state: GameState, myId: string | null): string | null {
  const name = (id: string): string => state.players.find((p) => p.id === id)?.name ?? 'A player';
  const describe = (event: GameEvent): string | null => {
    switch (event.type) {
      case 'AUCTION_ENDED': {
        const city = getTile(event.tileId).name;
        if (event.winnerId === null) return `Nobody bid for ${city}`;
        return `${event.winnerId === myId ? 'You' : name(event.winnerId)} won ${city} for ${rupees(event.amount)}`;
      }
      case 'PLAYER_REMOVED':
        return event.takenOver ? `${name(event.playerId)} was removed by the host. A bot plays on.` : null;
      case 'ROUND_STARTED':
        return event.round === state.settings.roundLimit ? 'Last round! The richest player at its end wins.' : null;
      case 'TRADE_PROPOSED':
        if (event.trade.toId !== myId) return null;
        return `${name(event.trade.fromId)} ${event.isCounter ? 'made a counter-offer' : 'offers you a trade'}`;
      case 'TRADE_ACCEPTED': {
        const { fromId, toId } = event.trade;
        if (fromId === myId) return `${name(toId)} accepted your trade`;
        return toId === myId ? `Trade with ${name(fromId)} done` : `${name(fromId)} and ${name(toId)} made a trade`;
      }
      case 'TRADE_DECLINED':
        return event.trade.fromId === myId ? `${name(event.trade.toId)} declined your offer` : null;
      case 'TRADE_CANCELLED': {
        const { fromId, toId } = event.trade;
        if (event.reason === 'WITHDRAWN') return toId === myId ? `${name(fromId)} withdrew the offer` : null;
        const why = LAPSED[event.reason];
        // A replaced or countered offer is followed by the new one, which has its own message.
        if (!why || (fromId !== myId && toId !== myId)) return null;
        return `${fromId === myId ? `Your offer to ${name(toId)}` : `${name(fromId)}’s offer`} lapsed: ${why}`;
      }
      case 'END_PROPOSED':
        // Somebody with nobody to ask ends the game at once.
        return event.playerId === myId || state.phase === 'GAME_OVER' ? null : `${name(event.playerId)} asks to end the game`;
      case 'END_ANSWERED':
        return event.agree || event.playerId === myId ? null : `${name(event.playerId)} wants to keep playing`;
      case 'END_LAPSED':
        return 'Not everyone agreed to end the game, so it goes on';
      default:
        return null;
    }
  };
  return events.reduce<string | null>((latest, event) => describe(event) ?? latest, null);
}
