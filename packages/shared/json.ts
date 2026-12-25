/**
 * JSON text that every strict parser reads. A text that was cut inside a character outside the first 65,536 ends in
 * half of it. `JSON.stringify` writes that half as an escape, and many servers refuse a whole request for it. So U+FFFD
 * takes its place, as in any text that is sent as UTF-8.
 */
export const wellFormed = (json: string): string =>
  // Nothing but such a half is escaped as \ud8.. to \udf... The second branch steps over every other escape.
  json.replace(/\\(ud[89a-f]..|.)/g, (escape, { length }: string) => (length > 1 ? '\ufffd' : escape));

/** Whether `value` is an object or a list. */
export const isContainer = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/**
 * How many JSON values `value` is made of, itself included. A text counts one more for every 16 characters, so that
 * copies of a long one count too. `count_values` in `forma-ag-ui` counts the same, because page and server must agree
 * on when a surface is due for a full paint.
 */
export const countValues = (value: unknown): number =>
  (isContainer(value) ? Object.values(value).reduce<number>((sum, item) => sum + countValues(item), 1) : 1 + (typeof value === 'string' ? value.length >> 4 : 0));
