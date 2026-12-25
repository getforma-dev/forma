// A case whose expectation is changed. It has to fail, or nothing looks at what it expects.
import { isFields, type Case } from './suites.js';

/** A category becomes another one that the harness knows. A word it does not know would fail before anything is compared. */
const otherCategory = (category: unknown): string => (category === 'DataError' ? 'CatalogError' : 'DataError');

function other(value: unknown): unknown {
  if (value === null) return { '~': '~' };
  return typeof value === 'boolean' ? !value : typeof value === 'number' ? (value === 0 ? 1 : -2 * value) : `${String(value)}~`;
}

/** Whether a member holds what the case expects. The messages of a conversation are called `expectWire`, because an agent's half expects them. */
const holdsExpectation = (key: string, top: boolean): boolean => (key.startsWith('expect') && key !== 'expectWire') || (top && key === 'valid') || key === 'assertions';

/**
 * The case with another expectation. Each value under a member `expect...` or `assertions` is changed, and so is the
 * case's `valid`. The components that must be valid and those that must not change places.
 */
export function spoil(value: unknown, inside = false, top = true): unknown {
  if (Array.isArray(value)) return inside && value.length === 0 ? ['~'] : value.map(item => spoil(item, inside, false));
  if (isFields(value)) {
    if (inside && Object.keys(value).length === 0) return { '~': null };
    const { validComponents, invalidComponents, ...members } = value;
    const swapped = { ...members, ...(invalidComponents !== undefined && { validComponents: invalidComponents }), ...(validComponents !== undefined && { invalidComponents: validComponents }) };
    if (validComponents !== undefined || invalidComponents !== undefined) return swapped;
    return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, inside && key === 'category' ? otherCategory(member) : spoil(member, inside || holdsExpectation(key, top), false)]));
  }
  return inside ? other(value) : value;
}

/** The case once for each value that it expects, with only that one changed. `place` says which: `/steps/0/expectViewTree/text`. */
export function* spoilEach(testCase: Case): Generator<{ place: string; changed: Case }> {
  function* within(value: unknown, inside: boolean, way: string): Generator<{ place: string; changed: unknown }> {
    const members = Array.isArray(value) || isFields(value) ? Object.entries(value) : [];
    if (members.length === 0) {
      if (inside) yield { place: way, changed: spoil(value, true) };
      return;
    }
    for (const [key, member] of members) for (const { place, changed } of within(member, inside || holdsExpectation(key, way === ''), `${way}/${key}`)) {
      yield { place, changed: Array.isArray(value) ? value.with(Number(key), changed) : { ...value as object, [key]: changed } };
    }
  }
  yield* within(testCase, false, '') as Generator<{ place: string; changed: Case }>;
}
