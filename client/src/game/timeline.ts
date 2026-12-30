import { BOARD_SIZE, JAIL_TILE_ID, type GameEvent } from '@byabsayi/shared';

export type Sound =
  | 'dice' | 'step' | 'cashIn' | 'cashOut' | 'buy' | 'build' | 'card' | 'jail' | 'bid' | 'gavel' | 'turn' | 'bankrupt' | 'win';

export type Cue = { at: number } & (
  | { type: 'ROLL'; playerId: string; dice: [number, number] }
  | { type: 'SETTLE' }
  | { type: 'PLACE'; playerId: string; tileId: number }
  | { type: 'SOUND'; sound: Sound }
);

export const DICE_MS = 850;
/** Slightly quicker than the server's 250ms a step, so tokens land before the next phase begins. */
export const STEP_MS = 210;
const JAIL_PAUSE_MS = 300;

/**
 * Turns one update's events into a schedule: dice first, then the token tile by tile, then the
 * rest. `myId` decides which sounds are worth playing for this player.
 */
export function planCues(events: readonly GameEvent[], myId: string | null): { cues: Cue[]; duration: number } {
  const cues: Cue[] = [];
  let at = 0;
  const sound = (name: Sound): void => {
    if (!cues.some((cue) => cue.type === 'SOUND' && cue.sound === name && cue.at === at)) cues.push({ at, type: 'SOUND', sound: name });
  };

  for (const event of events) {
    switch (event.type) {
      case 'DICE_ROLLED':
        cues.push({ at, type: 'ROLL', playerId: event.playerId, dice: event.dice });
        sound('dice');
        at += DICE_MS;
        cues.push({ at, type: 'SETTLE' });
        break;
      case 'MOVED': {
        const direction = Math.sign(event.steps);
        for (let step = 1; step <= Math.abs(event.steps); step++) {
          at += STEP_MS;
          const tileId = (event.from + direction * step + BOARD_SIZE) % BOARD_SIZE;
          cues.push({ at, type: 'PLACE', playerId: event.playerId, tileId });
          sound('step');
        }
        break;
      }
      case 'JAILED':
        at += JAIL_PAUSE_MS;
        cues.push({ at, type: 'PLACE', playerId: event.playerId, tileId: JAIL_TILE_ID });
        sound('jail');
        break;
      case 'MONEY':
        if (event.to === myId) sound('cashIn');
        else if (event.from === myId && !['PURCHASE', 'AUCTION', 'BUILD'].includes(event.reason)) sound('cashOut');
        break;
      case 'TRADE_PROPOSED':
        if (event.trade.toId === myId) sound('card');
        break;
      case 'END_PROPOSED':
        if (event.playerId !== myId) sound('card');
        break;
      case 'TRADE_ACCEPTED':
      case 'PROPERTY_ACQUIRED':
        sound('buy');
        break;
      case 'BUILDING_CHANGED':
        sound('build');
        break;
      case 'CARD_DRAWN':
        sound('card');
        break;
      case 'AUCTION_STARTED':
      case 'AUCTION_ENDED':
        sound('gavel');
        break;
      case 'AUCTION_BID':
        sound('bid');
        break;
      case 'TURN_STARTED':
      case 'EXTRA_ROLL':
        if (event.playerId === myId) sound('turn');
        break;
      case 'PLAYER_BANKRUPT':
        sound('bankrupt');
        break;
      case 'GAME_OVER':
        sound('win');
        break;
    }
  }
  return { cues, duration: at };
}
