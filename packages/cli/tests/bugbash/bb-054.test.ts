// BB-054 (bug bash stage 1 round 2, T2.12): `forma explain CHECK-001` was
// "unknown code", next `forma explain BUILD-101`, although forma check emits
// CHECK-001 (an SSR entry that could not be compiled) and D50 says the CLI's
// own CHECK codes are explained. Its text lived in a fourth table explain did
// not read. Every code the CLI's source names is explained, and an unknown
// code with an own prefix is sent to the nearest own code, not a BUILD code.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { EXPLAIN_MAX_CHARS, explainOwnCode, explainText, ownCodes } from '../../src/commands/explain.js';
import { CLI_CATALOGUE } from '../../src/core/compiler.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { tempDir } from '../fixtures.js';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));
const bundle = loadBundle('3.2.0');

async function door(args: string[]) {
  let out = '';
  let err = '';
  const exit = await run(args, { cwd: tempDir(), reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
}

describe('BB-054: forma explain answers CHECK-001', () => {
  it('through the door, as text and as JSON, exit 0', async () => {
    const text = await door(['explain', 'CHECK-001']);
    expect(text.exit).toBe(0);
    expect(text.out.startsWith('CHECK-001 (CHECK): An SSR entry could not be compiled')).toBe(true);
    const json = await door(['explain', 'check-001', '--json']);
    expect(json.exit).toBe(0);
    expect(JSON.parse(json.out)).toMatchObject({ schema: 'forma-explain/1', code: 'CHECK-001', family: 'CHECK', title: CLI_CATALOGUE['CHECK-001'].title, fix: CLI_CATALOGUE['CHECK-001'].fix });
  });

  it('says how forma check reports it (an error, exit 2), within the answer cap', () => {
    const data = explainOwnCode(bundle, 'CHECK-001')!;
    expect(data.why.startsWith(CLI_CATALOGUE['CHECK-001'].why)).toBe(true);
    expect(data.why).toContain('error (exit 2)');
    expect(data.doc).toEqual({ see: 'forma explain CHECK-001', path: null, lines: null });
    expect(Math.max(JSON.stringify(data).length, explainText(data).length)).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
  });

  it('closure: every CLI-, CHECK- and VERIFY- code the source names in quotes is one explain answers', () => {
    const own = new Set(ownCodes());
    const named = new Map<string, string>();
    for (const file of sourceFiles(SRC)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/['"`]((?:CLI|CHECK|VERIFY)-\d{3})['"`]/g)) named.set(m[1], path.relative(SRC, file));
    }
    expect(named.size).toBeGreaterThanOrEqual(28);
    const missing = [...named].filter(([code]) => !own.has(code)).map(([code, file]) => `${code} (${file})`);
    expect(missing).toEqual([]);
    for (const code of named.keys()) expect(explainOwnCode(bundle, code), code).not.toBeNull();
  });

  it('an unknown code with an own prefix is sent to the nearest own code of that family', async () => {
    for (const [wanted, next] of [
      ['CHECK-002', 'forma explain CHECK-001'],
      ['CHECK-199', 'forma explain CHECK-103'],
      ['CLI-099', 'forma explain CLI-020'],
      ['VERIFY-009', 'forma explain VERIFY-005'],
    ]) {
      const r = await door(['explain', wanted, '--json']);
      expect(r.exit, wanted).toBe(2);
      expect(JSON.parse(r.out), wanted).toMatchObject({ ok: false, kind: 'usage', code: null, next: [next] });
    }
    // A code of the bundle's families keeps its nearest bundle code.
    const build = await door(['explain', 'BUILD-999', '--json']);
    expect((JSON.parse(build.out) as { next: string[] }).next[0]).toMatch(/^forma explain BUILD-\d{3}$/);
  });
});
