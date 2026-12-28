const SWEEP_THRESHOLD = 1_000;

/** Fixed-window counter per key. */
export class RateLimiter {
  readonly #max: number;
  readonly #windowMs: number;
  readonly #windows = new Map<string, { count: number; resetsAt: number }>();

  constructor({ max, windowMs }: { max: number; windowMs: number }) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  /** Records one attempt and reports whether it is allowed. */
  allow(key: string, now = Date.now()): boolean {
    if (this.#windows.size > SWEEP_THRESHOLD) this.#sweep(now);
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

  #sweep(now: number): void {
    for (const [key, window] of this.#windows) {
      if (window.resetsAt <= now) this.#windows.delete(key);
    }
  }
}
