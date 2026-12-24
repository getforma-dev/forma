// JSON values: reading, copying, comparing and measuring them. Keys are always read as own keys.

/** Deeply readonly, because a read gives the model's own value: whoever wants to sort a list sorts a copy. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The own member `key` of an object, or undefined. */
export function own<T>(object: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

/** Whether a name could reach an object's prototype. No path, data key, component id or surface id may be one (AS-18). */
export function isPrototypeKey(name: string): boolean {
  return name === '__proto__' || name === 'constructor' || name === 'prototype';
}

/**
 * The same text, as the one copy that JavaScript keeps of a key. Two of these are compared by which copy they are, and two
 * other texts letter by letter. A name from a message that is looked up again and again, as for each row of a list, must
 * be one: it may be as long as the message.
 */
export const asKey = (name: string): string => Object.keys({ [name]: true })[0] as string;

/** A deep copy. A key named `__proto__` stays an ordinary key, and a member that is undefined is left out. */
export function copyJson(value: unknown): Json {
  if (Array.isArray(value)) return value.map(copyJson);
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).flatMap(([key, member]) => (member === undefined ? [] : [[key, copyJson(member)]])));
  }
  return value as Json;
}

/** Deep equality. The order of an object's keys does not matter. */
export function jsonEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    // A list written past its end has empty slots, which every() would pass over.
    for (let index = 0; index < a.length; index += 1) if (!jsonEquals(a[index], b[index])) return false;
    return true;
  }
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && jsonEquals(a[key], b[key]));
}

/** Whether `value` holds anything more than `levels` levels below itself. It stops there, so a value of any depth is safe to measure. */
export function nestsDeeper(value: unknown, levels: number): boolean {
  if (levels < 0) return true;
  if (value === null || typeof value !== 'object') return false;
  return Object.values(value).some(member => nestsDeeper(member, levels - 1));
}

/** Whether a text has more than `most` bytes as UTF-8. Half of a pair counts as the three bytes it is written with. A text that is far too long, or far too short, is not read. */
export function isLonger(text: string, most: number): boolean {
  // No character has fewer bytes than one, or more than three for each of its code units.
  if (text.length > most) return true;
  if (text.length * 3 <= most) return false;
  let bytes = text.length;
  for (let index = 0; index < text.length && bytes <= most; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0x800) bytes += unit >= 0xd800 && unit < 0xdc00 && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00 ? (index += 1, 2) : 2;
    else if (unit >= 0x80) bytes += 1;
  }
  return bytes > most;
}

/** Whether an object at any level has a prototype key. */
export function hasPrototypeKey(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, member]) => isPrototypeKey(key) || hasPrototypeKey(member));
}
