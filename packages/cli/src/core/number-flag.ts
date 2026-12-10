// A number flag on the command line (BB-021): a plain decimal (`/^\d+$/`).
// Blank, hex (0x10), an exponent (1e1), a sign or padding is a usage refusal,
// never a number Number() happens to read; digits past 2^53 - 1 are refused
// as too large. It lives apart from cursor.ts,
// which render.ts imports, because the refusal quotes through render.ts.

import { UsageError } from './codes.js';
import { cap, quote, stripUnsafe } from './render.js';

const DECIMAL = /^\d+$/;

/** A number flag's value from the command line, or a usage refusal naming the flag. */
export function parseNumberFlag(command: string, key: string, value: string): number {
  const refuse = (why: string) => new UsageError(`invalid ${key}: ${quote(cap(stripUnsafe(value), 40))} ${why}`, [`forma ${command} --help`]);
  if (!DECIMAL.test(value)) throw refuse('is not a whole number (0, 1, 2 ...)');
  const n = Number(value);
  // Digits only, but past what a number holds exactly: a whole number, too large.
  if (!Number.isSafeInteger(n)) throw refuse(`is too large (the most is ${Number.MAX_SAFE_INTEGER})`);
  return n;
}
