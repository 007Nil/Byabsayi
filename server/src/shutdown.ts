/** Waits for `close`, but not for longer than `limitMs`. Reports whether it finished cleanly. */
export async function closeWithin(close: () => Promise<void>, limitMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, limitMs, false);
  });
  const closed = close().then(
    () => true,
    (error: unknown) => {
      console.error('Shutdown failed', error);
      return false;
    },
  );
  const clean = await Promise.race([closed, tooLate]);
  clearTimeout(timer);
  return clean;
}
