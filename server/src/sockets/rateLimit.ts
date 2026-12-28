/** Fixed-window counter per key. */
export class RateLimiter {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #windows = new Map<string, { count: number; resetsAt: number }>();
  #sweepAt = 0;

  constructor({ max, windowMs }: { max: number; windowMs: number }) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  /** Keys being remembered. */
  get size(): number {
    return this.#windows.size;
  }

  /** Records one attempt and reports whether it is allowed. */
  allow(key: string, now = Date.now()): boolean {
    this.#sweep(now);
    const current = this.#windows.get(key);
    if (!current || current.resetsAt <= now) {
      this.#windows.set(key, { count: 1, resetsAt: now + this.#windowMs });
      return true;
    }
    current.count += 1;
    return current.count <= this.#max;
  }

  forget(key: string): void {
    this.#windows.delete(key);
  }

  /** Runs at most once per window, so its cost does not grow with the rate of calls and it needs no timer. */
  #sweep(now: number): void {
    if (now < this.#sweepAt) return;
    this.#sweepAt = now + this.#windowMs;
    for (const [key, window] of this.#windows) {
      if (window.resetsAt <= now) this.#windows.delete(key);
    }
  }
}
