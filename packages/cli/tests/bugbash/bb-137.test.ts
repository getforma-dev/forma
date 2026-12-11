// BB-137 (bug bash round 5, C.3): CHECK-101's fix said that a one-time read
// may be assigned to a local first. On a server-rendered page the compiler
// refuses that local when the signal starts from a literal (BUILD-102 and
// BUILD-610). The fix offers the forms it takes wherever the finding appears:
// read the signal in a function; drop a setter that nothing calls; for a
// one-time read, render the value the signal starts from.

import { describe, expect, it } from 'vitest';
import { analyzeFile, LINT_CATALOGUE } from '../../src/core/lint.js';

const FIX = LINT_CATALOGUE['CHECK-101'].fix;

/** The places of CHECK-101 in a component of these two lines. */
const found = (signal: string, jsx: string) =>
  analyzeFile(`import { createSignal } from '@getforma/core';\nexport function Page(props: { count: number }) {\n  ${signal}\n  return <p>${jsx}</p>;\n}\n`, '/app/page.tsx').findings.length;

describe("BB-137: CHECK-101's fix offers only forms that pass", () => {
  it('does not offer a local that holds what the getter gave', () => {
    expect(FIX).not.toMatch(/\blocal\b|const initial/);
  });

  it('offers the read in a function, the setter dropped, and the value the signal starts from', () => {
    expect(FIX).toContain('{() => count()}');
    expect(FIX).toContain('const [count] = createSignal(0)');
    expect(FIX).toContain('render the value the signal starts from');
  });

  it('each of them clears the finding', () => {
    const kept = 'const [count, setCount] = createSignal(0);';
    expect(found(kept, '{count()}')).toBe(1);
    expect(found(kept, '{() => count()}')).toBe(0);
    expect(found('const [count] = createSignal(0);', '{count()}')).toBe(0);
    expect(found(kept, '{0}')).toBe(0);
    expect(found(kept.replace('(0)', '(props.count)'), '{props.count}')).toBe(0);
  });
});
