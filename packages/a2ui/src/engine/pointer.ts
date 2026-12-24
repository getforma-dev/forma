// JSON Pointer (RFC 6901) for data paths, with the standard's relative paths.
import { A2uiError } from './errors.js';
import { asKey, isPrototypeKey } from './json.js';
import { MAX_NESTING, MAX_PATH } from './limits.js';

/**
 * Whether a path, or an id, is longer than what is drawn may have. A message may hold a longer one, because it is read
 * once there. A row of a list repeats the paths and the ids of all that stands in it.
 */
export const isLong = (text: string): boolean => text.length > MAX_PATH;

/** Throws DATA_ERROR for a path that is too long to be read where a value is resolved. Call it before the path is taken apart. */
export function readable(path: string): string {
  if (isLong(path)) throw new A2uiError('DATA_ERROR', `A data path of more than ${MAX_PATH} characters is not read.`);
  return path;
}

const DEEP = new RegExp(`^/*(?:[^/]+/+){${MAX_NESTING}}[^/]`);
/** Whether a path has more parts than data has levels. Nothing can be there, so do not take it apart: each row of a list would do it again. */
export const isDeep = (path: string): boolean => DEEP.test(path);

/** Whether a message may name `path` as an absolute place in the data: "" or "/...", with every "~" part of "~0" or "~1". */
export function isPointer(path: string): boolean {
  return /^(\/([^~]|~[01])*)?$/s.test(path);
}

/**
 * The decoded segments of a pointer. "" and "/" are the root. Empty segments are dropped, as the standard asks, so
 * "//a///b//" is "/a/b". Throws DATA_ERROR for a bad escape or a prototype key.
 */
export function parsePointer(path: string): string[] {
  if (/~(?![01])/.test(path)) throw new A2uiError('DATA_ERROR', `Malformed path "${path}": "~" must be followed by 0 or 1.`, { path });
  // ~1 is decoded before ~0, so that "~01" is "~1" and not "/".
  const segments = (path.match(/[^/]+/g) ?? []).map(raw => raw.replace(/~1/g, '/').replace(/~0/g, '~'));
  const refused = segments.find(isPrototypeKey);
  if (refused !== undefined) throw new A2uiError('DATA_ERROR', `Forbidden path segment "${refused}" in "${path}".`, { path });
  return segments;
}

/** The canonical pointer for decoded segments. The root is "/". */
export function formatPointer(segments: readonly string[]): string {
  return `/${segments.map(segment => segment.replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;
}

/** A path of a binding or a template, read once for the many scopes it is used in. */
export interface DataPath {
  /** Whether it continues the scope. */
  readonly relative: boolean;
  /** Each as a key: see asKey. */
  readonly segments: readonly string[];
}

const isRelative = (path: string): boolean => !path.startsWith('/');
const segmentsOf = (path: string): string[] => (path === '.' ? [] : parsePointer(path));

/** Throws like parsePointer. */
export function dataPath(path: string): DataPath {
  return { relative: isRelative(path), segments: segmentsOf(path).map(asKey) };
}

/**
 * The absolute, canonical path a binding means inside a scope: a path that starts with "/" stands alone, "" and "."
 * are the scope itself, and any other path continues the scope. Throws like parsePointer.
 */
export function resolvePath(path: string, scopePath: string): string {
  return formatPointer([...(isRelative(path) ? parsePointer(scopePath) : []), ...segmentsOf(path)]);
}
