// FORMA-388 (plan step 8.8, framework change F11 part 2): every FORMA_E_*
// runtime code is documented and explained. The rule is
// scripts/diagnostics-json.mjs's runtimeCoverageProblems(), which
// packages/compiler/tests/conformance-coverage.test.ts also runs; this suite
// runs it on the three operating systems CI gives @getforma/cli.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../scripts/bundle-knowledge.mjs';
import { buildDiagnostics, openSource, runtimeCodes, runtimeCoverageProblems } from '../../../scripts/diagnostics-json.mjs';

type Row = { code: string; family: string; anchor: string; title: string; why: string; fix: string };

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
