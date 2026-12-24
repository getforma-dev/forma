/**
 * Released documents, kept as `published/v1.json` beside `catalog.ts` (FORMA-503). A catalog is a contract between a
 * page, a server and a model, and pages are cached. So a document never changes under an id that was published.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CatalogError, type JsonSchema, type Trace } from '../define.ts';

const FOLDER = 'published';
/** docs/DIAGNOSTICS.md explains it. */
const CHANGED = 'FORMA_E_CATALOG_PUBLISHED';
/** How many changes a message names. */
const SHOWN = 3;

/** The part of an id's address that is its version: `v1`, or `v1_0` as upstream writes it. */
function versionOf(id: string): { readonly version: string; readonly at: number } | undefined {
  const last = [...id.matchAll(/(?<=\/)v\d+(?:_\d+)*(?=\/|$)/g)].at(-1);
  return last && { version: last[0], at: last.index };
}

/** Throws when `document`, a catalog that is about to be written in `folder`, has other content than one published under its id. */
export function keepPublished(document: JsonSchema, folder: string, at: Trace): void {
  const id = String(document.catalogId);
  const found = versionOf(id);
  if (found === undefined) throw new CatalogError(`the id "${id}" has no version of the form v1 or v1_0. A published catalog never changes, so a new version needs an address of its own. Use one such as "https://example.com/catalogs/reports/v1/catalog.json"`, at);

  const { version } = found;
  const published = publishedIn(folder, at);
  const released = published.get(version);
  if (released === undefined) return;
  let next = version;
  do next = next.replace(/\d+$/, last => `${BigInt(last) + 1n}`); while (published.has(next));
  const free = `${id.slice(0, found.at)}${next}${id.slice(found.at + version.length)}`;
  if (released.catalogId !== id) throw new CatalogError(`${FOLDER}/${version}.json already holds "${String(released.catalogId)}", and a released document is never replaced. Give this catalog a version that no file there has: "${free}"`, at, CHANGED);

  const every = changesIn(released, document);
  if (every.length === 0) return;
  // The two unions only list what is in the catalog, so they repeat a component that is gone or new.
  const told = every.filter(change => !/^any(?:Component|Function)\b/.test(change));
  const changes = told.length > 0 ? told : every;

  const more = changes.length > SHOWN ? `, and ${changes.length - SHOWN} more` : '';
  throw new CatalogError(`"${id}" is published, and a published catalog never changes: pages in use were built with it. Since ${FOLDER}/${version}.json, ${changes.slice(0, SHOWN).join(', ')}${more}. `
    + `Give the changed catalog the id "${free}" and keep ${FOLDER}/${version}.json, or take the change back`, at, CHANGED);
}

/** The documents in `published/`, by version. A file under another version's name would protect nothing. */
function publishedIn(folder: string, at: Trace): Map<string, JsonSchema> {
  const found = new Map<string, JsonSchema>();
  for (const file of namesIn(join(folder, FOLDER)).filter(name => name.endsWith('.json')).sort()) {
    const text = readFileSync(join(folder, FOLDER, file), 'utf8');
    let document: JsonSchema | null;
    try {
      document = JSON.parse(text) as JsonSchema | null;
    } catch (error) {
      throw new CatalogError(`${FOLDER}/${file} is not JSON: ${(error as Error).message}. Copy the released document there again`, at);
    }
    const version = typeof document?.catalogId === 'string' ? versionOf(document.catalogId)?.version : undefined;
    if (document === null || version === undefined) throw new CatalogError(`${FOLDER}/${file} is not a released catalog: it has no "catalogId" with a version of the form v1 or v1_0. Copy the released document there again`, at);
    if (file !== `${version}.json`) throw new CatalogError(`${FOLDER}/${file} holds "${String(document.catalogId)}". A released document is kept under the version of its id: that is ${FOLDER}/${version}.json`, at);
    found.set(version, document);
  }
  return found;
}

function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** Members whose keys are names that the author chose. Every other key is a word of JSON Schema. */
const NAMED = ['components', 'properties', '$defs', 'functions'];
/** Words that say nothing to the author of a declaration, who never wrote them. */
const SILENT = [...NAMED, 'items', 'oneOf', 'anyOf', 'allOf'];

/** Lists that say the same in any order, in JSON Schema's words. */
const UNORDERED = ['required', 'enum', 'oneOf', 'anyOf', 'allOf'];

/** What differs, one phrase each, named as the author knows it: `SummaryTable.title.description`. The order of members does not count. */
function changesIn(before: unknown, after: unknown, path: readonly string[] = [], names = false): string[] {
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    return before.flatMap((each, index) => changesIn(each, after[index], path));
  }
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key => {
      const inside = !names && SILENT.includes(key) ? path : [...path, key];
      const name = inside.length > 0 ? inside.join('.') : key;
      if (!Object.hasOwn(after, key)) return [`${name} is gone`];
      if (!Object.hasOwn(before, key)) return [`${name} is new`];
      const [was, is] = !names && UNORDERED.includes(key) ? withoutShared(before[key], after[key]) : [before[key], after[key]];
      return changesIn(was, is, inside, !names && NAMED.includes(key));
    });
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [`${path.join('.')} was ${shown(before)} and is ${shown(after)}`];
}

/** Two lists without the entries they share, so that what is left is a real change. Lists that gained or lost an entry stay whole, to be shown so. */
function withoutShared(before: unknown, after: unknown): readonly [unknown, unknown] {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return [before, after];
  const missing = (from: readonly unknown[], other: readonly unknown[]): unknown[] => from.filter(each => !other.some(one => changesIn(each, one).length === 0));
  const left = [missing(before, after), missing(after, before)] as const;
  return left[0].length === left[1].length ? left : [before, after];
}

const isObject = (value: unknown): value is JsonSchema => typeof value === 'object' && value !== null && !Array.isArray(value);
function shown(value: unknown): string {
  const text = JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 80)}...` : text;
}
