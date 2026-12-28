import { useState } from 'react';

/** Runs one request at a time, so an impatient double tap cannot send a move twice. */
export function useAction(): { busy: boolean; run: (request: () => Promise<unknown>) => void } {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    run: (request) => {
      if (busy) return;
      setBusy(true);
      void request().finally(() => setBusy(false));
    },
  };
}
