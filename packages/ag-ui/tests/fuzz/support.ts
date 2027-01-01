import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Json } from '../../../shared/fuzz.js';

const ROOT = resolve(__dirname, '../../../..');
const read = (path: string): unknown => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8'));

/** The streams of the standard's own suite. */
export function streams(): Json[][] {
  const folder = 'spec/vendor/ag-ui/upstream/spec/1.0/conformance/streams';
  return readdirSync(resolve(ROOT, folder)).filter(file => file.endsWith('.json')).map(file => (read(`${folder}/${file}`) as { stream: Json[] }).stream);
}

/** What one operation made, the next ones copy, move and change. */
const MADE: { doc: Json; patch: Json[] } = {
  doc: { a: { b: [0] } },
  patch: [
    { op: 'add', path: '/a/b/-', value: { c: 1 } }, { op: 'copy', from: '/a', path: '/d' }, { op: 'add', path: '/d/b/-', value: 2 },
    { op: 'move', from: '/d/b/1', path: '/a/e' }, { op: 'replace', path: '/a/e/c', value: [] }, { op: 'remove', path: '/a/b/0' },
  ],
};

/** Its parent is there, so nothing but the rule about these names refuses it. */
const PROTOTYPE: { doc: Json; patch: Json[] } = { doc: { a: { b: 1 } }, patch: [{ op: 'add', path: '/a/constructor', value: 1 }] };

/** The published vectors for JSON Patch, and two more. */
export const vectors = (): { doc: Json; patch: Json[] }[] =>
  [MADE, PROTOTYPE, ...['tests', 'spec_tests'].flatMap(file => read(`packages/ag-ui/tests/fixtures/json-patch/${file}.json`) as { doc: Json; patch: Json[] }[]).map(({ doc, patch }) => ({ doc, patch }))];

export const isRecord = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value);
