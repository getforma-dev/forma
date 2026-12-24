/** The listeners of one event. One that throws stops no other: what it threw goes to `failed`. */
export class Listeners<A extends unknown[]> {
  private readonly entries = new Set<{ listener(...args: A): void }>();
  private closed = false;

  get size(): number {
    return this.entries.size;
  }

  /** Returns the function that takes the listener away. */
  add(listener: (...args: A) => void): () => void {
    const entry = { listener };
    if (!this.closed) this.entries.add(entry);
    return () => {
      this.entries.delete(entry);
    };
  }

  /** Calls each listener that is there when its turn comes. */
  emit(failed: (error: unknown) => void, ...args: A): void {
    for (const entry of [...this.entries]) {
      if (!this.entries.has(entry)) continue;
      try {
        entry.listener(...args);
      } catch (error) {
        failed(error);
      }
    }
  }

  /** Drops every listener, and takes no more. */
  close(): void {
    this.closed = true;
    this.entries.clear();
  }
}
