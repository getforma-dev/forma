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
import { explainCode } from '../src/commands/explain.js';
import { loadBundle } from '../src/core/knowledge.js';

type Row = { code: string; family: string; anchor: string; title: string; why: string; fix: string };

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
