// A number flag on the command line (BB-021): a plain decimal (`/^\d+$/`).
// Blank, hex (0x10), an exponent (1e1), a sign or padding is a usage refusal,
// never a number Number() happens to read. It lives apart from cursor.ts,
// which render.ts imports, because the refusal quotes through render.ts.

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
