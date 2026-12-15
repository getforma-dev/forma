// BB-143 (bug bash round 5): the headline of a cut answer counted all findings
// beside the errors among those shown: '26 findings, 21 errors', all errors.

import { describe, expect, it } from 'vitest';
import { renderVerify, verifyText, type RawVerifyDiagnostic } from '../../src/core/render.js';

const finding = (severity: 'error' | 'warning', n: number): RawVerifyDiagnostic => ({ layer: 'rust', code: 'VERIFY-002', severity, file: 'src/main.rs', line: n, column: 1, message: `E0560 no field ${n}` });
const some = (severity: 'error' | 'warning', n: number) => Array.from({ length: n }, (_, i) => finding(severity, i + 1));

function headline(diagnostics: RawVerifyDiagnostic[]): { line: string; shown: number } {
  const data = renderVerify({
    level: 'full',
    done: false,
    next: [],
    dist_mode: 'ssr',
    stale: false,
    versions: {} as never,
    steps: { build: 'ok', dist: 'ok', cargo: 'failed' },
    info: [],
    diagnostics,
    ctx: { root: '/work/app' },
    catalogue: () => null,
  });
  return { line: verifyText(data).split('\n')[1], shown: data.diagnostics.length };
}

describe('BB-143: the headline counts errors over all findings', () => {
  it('in an answer that was cut', () => {
    const cut = headline(some('error', 60));
    expect(cut.shown).toBeLessThan(60);
    expect(cut.line).toBe('forma verify full: 60 findings, 60 errors');
    expect(headline([...some('warning', 20), ...some('error', 50)]).line).toBe('forma verify full: 70 findings, 50 errors');
  });

  it('and in one that was not', () => {
    expect(headline([...some('warning', 2), ...some('error', 1)]).line).toBe('forma verify full: 3 findings, 1 error');
  });
});
