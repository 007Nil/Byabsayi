import type { GameState, Player } from '@byabsayi/shared';
import { MessageCircle, ScrollText, Wallet, X, type LucideIcon, Landmark } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { unsoldCount } from '../../game/unsold';
import { openPanel, useStore, viewDeeds, type Panel } from '../../store';
import { OfferTray } from '../trade/OfferTray';
import { useMediaQuery } from '../ui/hooks';
import { AvailableDeeds } from './AvailableDeeds';
import { Chat } from './Chat';
import { DeedList } from './DeedList';
import { EndVoteTray } from './EndVoteTray';
import { LogList } from './LogList';
import { PlayerList } from './PlayerList';

const TABS: Record<Panel, { label: string; icon: LucideIcon }> = {
  players: { label: 'Wallets', icon: Wallet },
  deeds: { label: 'Deeds', icon: Landmark },
  chat: { label: 'Chat', icon: MessageCircle },
  log: { label: 'Log', icon: ScrollText },
};

interface Props {
  game: GameState;
  me: Player;
  onSelectPlayer: (playerId: string) => void;
}

function PanelBody({ panel, game, me, onSelectPlayer }: Props & { panel: Panel }) {
  switch (panel) {
    case 'players':
      return <PlayerList game={game} me={me} onSelect={onSelectPlayer} />;
    case 'deeds':
      return <DeedsPanel game={game} me={me} />;
    case 'chat':
      return <Chat players={game.players} />;
    case 'log':
      return <LogList log={game.log} />;
  }
}

const VIEW_BUTTON =
  'tabular min-h-11 rounded-lg border-2 border-line px-2 leading-tight font-bold text-soft hover:text-paper aria-pressed:border-marigold aria-pressed:bg-raised aria-pressed:text-paper';

function DeedsPanel({ game, me }: { game: GameState; me: Player }) {
  const view = useStore((s) => s.deedsView);
  const unsold = unsoldCount(game);
  return (
    <>
      <div role="group" aria-label="Which deeds" className="grid grid-cols-2 gap-2 px-3 pt-3">
        <button type="button" aria-pressed={view === 'mine'} onClick={() => viewDeeds('mine')} className={VIEW_BUTTON}>
          My deeds
        </button>
        <button
          type="button"
          aria-pressed={view === 'available'}
          aria-label={`Available ${unsold} ${unsold === 1 ? 'deed' : 'deeds'}`}
          onClick={() => viewDeeds('available')}
          className={VIEW_BUTTON}
        >
          Available {unsold}
        </button>
      </div>
      {view === 'mine' ? <DeedList game={game} player={me} isMe /> : <AvailableDeeds game={game} me={me} />}
    </>
  );
}

function TabContent({ panel }: { panel: Panel }) {
  const unread = useStore((s) => s.unread);
  const { label, icon: Icon } = TABS[panel];
  return (
    <>
      <Icon size={19} aria-hidden />
      {label}
      {panel === 'chat' && unread > 0 && (
        <span className="min-w-5 rounded-full bg-chilli px-1.5 text-xs leading-5 font-bold text-white" aria-label={`${unread} unread`}>
          {unread}
        </span>
      )}
    </>
  );
}

/** Desktop: everything beside the board. */
export function SidePanel(props: Props) {
  const panel = useStore((s) => s.panel);
  // Phones have a tab for wallets; here they are always in view above the tabs.
  const active = panel === null || panel === 'players' ? 'deeds' : panel;
  return (
    <aside className="flex min-h-0 flex-col overflow-hidden rounded-xl bg-panel" aria-label="Players and deeds">
      <div className="min-h-0 overflow-y-auto">
        <PlayerList game={props.game} me={props.me} onSelect={props.onSelectPlayer} />
      </div>
      <EndVoteTray game={props.game} me={props.me} />
      <OfferTray game={props.game} me={props.me} />
      <div className="flex flex-none border-y border-line">
        {(['deeds', 'chat', 'log'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={active === tab}
            onClick={() => openPanel(tab)}
            className="flex min-h-11 flex-1 items-center justify-center gap-1.5 border-b-3 border-transparent font-bold text-soft hover:text-paper aria-pressed:border-marigold aria-pressed:text-paper"
          >
            <TabContent panel={tab} />
          </button>
        ))}
      </div>
      <div className="min-h-24 flex-1 overflow-y-auto">
        <PanelBody {...props} panel={active} />
      </div>
    </aside>
  );
}

/** Phones: a bar at the bottom whose tabs raise a drawer over the lower half of the screen, or beside the board on a phone's side. */
export function Drawer(props: Props) {
  const panel = useStore((s) => s.panel);
  const bar = useRef<HTMLDivElement>(null);
  // The board is square, so how much is left below it depends on the shape of the screen.
  const isCramped = useMediaQuery('(orientation: portrait) and ((height < 40rem) or (aspect-ratio > 58/100))');
  // A vote and an offer together would reach over the board, so the offer waits in one line until it is asked for.
  const hasVote = props.game.endVote !== null && props.game.phase !== 'GAME_OVER';
  const offers = props.game.trades.filter((trade) => trade.toId === props.me.id || trade.fromId === props.me.id).map((trade) => trade.id).join();
  const [seenOffers, setSeenOffers] = useState('');

  useEffect(() => {
    if (panel === null) return;
    const onKey = (event: KeyboardEvent): void => {
      // An open dialog has first claim on Escape.
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      openPanel(null);
      bar.current?.querySelector<HTMLElement>(`[data-tab="${panel}"]`)?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  return (
    <div className="fixed inset-x-0 bottom-0 z-20 bg-panel pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgb(0_0_0/0.35)] short:static short:flex-none short:shadow-none">
      <EndVoteTray game={props.game} me={props.me} compact={panel !== null || offers !== '' || isCramped} />
      <OfferTray
        game={props.game}
        me={props.me}
        compact={panel !== null || (hasVote && seenOffers !== offers)}
        isCrowded={hasVote}
        onSee={() => {
          openPanel(null);
          setSeenOffers(offers);
        }}
      />
      {panel && (
        <section id="drawer" aria-label={TABS[panel].label} className="flex h-[52dvh] flex-col rounded-t-2xl short:h-[calc(100dvh-14rem)]">
          <header className="flex flex-none items-center justify-between border-b border-line py-1 pr-1 pl-4">
            <h2 className="font-display text-lg font-bold">{TABS[panel].label}</h2>
            <button type="button" aria-label="Close drawer" onClick={() => openPanel(null)} className="grid size-10 place-items-center text-soft">
              <X size={20} aria-hidden />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <PanelBody {...props} panel={panel} />
          </div>
        </section>
      )}
      <div ref={bar} className="grid grid-cols-4 border-t border-line">
        {(Object.keys(TABS) as Panel[]).map((tab) => (
          <button
            key={tab}
            type="button"
            data-tab={tab}
            aria-expanded={panel === tab}
            aria-controls="drawer"
            onClick={() => openPanel(panel === tab ? null : tab)}
            className="flex min-h-12 items-center justify-center gap-1.5 whitespace-nowrap border-t-3 border-transparent text-sm font-bold text-soft aria-expanded:border-marigold aria-expanded:text-paper"
          >
            <TabContent panel={tab} />
          </button>
        ))}
      </div>
    </div>
  );
}
