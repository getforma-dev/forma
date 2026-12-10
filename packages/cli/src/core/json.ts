// Every JSON text the CLI reads goes through parseJson (BB-017): a leading
// UTF-8 byte order mark is dropped first, as npm and Node's require do, so an
// editor that saves package.json with a BOM does not turn into a false
// "no app" or "no script". The one exception is src/core/exec.ts, which
// imports only Node built-ins (tests run it alone under type stripping) and
// reads only the pidfile and lock this CLI writes itself.

const BOM = '\uFEFF';

/** JSON.parse, after removing one leading byte order mark. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseJson(text: string): any {
  return JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
}
