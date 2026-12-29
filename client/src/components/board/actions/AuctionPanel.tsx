import { getTile, isOwnable, MIN_BID_INCREMENT, type AuctionState, type GameState, type Player } from '@byabsayi/shared';
import { motion } from 'framer-motion';
import { Gavel } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { bidBlocker, bidderStatus } from '../../../game/auction';
import { GROUP_COLORS, rupees } from '../../../game/theme';
import { send } from '../../../net/client';
import { openTile, showToast } from '../../../store';
import { Button } from '../../ui/Button';
import { PlayerToken } from '../../ui/PlayerToken';
import { useSecondsLeft } from '../../ui/hooks';
import { Detail } from './parts';
import { useAction } from './useAction';

const RAISES = [MIN_BID_INCREMENT, 500, 1000];
const URGENT_SECONDS = 5;
/** Length of the full bar. Longer clocks simply keep it full. */
const FULL_SECONDS = 15;
const RESET_SHOWN_MS = 1_600;

interface Props {
  game: GameState;
  auction: AuctionState;
  me: Player;
}

export function AuctionPanel({ game, auction, me }: Props) {
  const { highBid } = auction;
  const tile = getTile(auction.tileId);
  const leader = game.players.find((p) => p.id === auction.highBidderId);

  return (
    <div className="flex w-full flex-1 flex-col items-center justify-between gap-1.5 @2xl/board:flex-none @2xl/board:gap-4">
      <AuctionClock auction={auction} />
      <div className="tabular text-center text-sm leading-tight text-soft @2xl/board:text-lg" aria-live="polite">
        {leader ? (
          <>
            {/* Keyed by the amount, so each new bid lands visibly. */}
            <motion.strong
              key={highBid}
              initial={{ scale: 1.25 }}
              animate={{ scale: 1 }}
              transition={{ duration: 0.25 }}
              className="block font-display text-2xl leading-none text-paper @2xl/board:text-5xl"
            >
              {rupees(highBid)}
            </motion.strong>
            {leader.id === me.id ? 'You have the high bid' : `${leader.name} has the high bid`}
          </>
        ) : (
          <>
            <strong className="block font-display text-2xl leading-none text-paper @2xl/board:text-5xl">No bids yet</strong>
            {isOwnable(tile) && `Listed at ${rupees(tile.price)}`}
          </>
        )}
      </div>
      <Bidders game={game} auction={auction} me={me} />
      <BidControls auction={auction} me={me} />
    </div>
  );
}

/** What is being sold and how long is left. A late bid gives the clock back some time, which is announced here. */
function AuctionClock({ auction }: { auction: AuctionState }) {
  const tile = getTile(auction.tileId);
  const seconds = useSecondsLeft(auction.endsAt) ?? 0;
  const urgent = seconds <= URGENT_SECONDS;
  const wasReset = useClockReset(auction.endsAt);

  return (
    <div className="w-full flex-none">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => openTile(tile.id)}
          aria-label={`Auction: ${tile.name}. See the deed.`}
        >
          <Gavel className="size-5 flex-none text-marigold @2xl/board:size-8" aria-hidden />
          <span className="min-w-0">
            <span className="hidden text-soft @2xl/board:block">Auction</span>
            <span className="line-clamp-2 font-display leading-[1.1] font-bold text-balance @2xl/board:text-3xl">{tile.name}</span>
          </span>
        </button>
        {wasReset ? (
          <span role="status" className="flex-none text-xs font-bold text-marigold @2xl/board:text-lg">
            <span className="hidden @2xl/board:inline">Late bid: </span>
            +time
          </span>
        ) : (
          urgent && <span className="hidden flex-none font-bold text-[#ffb4a8] @2xl/board:block @2xl/board:text-lg">{seconds > 2 ? 'Going once…' : 'Going twice…'}</span>
        )}
        <span
          role="timer"
          aria-label={`${seconds} seconds left`}
          data-urgent={urgent || undefined}
          className={`tabular min-w-9 flex-none rounded-lg px-2 text-center font-display text-2xl leading-8 font-extrabold @2xl/board:min-w-18 @2xl/board:text-5xl @2xl/board:leading-14 ${
            wasReset ? 'bg-marigold text-ink' : urgent ? 'bg-chilli text-white motion-safe:animate-pulse' : 'bg-ground text-paper'
          }`}
        >
          {seconds}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ground @2xl/board:mt-2 @2xl/board:h-2.5" aria-hidden>
        <div
          className={`h-full origin-left rounded-full motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-linear ${urgent && !wasReset ? 'bg-chilli' : 'bg-marigold'}`}
          style={{ transform: `scaleX(${Math.min(1, seconds / FULL_SECONDS)})`, ...(tile.type === 'CITY' && !urgent && !wasReset && { background: GROUP_COLORS[tile.group] }) }}
        />
      </div>
    </div>
  );
}

/** True for a moment after the end of the auction moves back. */
function useClockReset(endsAt: number): boolean {
  const previous = useRef(endsAt);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const extended = endsAt > previous.current;
    previous.current = endsAt;
    if (!extended) return;
    setShown(true);
    const timer = setTimeout(() => setShown(false), RESET_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [endsAt]);
  return shown;
}

function Bidders({ game, auction, me }: Props) {
  return (
    <ul className="hidden w-full justify-center gap-1 @min-[21.5rem]/board:flex @2xl/board:gap-2" aria-label="Bidders">
      {game.players
        .filter((p) => auction.bidderIds.includes(p.id))
        .map((player) => {
          const { kind, text } = bidderStatus(auction, player);
          const out = kind === 'passed' || kind === 'short';
          const name = player.id === me.id ? 'You' : player.name;
          return (
            <li
              key={player.id}
              aria-label={`${name}: ${kind === 'short' ? 'out, not enough cash' : text}`}
              className={`flex min-w-0 max-w-28 flex-1 flex-col items-center gap-0.5 rounded-md border py-0.5 @2xl/board:py-2 ${kind === 'leading' ? 'border-marigold bg-raised' : 'border-transparent'}`}
            >
              <PlayerToken player={player} className={`size-5 text-xs @2xl/board:size-9 @2xl/board:text-xl ${out ? 'opacity-35 grayscale' : ''}`} />
              <span className="hidden w-full truncate text-center text-sm leading-tight @2xl/board:block">{name}</span>
              <span className={`tabular w-full truncate text-center text-[11px] leading-tight font-bold @2xl/board:text-sm ${kind === 'leading' ? 'text-marigold' : 'text-soft'}`}>
                {text}
              </span>
            </li>
          );
        })}
    </ul>
  );
}

function BidControls({ auction, me }: { auction: AuctionState; me: Player }) {
  const { busy, run } = useAction();
  const [custom, setCustom] = useState('');
  const { tileId, highBid } = auction;
  const minimum = highBid + MIN_BID_INCREMENT;
  const blocker = bidBlocker(auction, me);
  const bid = (amount: number): void => run(async () => (await send('auction:bid', { tileId, amount })) && setCustom(''));

  function submit(event: FormEvent): void {
    event.preventDefault();
    const amount = Number(custom);
    if (amount < minimum) showToast(`The next bid must be at least ${rupees(minimum)}.`);
    else if (amount > me.cash) showToast(`You have only ${rupees(me.cash)}.`);
    else bid(amount);
  }

  const pass = (
    <Button className="flex-1 px-2" disabled={busy} onClick={() => run(() => send('auction:pass', { tileId }))}>
      Pass
    </Button>
  );

  if (blocker) {
    return (
      <div className="flex min-h-24 w-full max-w-md flex-none flex-col items-center justify-center gap-2 text-center" data-testid="cannot-bid">
        <Detail>{blocker.text}</Detail>
        {blocker.mayPass && <div className="flex w-full">{pass}</div>}
      </div>
    );
  }
  return (
    <div className="flex w-full max-w-md flex-none flex-col gap-1.5 @2xl/board:gap-3">
      <div className="flex gap-1.5">
        {RAISES.map((raise, i) => {
          const amount = highBid + raise;
          return (
            <Button
              key={raise}
              variant={i === 0 ? 'primary' : 'secondary'}
              className="tabular min-w-0 flex-1 px-1"
              aria-label={`Bid ${rupees(amount)}`}
              disabled={busy || me.cash < amount}
              onClick={() => bid(amount)}
            >
              {rupees(amount)}
            </Button>
          );
        })}
      </div>
      <form className="flex gap-1.5" onSubmit={submit}>
        <span className="flex min-h-11 min-w-0 flex-[1.4] items-center rounded-lg border border-line bg-ground pl-2 focus-within:outline-3 focus-within:outline-marigold">
          ₹
          <input
            inputMode="numeric"
            autoComplete="off"
            aria-label="Your own amount"
            placeholder={`${minimum}+`}
            value={custom}
            onChange={(event) => setCustom(event.target.value.replace(/\D/g, '').slice(0, 7))}
            className="tabular w-full min-w-0 bg-transparent px-1 font-bold outline-none placeholder:font-normal placeholder:text-soft"
          />
        </span>
        <Button type="submit" className="px-3" disabled={busy || custom === ''} aria-label="Place bid">
          Bid
        </Button>
        {pass}
      </form>
    </div>
  );
}
