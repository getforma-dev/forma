// forma explain for the CLI's own codes (D50): CLI-001 to CLI-019 and CLI-021 from
// codes.ts, CHECK-101 to CHECK-103 from the lint catalogue, VERIFY-001 to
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
import { makeStack, tempDir } from './fixtures.js';

const bundle = loadBundle('3.2.0');
const EXPECTED = [
  ...Array.from({ length: 19 }, (_, i) => `CLI-${String(i + 1).padStart(3, '0')}`),
  // D65(b). CLI-020 stays unassigned: the test of undefined codes below uses it.
  'CLI-021',
  // BB-054: the compiler layer's own code, which forma check emits (D43, D50).
  'CHECK-001',
  'CHECK-101',
  'CHECK-102',
  'CHECK-103',
  'VERIFY-001',
  'VERIFY-002',
  'VERIFY-003',
  'VERIFY-004',
  'VERIFY-005',
];

async function door(args: string[], cwd = tempDir()) {
  let out = '';
  let err = '';
  const exit = await run(args, { cwd, reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

describe('explain: the CLI\'s own codes (D50)', () => {
  for (const [state, installed, refusal] of [
    ['before install', {}, 'CLI-003'],
    ['during a version mismatch', { core: '3.1.0', build: '3.2.0' }, 'CLI-001'],
  ] as const) {
    it(`explains its own diagnostics ${state} and preserves the runtime knowledge gate`, async () => {
      const root = makeStack(tempDir(), installed);
      for (const code of ['cli-001', 'CLI-003', 'CHECK-001', 'VERIFY-004']) {
        const answer = await door(['explain', code, '--json'], root);
        expect(answer.exit).toBe(0);
        expect(JSON.parse(answer.out)).toMatchObject({ schema: 'forma-explain/1', code: code.toUpperCase() });
      }
      const runtime = await door(['explain', 'BUILD-610', '--json'], root);
      expect(runtime.exit).toBe(3);
      expect(JSON.parse(runtime.out).code).toBe(refusal);
    });
  }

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

  it('explains CLI-002 for a path that cannot be resolved', () => {
    expect(explainOwnCode(bundle, 'CLI-002')?.title).toContain('not resolvable');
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
    for (const code of ['CHECK-101', 'CHECK-102', 'CHECK-103']) {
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

  it('gives CLI-015 the line for a TypeScript-only app beside the launch line, which is no use there (#317)', () => {
    const { fix } = explainOwnCode(bundle, 'CLI-015')!;
    expect(fix).toContain('For a TypeScript-only app, run npx --offline --no-install @getforma/cli check in your shell');
    expect(fix.endsWith(`The refusal's next line: ${CODES['CLI-015'].next}`)).toBe(true);
  });

  it('answers CLI-019 with D62(c)\'s meaning: permission denied on a read or a write, exit 3', async () => {
    const data = explainOwnCode(bundle, 'CLI-019')!;
    expect(data).toMatchObject({ code: 'CLI-019', family: 'CLI', title: 'Permission denied (cannot read or write here)' });
    expect(data.title).toBe(CODES['CLI-019'].meaning);
    // Reads as well as writes (D62c), each with the command that meets it.
    for (const part of ['EACCES, EPERM, or EROFS', 'forma new', 'forma agents', 'forma verify', 'target/forma-cli/', 'Reads:', 'AGENTS.md without read permission', 'forma check --log', 'exit 3']) {
      expect(data.why, part).toContain(part);
    }
    expect(data.fix).toContain("The refusal's next line: Fix the permissions on that path, or pick another path");
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    expect(explainText(data).length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    const json = await door(['explain', 'cli-019', '--json']);
    expect(json.exit).toBe(0);
    expect(json.out.length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    expect(JSON.parse(json.out)).toMatchObject({ schema: 'forma-explain/1', code: 'CLI-019', doc: { see: 'forma explain CLI-019', path: null, lines: null } });
    const text = await door(['explain', 'CLI-019']);
    expect(text.exit).toBe(0);
    expect(text.out.length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    expect(text.out).toContain('CLI-019 (CLI): Permission denied (cannot read or write here)');
  });

  it('explains CHECK-103 for both a syntax error and a dynamic configuration', async () => {
    const data = explainOwnCode(bundle, 'CHECK-103')!;
    expect(data).toMatchObject({ code: 'CHECK-103', family: 'CHECK', title: LINT_CATALOGUE['CHECK-103'].title, fix: LINT_CATALOGUE['CHECK-103'].fix });
    expect(data.why).toContain('could not find those pages statically');
    expect(data.why).toContain('forma check lists it as a note (exit 0, D45).');
    expect(data.why).toContain('error (exit 2)');
    expect(data.fix).toContain('forma verify build');
    expect(JSON.stringify(data).length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    expect(explainText(data).length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    const json = await door(['explain', 'check-103', '--json']);
    expect(json.exit).toBe(0);
    expect(json.out.length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    expect(JSON.parse(json.out)).toMatchObject({ schema: 'forma-explain/1', code: 'CHECK-103', family: 'CHECK', doc: { see: 'forma explain CHECK-103', path: null, lines: null } });
    const text = await door(['explain', 'CHECK-103']);
    expect(text.exit).toBe(0);
    expect(text.out.length).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
    expect(text.out).toContain('CHECK-103 (CHECK): Pages not found without running build.ts');
  });

  it('still refuses codes nobody defines, such as CLI-020 and CHECK-201', () => {
    for (const code of ['CLI-020', 'CHECK-104', 'CHECK-201', 'VERIFY-006']) {
      expect(explainOwnCode(bundle, code), code).toBeNull();
      expect(() => explainCode(bundle, code), code).toThrow(UsageError);
    }
  });
});
