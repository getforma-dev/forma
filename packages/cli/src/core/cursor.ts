// One cursor rule for the paged commands (BB-021): info, check and docs.
// - On the command line a number flag is a plain decimal (`/^\d+$/`). Blank,
//   hex (0x10), an exponent (1e1), a sign or padding is a usage refusal, never
//   a number Number() happens to read.
// - A cursor past the end answers an empty page, with an info line that says
//   so and names the total (pastTheEnd), never a reversed range.
//   forma docs keeps its refusal for a line outside the document or section
//   (tests/docs-bundle.test.ts pins it).

import { UsageError } from './codes.js';
import { cap, quote, stripUnsafe } from './render.js';

const DECIMAL = /^\d+$/;

/** A number flag's value from the command line, or a usage refusal naming the flag. */
export function parseNumberFlag(command: string, key: string, value: string): number {
  const n = DECIMAL.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(n)) {
    throw new UsageError(`invalid ${key}: ${quote(cap(stripUnsafe(value), 40))} is not a whole number (0, 1, 2 ...)`, [`forma ${command} --help`]);
  }
  return n;
}

/**
 * The info line for a cursor at or past the end of `total` items (`unit`,
 * singular), or null when the cursor is inside the list (or 0).
 */
export function pastTheEnd(cursor: number, total: number, unit: string, command: string): string | null {
  if (!(cursor > 0 && cursor >= total)) return null;
  return `cursor ${cursor} is past the end: ${total} ${unit}${total === 1 ? '' : 's'} in all; forma ${command} shows the first page`;
}
