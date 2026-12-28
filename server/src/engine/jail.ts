import { JAIL_FINE, JAIL_TILE_ID, MAX_JAIL_ATTEMPTS, type Player } from '@byabsayi/shared';
import { beginStep, emit, log, returnJailCard, type Ctx } from './context.js';
import { charge, leaveJail, pay } from './debt.js';
import { startMove } from './movement.js';
import { RuleError } from './types.js';

/** Puts a player in jail. The caller decides what happens to the turn. */
export function sendToJail(ctx: Ctx, player: Player): void {
  player.position = JAIL_TILE_ID;
  player.jail = { inJail: true, attempts: 0 };
  ctx.state.doublesCount = 0;
  emit(ctx, { type: 'JAILED', playerId: player.id });
  log(ctx, `${player.name} was sent to jail.`);
}

function requireInJail(player: Player): void {
  if (!player.jail.inJail) throw new RuleError('NOT_ALLOWED', 'You are not in jail.');
}

export function payJailFine(ctx: Ctx, player: Player): void {
  requireInJail(player);
  pay(ctx, { debtorId: player.id, creditorId: 'BANK', amount: JAIL_FINE, reason: 'JAIL_FINE' });
  leaveJail(ctx, player, 'PAID');
}

export function useJailCard(ctx: Ctx, player: Player): void {
  requireInJail(player);
  returnJailCard(ctx, player);
  leaveJail(ctx, player, 'CARD');
}

/** A jailed player's roll. Doubles free them but never grant another roll. */
export function rollInJail(ctx: Ctx, player: Player, [a, b]: [number, number]): void {
  if (a === b) {
    leaveJail(ctx, player, 'DOUBLES');
    startMove(ctx, player, a + b);
    return;
  }
  player.jail.attempts += 1;
  if (player.jail.attempts < MAX_JAIL_ATTEMPTS) {
    beginStep(ctx, 'MANAGE_PROPERTIES', null, ctx.durations.decisionMs);
    return;
  }
  charge(ctx, [{ debtorId: player.id, creditorId: 'BANK', amount: JAIL_FINE, reason: 'JAIL_FINE' }], {
    kind: 'MOVE',
    steps: a + b,
  });
}
