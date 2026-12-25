// The type a value must have where the catalog names one. A literal was checked when it arrived; what a binding or a
// call gives was not, so it is turned into the type that is asked for. The standard says how.
import type { SchemaNode } from '../../../shared/check.js';
import type { FunctionTable } from './catalog.js';
import { isObject, own } from './json.js';

/** A number as a template writes it, and as a text field may hold it. It reads any text in time in proportion to its length. */
export const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** The text of any value: nothing for null, JavaScript's own text for a number, compact JSON for an object or a list. */
export function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** The truth of any value. A check result counts as its `valid`, and of the texts only "true" is true. */
export function toBoolean(value: unknown): boolean {
  if (isObject(value)) return value.valid === true;
  // The length first: a text may be very long, and a list may hold it many times.
  return typeof value === 'string' ? value.length === 4 && value.toLowerCase() === 'true' : value === true || (typeof value === 'number' && value !== 0);
}

/** A number, or a text that is a decimal number, as a text field leaves it in the data. Anything else is NaN. */
export function toNumber(value: unknown): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && NUMBER.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : NaN;
}

/**
 * The resolved members of a component or of a call, each in the type its table asks for where that is text or a boolean.
 * `value` may hold only some of them: `coerce(table, { text })` types one property. A text that is null or nothing stays so.
 * `read` hears the length of each text as it is handed on, and 0 before one is made. It may throw to stop.
 */
export function coerce({ schema, at }: FunctionTable, value: Readonly<Record<string, unknown>>, read?: (characters: number) => void): Record<string, unknown> {
  const typed = (at: number | string | undefined, value: unknown): unknown => {
    const result = convert(at, value);
    if (typeof result === 'string') read?.(result.length);
    return result;
  };
  const convert = (at: number | string | undefined, value: unknown): unknown => {
    const node: SchemaNode | undefined = typeof at === 'number' ? schema[at] : undefined;
    if (node?.r === 'value') {
      const literals = (node.u ?? []).map(member => schema[member]?.t).filter(type => type !== 'object');
      if (literals.length !== 1) return value;
      if (literals[0] === 'boolean') return toBoolean(value);
      if (literals[0] !== 'string' || value === null || value === undefined) return value;
      // Asked before a large object is made into a text: whoever has had enough already throws here.
      read?.(0);
      return toText(value);
    }
    if (Array.isArray(value)) return node?.i === undefined ? value : value.map(item => typed(node.i, item));
    if (isObject(value) && node?.p) return members(node.p, value);
    return value;
  };
  const members = (described: Readonly<Record<string, number | string>>, value: Readonly<Record<string, unknown>>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(value).map(([name, member]) => [name, typed(own(described, name), member)]));
  return members(schema[at]?.p ?? {}, value);
}

/** How many characters two texts have in common at the beginning. */
export function sameStart(a: string, b: string): number {
  let same = 0;
  while (same < a.length && a[same] === b[same]) same += 1;
  return same;
}
