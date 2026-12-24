import type { RunFailure } from './store.js';

/** Ends the run with the failure it carries. Any other error is a defect in the page. */
export class ReaderError extends Error {
  constructor(readonly failure: RunFailure) {
    super(failure.message);
  }
}

/** What an error from outside the reader says. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'what was thrown is not an Error');
