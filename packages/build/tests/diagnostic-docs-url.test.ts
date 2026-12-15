/**
 * FORMA-383 (F3): each build diagnostic carries a versioned documentation URL,
 * `https://getforma.dev/docs/<major.minor>/diagnostics/#<code lowercased>`,
 * under @getforma/build's own version, by the same rule as the diagnostics
 * JSON's `docs_url` (scripts/diagnostics-json.mjs).
 */
import type { Metafile } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { duplicateCoreDiagnostic } from '../src/core-instances.js';
import { CATALOGUE_URL, DiagnosticsCollector, DIAGNOSTICS_DOCS_URL, diagnosticDocsUrl, strictFailure } from '../src/diagnostics.js';
import { refusal } from '../src/preview-frame.js';
import type { BuildDiagnostic } from '../src/types.js';
import { build } from './helpers/named-build';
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

describe('the refusals link both catalogues (FORMA-383, D47)', () => {
  const diagnostic: BuildDiagnostic = {
    code: 'BUILD-206', severity: 'error', page: 'home', file: 'a.tsx', line: 1, column: 1,
    message: 'm', why: 'w', fix: 'f', docs: diagnosticDocsUrl('BUILD-206'),
  };

  it('the strict refusal carries the versioned diagnostics page beside the old catalogue link', () => {
    const error = strictFailure([diagnostic]);
    expect(error.message).toContain(`\nEach code, with its fix: ${CATALOGUE_URL}`);
    expect(error.message).toContain(`\nEach code's page for this release: ${DIAGNOSTICS_DOCS_URL}`);
    expect(DIAGNOSTICS_DOCS_URL).toBe(`https://getforma.dev/docs/${minor}/diagnostics/`);
  });

  it.each(['BUILD-805', 'BUILD-806', 'BUILD-807'] as const)('the preview-frame refusal %s carries both links and its docs', (code) => {
    const error = refusal(code, 'm', { file: 'f.js' });
    expect(error.message).toContain(`Each code, with its fix: ${CATALOGUE_URL}`);
    expect(error.message).toContain(`Each code's page for this release: ${DIAGNOSTICS_DOCS_URL}`);
    expect(error.diagnostics[0]!.docs).toBe(diagnosticDocsUrl(code));
  });
});

describe('diagnostics built outside the collector carry docs (FORMA-383)', () => {
  const scratch: string[] = [];
  afterEach(() => { for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true }); });

  it('BUILD-808: a "use server" refusal reports docs in error.diagnostics', async () => {
    const root = mkdtempSync(join(tmpdir(), 'forma-docs-808-')); scratch.push(root);
    const entry = join(root, 'app.ts'), outputDir = join(root, 'dist');
    writeFileSync(entry, '"use server"; export const secret = "private";'); mkdirSync(outputDir);
    const error = await build({ entryPoints: [{ entry, outfile: 'app.js' }], outputDir, routes: { '/': { js: ['app'], css: [] } } })
      .then(() => undefined, (e: unknown) => e as Error & { diagnostics?: BuildDiagnostic[] });
    expect(error?.diagnostics?.map((d) => [d.code, d.docs])).toEqual([['BUILD-808', diagnosticDocsUrl('BUILD-808')]]);
  }, 30_000);

  it('BUILD-816: the duplicate-core warning carries docs', () => {
    const root = mkdtempSync(join(tmpdir(), 'forma-docs-816-')); scratch.push(root);
    const inputs: Record<string, { bytesInOutput: number }> = {};
    for (const name of ['one', 'two']) {
      mkdirSync(join(root, name));
      writeFileSync(join(root, name, 'package.json'), JSON.stringify({ name: '@getforma/core', version: '3.2.0' }));
      writeFileSync(join(root, name, 'index.js'), 'export {};');
      inputs[join(root, name, 'index.js')] = { bytesInOutput: 1 };
    }
    const graph = { inputs: {}, outputs: { 'app.js': { inputs, entryPoint: 'app.ts', bytes: 2, imports: [], exports: [] } } } as unknown as Metafile;
    const warning = duplicateCoreDiagnostic([graph]);
    expect(warning?.code).toBe('BUILD-816');
    expect(warning?.docs).toBe(diagnosticDocsUrl('BUILD-816'));
  });
});

describe('the docs version source (FORMA-383)', () => {
  // diagnosticDocsUrl reads major.minor from packages/build/package.json and
  // scripts/diagnostics-json.mjs reads it from packages/compiler/package.json.
  // They agree because both packages ship in the coordinated release set:
  // `node scripts/release-set.mjs version X.Y.Z` (docs/RELEASING.md) gives all
  // eight manifests one version. If this fails, that guarantee broke, and the
  // build's docs links and the diagnostics JSON's docs_url point at different pages.
  it('@getforma/build and @getforma/compiler share major.minor', () => {
    const compiler: string = JSON.parse(readFileSync(resolve(ROOT, 'packages/compiler/package.json'), 'utf8')).version;
    expect(compiler.split('.').slice(0, 2).join('.')).toBe(minor);
  });
});
