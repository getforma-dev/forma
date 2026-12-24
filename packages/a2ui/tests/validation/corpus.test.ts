// The verdicts that this engine and the Rust validator share. The corpus is described in its README.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { FORMA_VALIDATION, MessageProcessor, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type A2uiReport } from '../../src/engine.js';
import { catalogFromDocument } from '../../src/testing.js';

interface Refusal { code: string; path?: string }
interface Case { name: string; messages: unknown[]; forma: (Refusal | null)[]; permissive: (Refusal | null)[]; strict: (Refusal | null)[]; complete?: string[] }

const ROOT = resolve(__dirname, '../../../..');
const FOLDER = resolve(ROOT, 'spec/agent-ui/corpus/validation');
const read = (path: string): unknown => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8'));
/** The cases of every file that has some, each with the catalogs of its file. */
const cases = readdirSync(FOLDER).filter(file => file.endsWith('.json')).flatMap(file => {
  const { catalogs: documents = {}, cases = [] } = read(resolve(FOLDER, file)) as { catalogs?: Record<string, unknown>; cases?: Case[] };
  const catalogs = Object.values(documents).map(document => catalogFromDocument(typeof document === 'string' ? read(document) : document));
  return cases.map(entry => ({ ...entry, name: `${file}: ${entry.name}`, catalogs }));
});
const PRESETS = { forma: FORMA_VALIDATION, permissive: PERMISSIVE_VALIDATION, strict: STRICT_VALIDATION };

it.each(cases.map(entry => [entry.name, entry] as const))('%s gets the verdict of the corpus', (_name, { messages, complete, catalogs, ...expected }) => {
  for (const [name, validation] of Object.entries(PRESETS) as [keyof typeof PRESETS, typeof FORMA_VALIDATION][]) {
    const processor = new MessageProcessor({ catalogs, validation });
    const reports: A2uiReport[] = [];
    processor.onReport(report => { if (report.level === 'error') reports.push(report); });
    const verdicts = messages.map((message, index) => {
      reports.length = 0;
      processor.processMessages(message);
      expect(reports.length, `${name}, message ${index}`).toBeLessThan(2);
      const [report] = reports;
      // A verdict without a path leaves the place open.
      return report === undefined ? null : { code: report.code, ...(expected[name][index]?.path !== undefined && { path: report.path }) };
    });
    expect(verdicts, name).toEqual(expected[name]);
    if (name !== 'forma' || complete === undefined) continue;
    reports.length = 0;
    processor.complete();
    expect(reports.map(({ code, componentId }) => [code, componentId])).toEqual(complete.map(id => ['INTEGRITY_ERROR', id]));
  }
});

it('the corpus holds every code and both answers for every preset', () => {
  const refused = cases.flatMap(({ forma, permissive, strict }) => [...forma, ...permissive, ...strict]).flatMap(verdict => (verdict === null ? [] : [verdict.code]));
  expect([...new Set(refused)].sort()).toEqual(['CATALOG_NOT_FOUND', 'DATA_ERROR', 'INTEGRITY_ERROR', 'INVALID_RESERVED_KEY', 'RECURSION_LIMIT_EXCEEDED', 'UNALLOWED_CHILD', 'UNALLOWED_PARENT', 'VALIDATION_FAILED']);
  expect(new Set(cases.map(({ name }) => name)).size).toBe(cases.length);
});
