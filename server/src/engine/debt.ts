import type { Debt, DebtResume, PendingAction, Player } from '@byabsayi/shared';
import { eliminatePlayer } from './bankruptcy.js';
import { autoLiquidate } from './building.js';
import { beginStep, currentPlayer, emit, getPlayer, log, rupees, transfer, type Ctx } from './context.js';
import { startMove } from './movement.js';
import { finishTileAction } from './turn.js';
import { RuleError, type EngineState } from './types.js';

type DebtResolution = Extract<PendingAction, { type: 'DEBT_RESOLUTION' }>;

const REASON_TEXT: Record<Debt['reason'], string> = {
  RENT: 'rent',
  TAX: 'tax',
  CARD: 'a card',
  JAIL_FINE: 'the jail fine',
};

const creditorName = (state: EngineState, debt: Debt): string =>
  debt.creditorId === 'BANK' ? 'the bank' : getPlayer(state, debt.creditorId).name;

/** Takes the money for one debt and logs it. Throws if the debtor cannot afford it. */
export function pay(ctx: Ctx, debt: Debt): void {
  transfer(ctx, debt.debtorId, debt.creditorId, debt.amount, debt.reason);
  const debtor = getPlayer(ctx.state, debt.debtorId);
  log(ctx, `${debtor.name} paid ${creditorName(ctx.state, debt)} ${rupees(debt.amount)} for ${REASON_TEXT[debt.reason]}.`);
}

/** Pays every affordable debt in order, queues the rest, and resumes play once nothing is owed. */
export function charge(ctx: Ctx, debts: Debt[], resume: DebtResume): void {
  const unpaid: Debt[] = [];
  for (const debt of debts) {
    if (getPlayer(ctx.state, debt.debtorId).cash >= debt.amount) pay(ctx, debt);
    else unpaid.push(debt);
  }
  const [active] = unpaid;
  if (active) {
    beginStep(ctx, 'ACTION_REQUIRED', { type: 'DEBT_RESOLUTION', debts: unpaid, resume }, ctx.durations.decisionMs);
    emit(ctx, { type: 'DEBT_OWED', debtorId: active.debtorId, creditorId: active.creditorId, amount: active.amount });
    log(
      ctx,
      `${getPlayer(ctx.state, active.debtorId).name} must raise ${rupees(active.amount)} for ${creditorName(ctx.state, active)}.`,
    );
    return;
  }
  const player = currentPlayer(ctx.state);
  if (resume.kind === 'MOVE' && !player.bankrupt) {
    leaveJail(ctx, player, 'PAID');
    startMove(ctx, player, resume.steps);
  } else {
    finishTileAction(ctx);
  }
}

const LEFT_JAIL_TEXT = {
  PAID: 'left jail',
  CARD: 'left jail with a jail-free card',
  DOUBLES: 'left jail by rolling doubles',
};

export function leaveJail(ctx: Ctx, player: Player, how: 'PAID' | 'CARD' | 'DOUBLES'): void {
  player.jail = { inJail: false, attempts: 0 };
  emit(ctx, { type: 'LEFT_JAIL', playerId: player.id, how });
  log(ctx, `${player.name} ${LEFT_JAIL_TEXT[how]}.`);
}

export function activeDebt(state: EngineState): Debt | null {
  return state.pending?.type === 'DEBT_RESOLUTION' ? (state.pending.debts[0] ?? null) : null;
}

function requireActiveDebt(ctx: Ctx, player: Player): { pending: DebtResolution; debt: Debt } {
  const { pending } = ctx.state;
  const debt = activeDebt(ctx.state);
  if (pending?.type !== 'DEBT_RESOLUTION' || !debt) throw new RuleError('WRONG_PHASE', 'There is no debt to resolve.');
  if (debt.debtorId !== player.id) throw new RuleError('NOT_YOUR_TURN', 'This is not your debt to resolve.');
  return { pending, debt };
}

export function settleDebt(ctx: Ctx, player: Player): void {
  const { pending, debt } = requireActiveDebt(ctx, player);
  if (player.cash < debt.amount) {
    throw new RuleError('INSUFFICIENT_FUNDS', `You need ${rupees(debt.amount)} to settle this debt.`);
  }
  charge(ctx, pending.debts, pending.resume);
}

export function declareBankruptcy(ctx: Ctx, player: Player): void {
  const { debt } = requireActiveDebt(ctx, player);
  if (!eliminatePlayer(ctx, player, debt.creditorId)) removeFromDebts(ctx, player.id);
}

/** Repairs the queue after a player leaves: their debts are cancelled and debts to them go to the bank. */
export function removeFromDebts(ctx: Ctx, playerId: string): void {
  const { pending } = ctx.state;
  if (pending?.type !== 'DEBT_RESOLUTION') return;
  const wasActive = pending.debts[0]?.debtorId === playerId;
  pending.debts = pending.debts
    .filter((debt) => debt.debtorId !== playerId)
    .map((debt) => (debt.creditorId === playerId ? { ...debt, creditorId: 'BANK' } : debt));
  // If someone else is mid-resolution, leave them and their clock alone.
  if (wasActive) charge(ctx, pending.debts, pending.resume);
}

/** The active debtor ran out of time: sell what is needed and pay, or go bankrupt. */
export function autoResolveDebt(ctx: Ctx): void {
  const debt = activeDebt(ctx.state);
  if (!debt) return;
  const debtor = getPlayer(ctx.state, debt.debtorId);
  autoLiquidate(ctx, debtor, debt.amount);
  if (debtor.cash >= debt.amount) settleDebt(ctx, debtor);
  else declareBankruptcy(ctx, debtor);
}
