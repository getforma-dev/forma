// A number flag on the command line (BB-021): a plain decimal (`/^\d+$/`).
// Blank, hex (0x10), an exponent (1e1), a sign or padding is a usage refusal,
// never a number Number() happens to read; digits past 2^53 - 1 are refused
// as too large. It lives apart from cursor.ts, which render.ts imports,
// because the refusal quotes through render.ts.
//
// The refusal shows the value as one JSON string with its spaces kept
// (BB-049): a trimmed echo of ' 2' read "2 is not a whole number", which is
// false as printed. Digits with spaces around them get their own reason, and
// an invisible character in the value shows by its name ("2<U+200B>").

import { UsageError } from './codes.js';
import { cap, showInvisible, toJson } from './render.js';

const DECIMAL = /^\d+$/;
/**
 * Plain digits with white space before or after, in the value as it is shown:
 * the padding is what is wrong. An invisible character is not padding; it is
 * shown by name, and the value is then not a whole number.
 */
const PADDED = /^\s*\d+\s*$/;

/** A number flag's value from the command line, or a usage refusal naming the flag. */
export function parseNumberFlag(command: string, key: string, value: string): number {
  const shown = showInvisible(value);
  const refuse = (why: string) => new UsageError(`invalid ${key}: ${toJson(cap(shown, 40))} ${why}`, [`forma ${command} --help`]);
  if (!DECIMAL.test(value)) throw refuse(PADDED.test(shown) ? 'has spaces around the number; pass plain digits' : 'is not a whole number (0, 1, 2 ...)');
  const n = Number(value);
  // Digits only, but past what a number holds exactly: a whole number, too large.
  if (!Number.isSafeInteger(n)) throw refuse(`is too large (the most is ${Number.MAX_SAFE_INTEGER})`);
  return n;
}
