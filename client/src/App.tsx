import { useEffect } from 'react';
import { GameScreen } from './components/hud/GameScreen';
import { Home } from './components/lobby/Home';
import { WaitingRoom } from './components/lobby/WaitingRoom';
import { ConnectionBanner, ReplacedScreen, ReturningScreen } from './components/ui/ConnectionStates';
import { Toast } from './components/ui/Toast';
import { pageTitle } from './game/attention';
import { useMe, useStore } from './store';

function useTitle(): void {
  const title = useStore((s) => pageTitle(s.game, s.playerId));
  useEffect(() => void (document.title = title), [title]);
}

export function App() {
  useTitle();
  return (
    <>
      <Screen />
      <Toast />
    </>
  );
}

function Screen() {
  const connection = useStore((s) => s.connection);
  const game = useStore((s) => s.game);
  const me = useMe();

  if (connection === 'replaced') return <ReplacedScreen />;
  if (connection === 'idle') return <Home />;
  if (!game || !me) return <ReturningScreen />;
  return (
    <>
      {connection === 'connecting' && <ConnectionBanner />}
      {game.phase === 'LOBBY' ? <WaitingRoom game={game} me={me} /> : <GameScreen game={game} me={me} />}
    </>
  );
}
