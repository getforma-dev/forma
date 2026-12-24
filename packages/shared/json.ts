/**
 * JSON text that every strict parser reads. A text that was cut inside a character outside the first 65,536 ends in
 * half of it. `JSON.stringify` writes that half as an escape, and many servers refuse a whole request for it. So U+FFFD
 * takes its place, as in any text that is sent as UTF-8.
 */
export const wellFormed = (json: string): string =>
  // Nothing but such a half is escaped as \ud8.. to \udf... The second branch steps over every other escape.
  json.replace(/\\(ud[89a-f]..|.)/g, (escape, { length }: string) => (length > 1 ? '\ufffd' : escape));
