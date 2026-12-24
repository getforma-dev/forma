import type { RunFailure } from './store.js';

/** Ends the run with the failure it carries. Any other error is a defect in the page. */
export class ReaderError extends Error {
  constructor(readonly failure: RunFailure) {
    super(failure.message);
  }
}
