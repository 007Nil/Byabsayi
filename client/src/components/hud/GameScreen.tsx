import { getTile, type GameState, type Player } from '@byabsayi/shared';
import { useEffect, useState } from 'react';
import { mayRemove } from '../../game/removal';
import { openTile, setSpotlight, useStore } from '../../store';
import { Board } from '../board/Board';
import { DeedDialog } from '../board/DeedDialog';
import { TradeBuilder } from '../trade/TradeBuilder';
import { useMediaQuery, useWakeLock } from '../ui/hooks';
import { Feed } from './Feed';
import { Drawer, SidePanel } from './Panels';
import { ConfirmRemoval, PlayerDialog } from './PlayerDialog';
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
  const [removingId, setRemovingId] = useState<string | null>(null);
  const removing = game.players.find((p) => p.id === removingId);
  useSpotlightEnd();
  useWakeLock(game.phase !== 'GAME_OVER');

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
        <PlayerDialog
          game={game}
          me={me}
          player={selected}
          onClose={() => setSelectedId(null)}
          onRemove={() => {
            setSelectedId(null);
            setRemovingId(selected.id);
          }}
        />
      )}
      {removing && mayRemove(me, removing) && <ConfirmRemoval game={game} player={removing} onClose={() => setRemovingId(null)} />}
      {tradeDraft && <TradeBuilder key={tradeDraft.counterTo?.id ?? 'new'} game={game} me={me} draft={tradeDraft} />}
      {tileId !== null && <DeedDialog key={tileId} tile={getTile(tileId)} game={game} me={me} onClose={() => openTile(null)} />}
    </>
  );
}
