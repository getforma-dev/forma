// Tables keyed by text the CLI did not write: page names, routes and aliases
// from build.ts and dist/manifest.json, looked up by names from those files or
// from a log. A plain `{}` answers `constructor`, `toString` or `__proto__`
// with a member of Object.prototype, and a write to `__proto__` sets a
// prototype instead of a key (BB-070, BB-074). A table has no prototype: a
// lookup finds what was stored or undefined, and every key is only a key.
// Object.keys, Object.entries, Object.hasOwn and JSON.stringify read it as
// they read any object.

/** A prototype-less record holding `entries` (later keys win). */
export function table<V>(entries?: Iterable<readonly [string, V]>): Record<string, V> {
  const out = Object.create(null) as Record<string, V>;
  if (entries) for (const [key, value] of entries) out[key] = value;
  return out;
}
