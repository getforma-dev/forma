// forma explain for the CLI's own codes (D50): CLI-001 to CLI-018 from
// codes.ts, CHECK-101 and CHECK-102 from the lint catalogue, VERIFY-001 to
// VERIFY-005 from verify's constants, each in forma-explain/1's shape within
// 1,500 characters, its doc pointer the explain entry itself. A TypeScript
// code stays a usage refusal whose next line says TypeScript owns it.

import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { EXPLAIN_MAX_CHARS, explainCode, explainOwnCode, explainText, ownCodes, TS_CODE_NEXT } from '../src/commands/explain.js';
import { CODES, UsageError } from '../src/core/codes.js';
import { loadBundle } from '../src/core/knowledge.js';
import { LINT_CATALOGUE } from '../src/core/lint.js';
import { VERIFY_CATALOGUE } from '../src/core/verify-codes.js';
import { tempDir } from './fixtures.js';

const bundle = loadBundle('3.2.0');
const EXPECTED = [
  ...Array.from({ length: 18 }, (_, i) => `CLI-${String(i + 1).padStart(3, '0')}`),
  'CHECK-101',
  'CHECK-102',
  'VERIFY-001',
  'VERIFY-002',
  'VERIFY-003',
  'VERIFY-004',
  'VERIFY-005',
];

async function door(args: string[]) {
  let out = '';
  let err = '';
  const exit = await run(args, { cwd: tempDir(), reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

describe('explain: the CLI\'s own codes (D50)', () => {
  it('covers every CLI, CHECK and VERIFY code, each within 1,500 characters as JSON and as text', () => {
    expect(ownCodes().sort()).toEqual([...EXPECTED].sort());
    for (const code of EXPECTED) {
      const data = explainOwnCode(bundle, code)!;
      expect(data, code).not.toBeNull();
      expect(JSON.stringify(data).length, code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
      expect(explainText(data).length, code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
      expect(Object.keys(data)).toEqual(['done', 'next', 'schema', 'forma_version', 'knowledge', 'code', 'family', 'title', 'why', 'fix', 'examples', 'example', 'doc', 'related']);
      expect(data).toMatchObject({ done: false, schema: 'forma-explain/1', code, family: code.split('-')[0], examples: null, example: null });
      expect(data.doc).toEqual({ see: `forma explain ${code}`, path: null, lines: null });
      expect(explainText(data)).toContain(`doc: forma explain ${code}`);
      for (const f of [data.title, data.why, data.fix]) expect(f.length, code).toBeGreaterThan(0);
    }
  });

  it('gives a CLI code its meaning, exit status and next line from codes.ts', () => {
    for (const code of Object.keys(CODES) as Array<keyof typeof CODES>) {
      const data = explainOwnCode(bundle, code)!;
      expect(data.title).toBe(CODES[code].meaning);
      expect(data.why).toContain(`exit ${CODES[code].exit}`);
      if (CODES[code].next !== null) expect(data.fix).toContain(`The refusal's next line: ${CODES[code].next}`);
    }
  });

  it('gives CHECK and VERIFY codes their catalogue text', () => {
    for (const code of ['CHECK-101', 'CHECK-102']) {
      const data = explainOwnCode(bundle, code)!;
      expect([data.title, data.fix]).toEqual([LINT_CATALOGUE[code].title, LINT_CATALOGUE[code].fix]);
      expect(data.why.startsWith(LINT_CATALOGUE[code].why)).toBe(true);
    }
    expect(explainOwnCode(bundle, 'CHECK-101')!.why).toContain('error (exit 2)');
    expect(explainOwnCode(bundle, 'CHECK-102')!.why).toContain('note (exit 0');
    for (const code of EXPECTED.filter((c) => c.startsWith('VERIFY-'))) {
      const data = explainOwnCode(bundle, code)!;
      expect([data.title, data.fix]).toEqual([VERIFY_CATALOGUE[code].title, VERIFY_CATALOGUE[code].fix]);
    }
  });

  it('answers through the door, in any case', async () => {
    const json = await door(['explain', 'cli-001', '--json']);
    expect(json.exit).toBe(0);
    expect(JSON.parse(json.out)).toMatchObject({ schema: 'forma-explain/1', code: 'CLI-001', family: 'CLI', title: 'Version mismatch' });
    const text = await door(['explain', 'VERIFY-004']);
    expect(text.exit).toBe(0);
    expect(text.out).toContain('VERIFY-004 (VERIFY): A page did not answer 200');
  });

  it('keeps a TypeScript code unknown: a usage refusal whose next line says TypeScript owns it', async () => {
    expect(explainOwnCode(bundle, 'TS2322')).toBeNull();
    let err: unknown;
    try {
      explainCode(bundle, 'ts2322');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UsageError);
    expect((err as UsageError).next).toEqual([TS_CODE_NEXT]);
    const r = await door(['explain', 'TS2322', '--json']);
    expect(r.exit).toBe(2);
    expect(JSON.parse(r.out)).toMatchObject({ ok: false, code: null, next: [TS_CODE_NEXT] });
  });

  it('still refuses codes nobody defines, such as CLI-019 and CHECK-201', () => {
    for (const code of ['CLI-019', 'CHECK-201', 'VERIFY-006']) {
      expect(explainOwnCode(bundle, code), code).toBeNull();
      expect(() => explainCode(bundle, code), code).toThrow(UsageError);
    }
  });
});
