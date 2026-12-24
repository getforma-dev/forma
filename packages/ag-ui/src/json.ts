/** The object without its undefined members: as JSON has it, those are absent. */
export const present = <const T extends object>(members: T): T =>
  Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined)) as T;

/**
 * The JSON text of `value`, or `undefined` where it has none. A text that was cut inside a character outside the first
 * 65,536 ends in half of it. `JSON.stringify` writes that half as an escape, and a strict parser refuses the whole text
 * for it. So U+FFFD takes its place, as in any text that is sent as UTF-8.
 */
export const toJson = (value: unknown): string | undefined =>
  // Nothing but such a half is escaped as \ud8.. to \udf... The second branch steps over every other escape.
  (JSON.stringify(value) as string | undefined)?.replace(/\\(ud[89a-f]..|.)/g, (escape, { length }: string) => (length > 1 ? '\ufffd' : escape));

/** Whether `value` is an object or a list. */
export const isContainer = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Whether objects and arrays nest more than `levels` deep in `value`. It looks no deeper than that. */
export const nestsDeeper = (value: unknown, levels: number): boolean =>
  isContainer(value) && (levels < 1 || Object.values(value).some(item => nestsDeeper(item, levels - 1)));

/** The keys of a JSON Pointer. The empty key, for the whole value, comes first. */
export const keysOf = (pointer: string): string[] => pointer.split('/').map(key => key.replace(/~1/g, '/').replace(/~0/g, '~'));
