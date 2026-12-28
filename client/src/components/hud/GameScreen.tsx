import { getTile, type GameState, type Player } from '@byabsayi/shared';
import { useEffect, useState } from 'react';
import { tradePartners } from '../../game/trade';
import { draftTrade, openTile, setSpotlight, showOnBoard, useStore } from '../../store';
import { Board } from '../board/Board';
import { DeedDialog } from '../board/DeedDialog';
import { TradeBuilder } from '../trade/TradeBuilder';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { PlayerToken } from '../ui/PlayerToken';
import { useMediaQuery } from '../ui/hooks';
import { DeedList } from './DeedList';
import { Feed } from './Feed';
import { Drawer, SidePanel } from './Panels';
import { PlayerStrip } from './PlayerList';
import { TopBar } from './TopBar';

/** The next press anywhere, or Escape, ends the spotlight. The press still does whatever it was meant to. */
function useSpotlightEnd(): void {
  const isLit = useStore((s) => s.spotlight !== null);
  useEffect(() => {
    if (!isLit) return;
    const end = (): void => setSpotlight(null);
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') end();
    };
    window.addEventListener('pointerdown', end, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', end, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [isLit]);
}

export function GameScreen({ game, me }: { game: GameState; me: Player }) {
  const wide = useMediaQuery('(min-width: 64rem)');
  const onItsSide = useMediaQuery('(orientation: landscape) and (height < 32rem)');
  const tileId = useStore((s) => s.openTile);
  const tradeDraft = useStore((s) => s.tradeDraft);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = game.players.find((p) => p.id === selectedId);
  useSpotlightEnd();

  return (
    <>
      {onItsSide ? (
        // The board takes the full height, so the actions in its middle are always on screen.
        <main className="flex h-dvh gap-2 overflow-hidden">
          <div className="w-[min(100dvh,60vw)] flex-none">
            <Board game={game} me={me} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar game={game} me={me} />
            <PlayerStrip game={game} me={me} onSelect={setSelectedId} />
            <div className="min-h-0 flex-1 px-3 pt-1">
              <Feed log={game.log} />
            </div>
            <Drawer game={game} me={me} onSelectPlayer={setSelectedId} />
          </div>
        </main>
      ) : wide ? (
        <div className="flex h-dvh min-h-150 flex-col px-3 pb-3">
          <TopBar game={game} me={me} />
          <main className="grid min-h-0 flex-1 grid-cols-[min(100dvh-3.5rem,100vw-22rem)_minmax(20rem,28rem)] justify-center gap-4">
            <div>
              <Board game={game} me={me} />
            </div>
            <SidePanel game={game} me={me} onSelectPlayer={setSelectedId} />
          </main>
        </div>
      ) : (
        <main className="flex min-h-dvh flex-col gap-1 pb-[calc(3.25rem+env(safe-area-inset-bottom))]">
          <TopBar game={game} me={me} />
          <PlayerStrip game={game} me={me} onSelect={setSelectedId} />
          {/* Square, as wide as the screen allows without pushing its lower edge under the tabs. */}
          <div className="mx-auto w-[max(min(100%,22rem),min(100%,100dvh-13rem))] px-0.5">
            <Board game={game} me={me} />
          </div>
          {/* Takes the height left over without ever adding to it. */}
          <div className="relative min-h-6 flex-1 md:hidden">
            <div className="absolute inset-0 px-3 pt-1">
              <Feed log={game.log} />
            </div>
          </div>
          <Drawer game={game} me={me} onSelectPlayer={setSelectedId} />
        </main>
      )}

      {selected && (
        <Dialog label={`${selected.name}’s deeds`} onClose={() => setSelectedId(null)}>
          <h2 className="flex min-h-14 items-center gap-3 px-4 pt-2 pr-14 font-display text-xl font-bold">
            <PlayerToken player={selected} className="size-8 text-lg" />
            <span className="truncate">{selected.id === me.id ? 'My deeds' : selected.name}</span>
          </h2>
          <DeedList game={game} player={selected} isMe={selected.id === me.id} />
          {Object.values(game.properties).some((p) => p.ownerId === selected.id) && (
            <div className="px-3 pb-3">
              <Button
                className="w-full"
                onClick={() => {
                  setSelectedId(null);
                  showOnBoard(selected.id);
                }}
              >
                Show on board
              </Button>
            </div>
          )}
          {selected.connected && tradePartners(game, me).includes(selected) && (
            <div className="px-3 pb-3">
              <Button
                className="w-full"
                onClick={() => {
                  setSelectedId(null);
                  draftTrade({ toId: selected.id, counterTo: null });
                }}
              >
                Offer {selected.name} a trade
              </Button>
            </div>
          )}
        </Dialog>
      )}
      {tradeDraft && <TradeBuilder key={tradeDraft.counterTo?.id ?? 'new'} game={game} me={me} draft={tradeDraft} />}
      {tileId !== null && <DeedDialog key={tileId} tile={getTile(tileId)} game={game} me={me} onClose={() => openTile(null)} />}
    </>
  );
}
