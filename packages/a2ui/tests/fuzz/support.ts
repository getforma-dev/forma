import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Json } from '../../../shared/fuzz.js';

const ROOT = resolve(__dirname, '../../../..');
export const read = (path: string): Json => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8')) as Json;

export const isRecord = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The messages of every example of the Basic Catalog. */
export function gallery(): Json[][] {
  const folder = 'spec/vendor/a2ui/upstream/catalogs/basic/v1/examples';
  return readdirSync(resolve(ROOT, folder)).filter(file => file.endsWith('.json')).map(file => (read(`${folder}/${file}`) as { messages: Json[] }).messages);
}

/** The cases that the page and the server share, each file's with its catalogs. */
export function sharedCases(): { catalogs: Json[]; messages: Json[] }[] {
  const folder = 'spec/agent-ui/corpus/validation';
  return readdirSync(resolve(ROOT, folder)).filter(file => file.endsWith('.json')).flatMap(file => {
    const { catalogs = {}, cases = [] } = read(`${folder}/${file}`) as { catalogs?: Record<string, Json>; cases?: { messages: Json[] }[] };
    const documents = Object.values(catalogs).map(document => (typeof document === 'string' ? read(document) : document));
    return cases.map(({ messages }) => ({ catalogs: documents, messages }));
  });
}

/** Every text inside a value. */
export function textsIn(value: Json): string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(textsIn) : [];
}
