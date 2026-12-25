// Upstream's engine suites, read from the vendored copy. Nothing here fetches.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { suitesFor } from '../../../../scripts/agent-ui-profile.mjs';

const UPSTREAM = resolve(import.meta.dirname, '../../../../spec/vendor/a2ui/upstream');

export type Fields = Record<string, unknown>;
export interface Case extends Fields { name: string; action: string }
export interface Suite { path: string; cases: Case[] }

export const isFields = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);
export const readUpstream = (path: string): string => readFileSync(resolve(UPSTREAM, path), 'utf8');
export const readUpstreamJson = (path: string): Fields => JSON.parse(readUpstream(path)) as Fields;

/** The cases of one suite file. A file that yields none is an error: it is a check that would never run. */
export function parseSuite(path: string, text: string): Suite {
  // The JSON files hold one message for a schema validator, and no action.
  const document: unknown = path.endsWith('.json') ? JSON.parse(text) : parse(text, { maxAliasCount: -1 });
  const { tests, ...rest } = isFields(document) ? document : { tests: document };
  if (!Array.isArray(tests) || tests.length === 0) throw new Error(`${path} yields no cases`);
  return {
    path,
    cases: (tests as Fields[]).map(entry => ({ ...(path.endsWith('.json') && { ...rest, action: 'schema' }), ...entry, name: String(entry.name ?? entry.id ?? entry.description) }) as Case),
  };
}

export const engineSuites = (): Suite[] => suitesFor('engine').map(({ path }) => parseSuite(path, readUpstream(path)));

/** Fails on a key that the harness does not check. A case's labels say nothing to check. */
export function onlyKeys(value: Fields, known: readonly string[], where: string): void {
  const unknown = Object.keys(value).find(key => !known.includes(key));
  if (unknown !== undefined) throw new Error(`the harness does not know "${unknown}" in ${where}`);
}
export const LABELS = ['name', 'description', 'features', 'action', 'protocolVersion'];
