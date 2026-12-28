import { MonitorSmartphone, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { goHome, takeSeatBack } from '../../net/client';
import { Button } from './Button';

export function ConnectionBanner() {
  return (
    <p
      role="status"
      className="fixed inset-x-0 top-0 z-50 flex min-h-11 items-center justify-center gap-2 bg-marigold px-3 font-bold text-ink"
    >
      <WifiOff size={18} aria-hidden /> Connection lost. Reconnecting…
    </p>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md place-content-center justify-items-center gap-4 p-6 text-center">
      <h1 className="font-display text-2xl font-bold">{title}</h1>
      {children}
    </main>
  );
}

export function ReplacedScreen() {
  return (
    <Notice title="Playing in another tab">
      <MonitorSmartphone size={48} className="-order-1 text-marigold" aria-hidden />
      <p className="text-soft">Your seat is open in a newer tab or window. Only one can play at a time.</p>
      <Button variant="primary" onClick={takeSeatBack}>
        Play here instead
      </Button>
    </Notice>
  );
}

export function ReturningScreen() {
  return (
    <Notice title="Returning to your game…">
      <p role="status" className="text-soft">
        Taking your seat again.
      </p>
      <Button onClick={goHome}>Give up this seat</Button>
    </Notice>
  );
}
