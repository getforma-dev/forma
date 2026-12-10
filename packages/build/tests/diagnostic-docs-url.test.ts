/**
 * FORMA-383 (F3): each build diagnostic carries a versioned documentation URL,
 * `https://getforma.dev/docs/<major.minor>/diagnostics/#<code lowercased>`,
 * under @getforma/build's own version, by the same rule as the diagnostics
 * JSON's `docs_url` (scripts/diagnostics-json.mjs).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { DiagnosticsCollector, DIAGNOSTICS_DOCS_URL, diagnosticDocsUrl } from '../src/diagnostics.js';
// @ts-expect-error -- a plain .mjs script without type declarations
import { buildDiagnostics } from '../../../scripts/diagnostics-json.mjs';

const ROOT = resolve(__dirname, '../../..');
const version: string = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')).version;
const minor = version.split('.').slice(0, 2).join('.');

describe('diagnostic documentation URLs (FORMA-383, F3)', () => {
  it("points at the diagnostics page under @getforma/build's own major.minor", () => {
    expect(DIAGNOSTICS_DOCS_URL).toBe(`https://getforma.dev/docs/${minor}/diagnostics/`);
    expect(diagnosticDocsUrl('BUILD-610')).toBe(`https://getforma.dev/docs/${minor}/diagnostics/#build-610`);
  });

  it("equals the diagnostics JSON's docs_url for every catalogue code", () => {
    const { doc } = buildDiagnostics({ root: ROOT }) as { doc: { codes: { code: string; family: string; docs_url: string }[] } };
    expect(doc.codes.filter((entry) => entry.family === 'BUILD').length).toBeGreaterThan(0);
    for (const entry of doc.codes) expect(diagnosticDocsUrl(entry.code), entry.code).toBe(entry.docs_url);
  });

  it('sets docs on every diagnostic the collector reports', () => {
    const collector = new DiagnosticsCollector(true, ['home']);
    const base = { file: 'a.tsx', line: 1, column: 1, message: 'm', why: 'w', fix: 'f' };
    collector.onDiagnostics([{ ...base, code: 'BUILD-206', strict: true }], 'home');
    collector.addBuildLevel({ ...base, code: 'BUILD-816', strict: false });
    expect(collector.all().map((d) => [d.code, d.docs])).toEqual([
      ['BUILD-816', diagnosticDocsUrl('BUILD-816')],
      ['BUILD-206', diagnosticDocsUrl('BUILD-206')],
    ]);
  });
});
