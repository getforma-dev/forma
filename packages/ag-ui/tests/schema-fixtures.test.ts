import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { check, type Issue } from '../../shared/check.js';
import * as capabilities from '../src/generated/capabilities-schema.js';
import * as events from '../src/generated/schema.js';

// The vendored AG-UI 1.0 schema fixtures, through the generated check tables.
// A fixture's folder names the definition it is read as.
const FIXTURES = new URL('../../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures/', import.meta.url);
const TABLES = [
  { table: events.AG_UI_SCHEMA, places: events as unknown as Record<string, unknown> },
  { table: capabilities.AG_UI_CAPABILITIES_SCHEMA, places: capabilities as unknown as Record<string, unknown> },
];

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8'));

function documents(kind: 'valid' | 'invalid'): { definition: string; url: URL }[] {
  return readdirSync(FIXTURES, { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(({ name: definition }) => {
    const folder = new URL(`${definition}/${kind}/`, FIXTURES);
    if (!existsSync(folder)) return [];
    return readdirSync(folder).sort()
      .filter(file => file.endsWith('.json') && !file.endsWith('.expect.json'))
      .map(file => ({ definition, url: new URL(file, folder) }));
  });
}

/** How many documents of one kind upstream's own listing of the fixtures holds. */
function listed(kind: 'valid' | 'invalid'): number {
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
  expect(found.length, `no table has a place for ${definition}`).toBeGreaterThan(0);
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

it('accepts every valid schema fixture', () => {
  const valid = documents('valid');
  for (const { definition, url } of valid) {
    for (const issues of issuesOf(definition, readJson(url))) expect(issues, url.pathname).toEqual([]);
  }
  console.log(`AG-UI 1.0 schema fixtures, valid: ${valid.length} accepted of ${listed('valid')}`);
  expect(valid.length).toBeGreaterThan(100);
  expect(valid.length).toBe(listed('valid'));
});

it('refuses every invalid schema fixture for the reason upstream records', () => {
  const invalid = documents('invalid');
  for (const { definition, url } of invalid) {
    const { keyword, instanceLocation } = readJson(new URL(url.href.replace(/\.json$/, '.expect.json'))) as { keyword: string; instanceLocation: string };
    for (const issues of issuesOf(definition, readJson(url))) {
      expect(issues.filter(issue => isExpected(issue, keyword, instanceLocation)), `${url.pathname}: expected ${keyword} at "${instanceLocation}", found ${JSON.stringify(issues)}`).toHaveLength(1);
      expect(issues, `${url.pathname}: one fault, one issue`).toHaveLength(1);
    }
  }
  console.log(`AG-UI 1.0 schema fixtures, invalid: ${invalid.length} refused of ${listed('invalid')}`);
  expect(invalid.length).toBeGreaterThan(50);
  expect(invalid.length).toBe(listed('invalid'));
});
