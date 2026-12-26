// A file that a page loads when it first needs it (docs/design/agent-ui/ARCHITECTURE.md, D57). Such a file imports
// nothing: a bundler puts what it shares with the page into one more file, which every page then loads at once.
import { createSignal } from '@getforma/core';

/** How long a page waits for such a file before it goes on without. A file that comes later is still taken. */
export const FILE_PATIENCE = 10_000;

/**
 * What a page has of such a file: `file` gives nothing while it is on its way, and null when it did not come. `load`
 * asks for it, once in a page, and gives what to wait for, or nothing when there is nothing to wait for any more. Both
 * read the cell, so whoever asked asks again when the file is there. The cell belongs to the page and to no object of
 * the application: an `import()` answers a turn later also for a file that is there, and a rule cannot wait a turn at
 * every key.
 */
export function lateFile<T>(ask: () => Promise<T>): [file: () => T | null | undefined, load: () => Promise<void> | undefined] {
  const [file, set] = createSignal<T | null | undefined>(undefined);
  let coming: Promise<void> | undefined;
  return [file, () => {
    coming ??= new Promise(settle => {
      const end = (found: T | null = null): void => {
        clearTimeout(timer);
        set(() => found);
        settle();
      };
      const timer = setTimeout(end, FILE_PATIENCE);
      ask().then(end, () => end());
    });
    return file() === undefined ? coming : undefined;
  }];
}
