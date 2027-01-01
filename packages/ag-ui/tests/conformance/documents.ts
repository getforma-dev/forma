import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { check, type Issue } from '../../../shared/check.js';
import * as capabilities from '../../src/generated/capabilities-schema.js';
import * as events from '../../src/generated/schema.js';

// The vendored AG-UI 1.0 schema fixtures, through the generated check tables.
// A fixture's folder names the definition it is read as.
export const FIXTURES = new URL('../../../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures/', import.meta.url);
const TABLES = [
  { table: events.AG_UI_SCHEMA, places: events as unknown as Record<string, unknown> },
  { table: capabilities.AG_UI_CAPABILITIES_SCHEMA, places: capabilities as unknown as Record<string, unknown> },
];

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8'));

interface Document { definition: string; kind: 'valid' | 'invalid'; url: URL }

export function documents(kind: Document['kind']): Document[] {
  return readdirSync(FIXTURES, { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(({ name: definition }) => {
    const folder = new URL(`${definition}/${kind}/`, FIXTURES);
    if (!existsSync(folder)) return [];
    return readdirSync(folder).sort()
      .filter(file => file.endsWith('.json') && !file.endsWith('.expect.json'))
      .map(file => ({ definition, kind, url: new URL(file, folder) }));
  });
}

/** How many documents of one kind upstream's own listing of the fixtures holds. */
export function listed(kind: Document['kind']): number {
  return readFileSync(new URL('MANIFEST.txt', FIXTURES), 'utf8').split('\n')
    .filter(line => line.includes(`/${kind}/`) && !line.endsWith('.expect.json')).length;
}

/** The issues from every table that holds the definition. A definition in no table fails the test. */
function issuesOf(definition: string, document: unknown): Issue[][] {
  const found = TABLES.flatMap(({ table, places }) => {
    // `RunAgentInput` has its place in the constant `RUN_AGENT_INPUT`.
    const constant = definition.replace(/(?<=[a-z0-9])(?=[A-Z])/g, '_').toUpperCase();
    const place = Object.hasOwn(places, constant) ? places[constant] : undefined;
    return typeof place === 'number' ? [check(table, place, document)] : [];
  });
  if (found.length === 0) throw new Error(`no table has a place for ${definition}`);
  return found;
}

const parent = (path: string): string => path.slice(0, path.lastIndexOf('/'));

/** Whether an issue is the one upstream expects: its keyword, at its place. */
function isExpected(issue: Issue, keyword: string, location: string): boolean {
  switch (keyword) {
    // A union is decided by its constant or by JSON type, so the issue is at the value or inside it.
    case 'oneOf': return issue.path === location || issue.path.startsWith(`${location}/`);
    case 'required': return issue.kind === 'missing' && parent(issue.path) === location;
    case 'unevaluatedProperties': return issue.kind === 'unknown' && parent(issue.path) === location;
    case 'type': case 'not': return issue.kind === 'type' && issue.path === location;
    case 'const': return (issue.kind === 'value' || issue.kind === 'variant') && issue.path === location;
    case 'enum': return issue.kind === 'value' && issue.path === location;
    case 'minimum': case 'maximum': case 'minItems': case 'pattern': return issue.kind === keyword && issue.path === location;
    default: throw new Error(`no issue kind is mapped to the keyword ${keyword}`);
  }
}

/** The name of a document in the profile: its path without `.json`. */
export const nameOf = ({ url }: Document): string => url.href.slice(FIXTURES.href.length, -'.json'.length);

/** What is wrong with what the tables say of a document, or nothing. */
export function problemOf({ definition, kind, url }: Document): string | undefined {
  const issues = issuesOf(definition, readJson(url));
  if (kind === 'valid') return issues.some(each => each.length > 0) ? `refused: ${JSON.stringify(issues)}` : undefined;
  const { keyword, instanceLocation } = readJson(new URL(url.href.replace(/\.json$/, '.expect.json'))) as { keyword: string; instanceLocation: string };
  // One fault, one issue.
  const isRight = issues.every(each => each.length === 1 && each.every(issue => isExpected(issue, keyword, instanceLocation)));
  return isRight ? undefined : `expected one issue, ${keyword} at "${instanceLocation}", found ${JSON.stringify(issues)}`;
}
