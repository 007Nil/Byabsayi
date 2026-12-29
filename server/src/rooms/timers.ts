/** A slot holding at most one pending timeout. Setting it replaces whatever was there. */
export class SingleTimer {
  #handle: NodeJS.Timeout | null = null;

  set(at: number, callback: () => void): void {
    this.clear();
    this.#handle = setTimeout(
      () => {
        this.#handle = null;
        callback();
      },
      Math.max(0, at - Date.now()),
    );
  }

  get isSet(): boolean {
    return this.#handle !== null;
  }

  clear(): void {
    if (this.#handle) clearTimeout(this.#handle);
    this.#handle = null;
  }
}
