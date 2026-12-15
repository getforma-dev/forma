// FORMA-388 (plan step 8.8, framework change F11 part 2): every FORMA_E_*
// runtime code is documented and explained. The rule is
// scripts/diagnostics-json.mjs's runtimeCoverageProblems(), which
// packages/compiler/tests/conformance-coverage.test.ts also runs; this suite
// runs it on the three operating systems CI gives @getforma/cli.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../scripts/bundle-knowledge.mjs';
import { buildDiagnostics, openSource, runtimeCodes, runtimeCoverageProblems } from '../../../scripts/diagnostics-json.mjs';
import { EXPLAIN_MAX_CHARS, explainCode, explainText } from '../src/commands/explain.js';
import { type Bundle, loadBundle } from '../src/core/knowledge.js';

type Row = { code: string; family: string; anchor: string; title: string; why: string; fix: string; example?: string };

// The first three words of each runtime code's fix: where parseRuntimeDoc()
// splits the docs text into why and fix (at the first imperative sentence after
// the first). A change to IMPERATIVE that moves a split, earlier or later,
// changes a fix's opening and fails here; change a pin only with its docs text.
const FIX_OPENINGS: Record<string, string> = {
  FORMA_E_MOUNT_SSR: 'Use declared `activateIslands({',
  FORMA_E_HYDRATE_NODE: 'Keep the server',
  FORMA_E_HYDRATE_LIST_COUNT: 'Supply the same',
  FORMA_E_HYDRATE_KEY: 'Give the client',
  FORMA_E_HYDRATE_MARKER: 'Preserve the compiler/native',
  FORMA_E_HYDRATE_STRUCTURE: 'Do not move',
  FORMA_E_HYDRATE_VALUE: 'Fix the initial',
  FORMA_E_HYDRATE_INPUT_TARGET: 'Use an eligible',
  FORMA_E_HYDRATE_INPUT_CONFLICT: 'Resolve the conflicting',
  FORMA_E_HYDRATE_EFFECT: 'Correct the throwing',
  FORMA_E_HYDRATE_REF: 'Correct the ref;',
  FORMA_E_HYDRATE_COMPONENT: 'Correct the component;',
  FORMA_E_SYNTAX: 'Fix the text',
  FORMA_E_UNSUPPORTED: 'Rewrite it with',
  FORMA_E_LIMIT: 'Split the expression,',
  FORMA_E_UNRESOLVED: 'Declare the name',
  FORMA_E_KEY_DENIED: 'Rename the field',
  FORMA_E_PROPERTY_DENIED: 'Read a property',
  FORMA_E_METHOD_DENIED: 'Use a method',
  FORMA_E_CALL_DENIED: 'Call an allowlisted',
  FORMA_E_CALL_FAILED: 'Check the arguments',
  FORMA_E_ASSIGN_DENIED: 'Assign to a',
  FORMA_E_BUDGET: 'Reduce the work:',
  FORMA_E_MOUNT_ARGS: 'Pass the arguments',
  FORMA_E_MOUNT_ORIGIN: 'Mount unreviewed markup',
  FORMA_E_MOUNT_TWICE: 'Call `update()` on',
  FORMA_E_MOUNT_GONE: 'Mount again with',
  FORMA_E_GRANT_DOM: 'Grant `dom` to',
  FORMA_E_GRANT_NAVIGATE: 'Grant `navigate` to',
  FORMA_E_GRANT_FETCH: 'Grant the path',
  FORMA_E_UNREVIEWED_LINK: 'Remove the `<link>`',
  FORMA_E_UNREVIEWED_SRCDOC: 'Remove `srcdoc` from',
  FORMA_E_UNREVIEWED_HANDLER: 'Use a `data-on:`',
  FORMA_E_UNREVIEWED_URL: 'Use an `http:`',
  FORMA_E_RAW_INNER_HTML: 'Wrap markup you',
  FORMA_E_RAW_SET_HTML: 'Pass `trustedHtml(html)` for',
  FORMA_E_RAW_TEMPLATE: 'Pass `trustedHtml(html)` for',
  FORMA_E_RAW_RECONCILE: 'Pass `trustedHtml(markup)` to',
  FORMA_E_RAW_SRCDOC: 'Pass `trustedHtml(doc)` for',
  FORMA_E_RUNTIME_SRCDOC: 'Use `h()` with',
  FORMA_E_SCRIPT_ELEMENT: 'Load code through',
  FORMA_E_COMPILED_BINDING: 'Rebuild the application',
  FORMA_E_ISLAND_STATE: 'Serve the page',
  FORMA_E_ISLAND_SCHEMA: 'Deploy the server',
  FORMA_E_ISLAND_IDENTITY: 'Serve the page,',
  FORMA_E_ISLAND_REGISTRATION: 'Pass every island',
  FORMA_E_FETCH_REQUEST: 'Check the request',
  FORMA_E_SW_INTEGRITY: 'Serve the build',
};

/** `example` cut to its first `keep` lines, then the pointer forma explain adds. */
const cutExample = (row: { example?: string; docs_url: string }, keep: number) =>
  [...row.example!.split('\n').slice(0, keep), `… the whole example: ${row.docs_url}`].join('\n');

const TAG = 'v3.2.0';
const tagPresent =
  spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${TAG}^{commit}`], { cwd: REPO_ROOT, encoding: 'utf8' }).status === 0;
// As tests/knowledge-bundle.test.ts: a local clone without the tag skips the
// tag's cases; under CI=true (which fetches the tag) they never skip.
const skipTag = !tagPresent && process.env.CI !== 'true';

/** docs/DIAGNOSTICS.md as LF, whatever the checkout's line endings. */
const docText = (): string => readFileSync(path.join(REPO_ROOT, 'docs', 'DIAGNOSTICS.md'), 'utf8').replace(/\r\n/g, '\n');

describe('FORMA_E_* runtime codes', () => {
  it('every code packages/*/src names has a docs entry, an example, an anchor and explain text', () => {
    const named = runtimeCodes(openSource(REPO_ROOT)) as Map<string, Set<string>>;
    const { doc } = buildDiagnostics({ root: REPO_ROOT }) as { doc: { codes: Row[] } };
    expect(named.size).toBeGreaterThanOrEqual(48);
    expect(runtimeCoverageProblems({ named, docText: docText(), doc })).toEqual([]);
  });

  it(`splits every runtime entry's why and fix where it did when FORMA-388 landed (${Object.keys(FIX_OPENINGS).length} codes)`, () => {
    const runtime = (buildDiagnostics({ root: REPO_ROOT }) as { doc: { codes: Row[] } }).doc.codes.filter((row) => row.family === 'FORMA_E');
    expect(Object.keys(FIX_OPENINGS)).toHaveLength(48);
    const openings = Object.fromEntries(runtime.filter((row) => row.code in FIX_OPENINGS).map((row) => [row.code, row.fix.split(' ').slice(0, 3).join(' ')]));
    expect(openings).toEqual(FIX_OPENINGS);
    for (const row of runtime) expect(row.why.trim(), row.code).not.toBe('');
  });

  it('carries every runtime code\'s documented example in the diagnostics JSON', () => {
    const named = runtimeCodes(openSource(REPO_ROOT)) as Map<string, Set<string>>;
    const runtime = (buildDiagnostics({ root: REPO_ROOT }) as { doc: { codes: Row[] } }).doc.codes.filter((row) => row.family === 'FORMA_E');
    expect(runtime.map((row) => row.code).sort()).toEqual([...named.keys()].sort());
    for (const row of runtime) {
      expect(row.example?.trim(), row.code).toBeTruthy();
      expect(row.example, row.code).not.toMatch(/\*\*|```|^#/m);
    }
    const syntax = runtime.find((row) => row.code === 'FORMA_E_SYNTAX')!;
    expect(syntax.example!.split('\n')).toEqual([
      'Input: An expression stops after an operator.',
      '<p data-text="{count +}"></p>',
      'Message:',
      '[FormaJS] expression not evaluated at column 8: count +',
      '  FORMA_E_SYNTAX: unexpected end of expression',
    ]);
    expect(runtime.find((row) => row.code === 'FORMA_E_HYDRATE_REF')!.example).toMatch(/^A `ref` callback throws after commit\. Dispatched: /);
  });

  it('forma explain shows every runtime code\'s example, whole or cut on whole lines with the pointer, within the cap', () => {
    const bundle = loadBundle('3.2.0');
    const runtime = bundle.diagnostics.codes.filter((row) => row.family === 'FORMA_E');
    expect(runtime).toHaveLength(48);
    for (const row of runtime) {
      expect(row.example?.trim(), row.code).toBeTruthy();
      const data = explainCode(bundle, row.code);
      const lines = row.example!.split('\n');
      const cuts = lines.map((_, keep) => cutExample(row, keep));
      expect([row.example, ...cuts], row.code).toContain(data.example);
      const text = explainText(data);
      expect(text, row.code).not.toContain('example: none yet');
      expect(text, row.code).toContain(`example:\n${data.example!.split('\n').map((l) => `  | ${l}`).join('\n')}`);
      expect(JSON.stringify(data).length, row.code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
      expect(text.length, row.code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    }
  });

  it('cuts an example that does not fit on whole lines and ends it with the docs pointer', () => {
    const bundle = loadBundle('3.2.0');
    const long = Array.from({ length: 40 }, (_, k) => `line ${String(k).padStart(2, '0')} ${'x'.repeat(50)}`).join('\n');
    const grown: Bundle = {
      ...bundle,
      diagnostics: { ...bundle.diagnostics, codes: bundle.diagnostics.codes.map((row) => (row.code === 'FORMA_E_SYNTAX' ? { ...row, example: long } : row)) },
    };
    const row = grown.diagnostics.codes.find((r) => r.code === 'FORMA_E_SYNTAX')!;
    const data = explainCode(grown, 'FORMA_E_SYNTAX');
    const shown = data.example!.split('\n');
    expect(shown.length).toBeGreaterThan(1);
    expect(shown.length).toBeLessThan(41);
    expect(data.example).toBe(cutExample(row, shown.length - 1));
    expect(shown.at(-1)).toBe('… the whole example: https://getforma.dev/docs/3.2/diagnostics/#forma_e_syntax');
    // The example gives way before the related codes, down to its first line.
    expect(data.related).toEqual(explainCode(bundle, 'FORMA_E_SYNTAX').related);
    expect(data.related.length).toBeGreaterThan(0);
    // As many whole lines as fit: one more would cross the cap.
    const more = { ...data, example: cutExample(row, shown.length) };
    expect(Math.max(JSON.stringify(more).length, explainText(more).length)).toBeGreaterThan(EXPLAIN_MAX_CHARS);
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    expect(explainText(data).length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
  });

  it('refuses a planted undocumented code', () => {
    const named = new Map(runtimeCodes(openSource(REPO_ROOT)) as Map<string, Set<string>>);
    named.set('FORMA_E_PLANTED_UNDOCUMENTED', new Set(['packages/core/src/planted.ts']));
    const { doc } = buildDiagnostics({ root: REPO_ROOT }) as { doc: { codes: Row[] } };
    expect(runtimeCoverageProblems({ named, docText: docText(), doc })).toEqual([
      'FORMA_E_PLANTED_UNDOCUMENTED: named in packages/core/src/planted.ts but docs/DIAGNOSTICS.md has no entry for it',
    ]);
  });
});

describe.skipIf(skipTag)(`FORMA_E_* runtime codes at ${TAG} (D49: presence from the tag, text from today's docs)`, () => {
  const atTag = () => [...(runtimeCodes(openSource(REPO_ROOT, TAG)) as Map<string, Set<string>>).keys()].sort();

  it(`diagnostics-json --ref ${TAG} gives every runtime code the tag's sources name, with today's text`, () => {
    const { doc, undocumentedRuntime } = buildDiagnostics({ root: REPO_ROOT, ref: TAG }) as { doc: { codes: Row[] }; undocumentedRuntime: string[] };
    const named = atTag();
    expect(named.length).toBe(48);
    expect(undocumentedRuntime).toEqual([]);
    const runtime = doc.codes.filter((row) => row.family === 'FORMA_E');
    expect(runtime.map((row) => row.code).sort()).toEqual(named);
    const today = (buildDiagnostics({ root: REPO_ROOT }) as { doc: { codes: Row[] } }).doc.codes;
    for (const row of runtime) expect(row, row.code).toEqual(today.find((t) => t.code === row.code));
  });

  it('forma explain resolves every runtime code from the committed 3.2.0 bundle', () => {
    const bundle = loadBundle('3.2.0');
    const named = atTag();
    expect(bundle.diagnostics.codes.filter((row) => row.family === 'FORMA_E').map((row) => row.code).sort()).toEqual(named);
    for (const code of named) {
      const data = explainCode(bundle, code);
      expect(data.code, code).toBe(code);
      expect(data.family, code).toBe('FORMA_E');
      for (const key of ['title', 'why', 'fix'] as const) expect(data[key].trim(), `${code}: ${key}`).not.toBe('');
      const row = bundle.diagnostics.codes.find((c) => c.code === code)!;
      expect(row.anchor, code).toBe(code.toLowerCase());
    }
  });
});
