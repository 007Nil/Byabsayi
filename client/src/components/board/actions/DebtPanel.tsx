import { raisableCash, type Debt, type GameState, type Player } from '@byabsayi/shared';
import { useState } from 'react';
import { rupees } from '../../../game/theme';
import { send } from '../../../net/client';
import { showDeeds } from '../../../store';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { Detail, Panel } from './parts';
import { useAction } from './useAction';

const REASONS: Record<Debt['reason'], string> = { RENT: 'rent', TAX: 'tax', CARD: 'a card', JAIL_FINE: 'the jail fine' };

export function DebtPanel({ game, debt, me }: { game: GameState; debt: Debt; me: Player }) {
  const { busy, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const creditor = game.players.find((p) => p.id === debt.creditorId);
  const creditorName = !creditor ? 'the bank' : creditor.id === me.id ? 'you' : creditor.name;

  if (debt.debtorId !== me.id) {
    const debtor = game.players.find((p) => p.id === debt.debtorId);
    return (
      <div className="grid w-full flex-1 place-items-center @2xl/board:flex-none">
        <Detail>
          {debtor?.name} owes {creditorName} {rupees(debt.amount)} for {REASONS[debt.reason]} and is raising the cash.
        </Detail>
      </div>
    );
  }

  const short = debt.amount - me.cash;
  const raisable = raisableCash(game, me.id);
  return (
    <div className="grid w-full flex-1 place-items-center @2xl/board:flex-none">
      <Panel>
        <p className="leading-tight font-bold @2xl/board:text-2xl">
          You owe {creditorName} <span className="tabular whitespace-nowrap text-marigold">{rupees(debt.amount)}</span> for {REASONS[debt.reason]}
        </p>
        <Detail>
          {short <= 0
            ? `You have ${rupees(me.cash)}, enough to pay.`
            : `Short by ${rupees(short)}. ${raisable > 0 ? `Your deeds can raise ${raisable < short ? 'only ' : ''}${rupees(raisable)}.` : 'You have nothing left to sell.'}`}
        </Detail>
        {short <= 0 ? (
          <Button variant="primary" disabled={busy} onClick={() => run(() => send('debt:settle'))}>
            Pay {rupees(debt.amount)}
          </Button>
        ) : (
          <Button variant="primary" disabled={raisable === 0} onClick={showDeeds}>
            Raise cash
          </Button>
        )}
        <Button variant="danger" disabled={busy} onClick={() => setConfirming(true)}>
          Declare bankruptcy
        </Button>
      </Panel>
      {confirming && (
        <ConfirmDialog
          title="Declare bankruptcy?"
          body={`Everything you own goes to ${creditorName} and you are out of the game.`}
          confirm="Go bankrupt"
          onConfirm={() => run(() => send('debt:bankrupt'))}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
