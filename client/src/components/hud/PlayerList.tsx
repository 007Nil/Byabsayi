import { wealthOf, type GameState, type Player } from '@byabsayi/shared';
import { Bot } from 'lucide-react';
import { rupees } from '../../game/theme';
import { endSpotlight, setSpotlight } from '../../store';
import { PlayerToken } from '../ui/PlayerToken';
import { useSecondsLeft } from '../ui/hooks';

function deedCount(game: GameState, playerId: string): string {
  const count = Object.values(game.properties).filter((p) => p.ownerId === playerId).length;
  return `${count} ${count === 1 ? 'deed' : 'deeds'}`;
}

/** All that a player is worth once the game is over, as in the results. Null during play and for the bankrupt, whose cash is shown. */
function finalWorth(game: GameState, player: Player): number | null {
  return game.phase === 'GAME_OVER' && !player.bankrupt ? wealthOf(game, player.id).total : null;
}

/** Short status, most important first. */
function useStatus(player: Player): string | null {
  const grace = useSecondsLeft(player.bankrupt ? null : player.graceEndsAt);
  if (player.bankrupt) return 'Bankrupt';
  if (!player.connected) return grace ? `Away ${grace}s` : 'Away';
  if (player.jail.inJail) return 'In jail';
  return null;
}

interface Props {
  game: GameState;
  me: Player;
  onSelect: (playerId: string) => void;
}

export function PlayerList({ game, me, onSelect }: Props) {
  return (
    <ul className="space-y-1.5 p-3" aria-label="Players">
      {game.players.map((player) => (
        <PlayerRow key={player.id} game={game} player={player} isMe={player.id === me.id} onSelect={onSelect} />
      ))}
    </ul>
  );
}

interface EntryProps {
  game: GameState;
  player: Player;
  isMe: boolean;
  onSelect: (playerId: string) => void;
}

function PlayerRow({ game, player, isMe, onSelect }: EntryProps) {
  const status = useStatus(player);
  const worth = finalWorth(game, player);
  const hasTurn = game.currentPlayerId === player.id && game.phase !== 'GAME_OVER';
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(player.id)}
        onPointerEnter={(event) => event.pointerType === 'mouse' && setSpotlight(player.id)}
        onPointerLeave={() => endSpotlight(player.id)}
        onFocus={(event) => event.currentTarget.matches(':focus-visible') && setSpotlight(player.id)}
        onBlur={() => endSpotlight(player.id)}
        aria-current={hasTurn || undefined}
        className={`flex min-h-13 w-full items-center gap-3 rounded-lg border-2 px-2.5 py-1 text-left hover:bg-raised ${hasTurn ? 'border-marigold bg-raised' : 'border-transparent bg-ground/60'} ${player.bankrupt ? 'opacity-55' : ''}`}
      >
        <PlayerToken player={player} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate font-bold">
            {player.name}
            {isMe && <span className="font-normal text-soft"> (you)</span>}
            {player.isBot && <Bot size={16} className="ml-1.5 inline align-[-2px] text-soft" aria-label="Bot" />}
          </span>
          <span className="block truncate text-sm text-soft">
            {status && <strong className="text-marigold">{status}</strong>}
            {status && !player.bankrupt && ', '}
            {!player.bankrupt && deedCount(game, player.id)}
            {player.jailFreeCards > 0 && `, ${player.jailFreeCards} jail-free`}
          </span>
        </span>
        <span className="tabular text-right font-display text-lg font-bold">
          {worth !== null && <span className="block font-sans text-xs leading-none font-normal text-soft">Worth </span>}
          {rupees(worth ?? player.cash)}
        </span>
      </button>
    </li>
  );
}

/** One line of players for phones. */
export function PlayerStrip({ game, me, onSelect }: Props) {
  return (
    <ul className="flex gap-1 px-1" aria-label="Players">
      {game.players.map((player) => (
        <PlayerChip key={player.id} game={game} player={player} isMe={player.id === me.id} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function PlayerChip({ game, player, isMe, onSelect }: EntryProps) {
  const status = useStatus(player);
  const hasTurn = game.currentPlayerId === player.id && game.phase !== 'GAME_OVER';
  const roomy = game.players.length <= 3;
  const worth = finalWorth(game, player);
  const money = worth === null ? rupees(player.cash) : `worth ${rupees(worth)} in all`;
  // Six digits have to fit beside the token of three players, or in a sixth of the screen.
  const isTight = worth !== null && game.players.length >= 3;
  const narrowAmount = !isTight ? '' : roomy ? 'max-[22rem]:text-[10px] short:max-[45rem]:text-[10px]' : 'max-[23rem]:text-[10px]';
  return (
    <li className="min-w-0 flex-1">
      <button
        type="button"
        onClick={() => onSelect(player.id)}
        aria-current={hasTurn || undefined}
        aria-label={`${player.name}${isMe ? ' (you)' : player.isBot ? ' (bot)' : ''}, ${money}${player.bankrupt ? '' : `, ${deedCount(game, player.id)}`}${status ? `, ${status}` : ''}`}
        className={`flex h-15 w-full items-center justify-center rounded-lg border-2 ${roomy ? `gap-2 px-1 ${isTight ? 'short:max-[45rem]:px-0' : ''}` : 'flex-col gap-0.5'} ${hasTurn ? 'border-marigold bg-raised' : 'border-transparent bg-panel'} ${player.bankrupt ? 'opacity-50' : ''}`}
      >
        <span className="relative flex-none">
          <PlayerToken player={player} className={roomy ? 'size-8 text-lg' : 'size-5 text-xs'} />
          {player.isBot && (
            <Bot
              className={`absolute rounded-full bg-ink text-paper ${roomy ? '-right-1.5 -bottom-1 size-4 p-px' : '-right-3 -bottom-0.5 size-3.5 p-px'}`}
              aria-hidden
            />
          )}
        </span>
        <span className={`min-w-0 leading-tight ${roomy ? 'text-left' : 'w-full text-center'}`}>
          {roomy && <span className="block truncate text-sm">{isMe ? 'You' : player.name}</span>}
          {worth !== null && <span className="block truncate text-[11px] leading-none text-soft">Worth</span>}
          {!player.bankrupt && (
            <span className={`tabular block truncate font-bold ${roomy ? 'text-sm' : 'text-xs short:max-[45rem]:text-[10px]'} ${narrowAmount}`}>
              {rupees(worth ?? player.cash)}
            </span>
          )}
          {status && worth === null && <span className="block truncate text-[11px] leading-none font-bold text-marigold">{player.bankrupt ? 'Out' : status}</span>}
        </span>
      </button>
    </li>
  );
}
