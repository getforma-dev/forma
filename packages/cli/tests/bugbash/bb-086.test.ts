// BB-086 (bug bash round 3, T4.9): forma verify puts rustc's code first in a
// VERIFY-002 message, and the AGENTS.md block says to run forma explain on a
// code. forma explain E0560 answered "next: forma explain BUILD-601", the
// Forma code with the nearest number. A rustc code (E and four digits) is a
// foreign code, as a TypeScript code is (D50): a usage refusal (D52: code
// null, exit 2) that names rustc, whose next line is rustc's own explain.

import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { explainCode, explainOwnCode } from '../../src/commands/explain.js';
import { UsageError } from '../../src/core/codes.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { tempDir } from '../fixtures.js';

const bundle = loadBundle('3.2.0');

async function door(args: string[]) {
  let out = '';
  let err = '';
  const exit = await run(args, { cwd: tempDir(), reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

function usageOf(wanted: string): UsageError {
  try {
    explainCode(bundle, wanted);
  } catch (err) {
    if (err instanceof UsageError) return err;
    throw err;
  }
  throw new Error('expected a usage refusal');
}

describe('BB-086: explain on a rustc code', () => {
  it('through the door: exit 2, names rustc, and the one next line is rustc --explain <code>', async () => {
    const text = await door(['explain', 'E0560']);
    expect(text.exit).toBe(2);
    expect(text.err).toContain('E0560 is a rustc code, not a Forma code');
    expect(text.err.split('\n').filter((l) => l.startsWith('next:'))).toEqual(['next: rustc --explain E0560']);
    expect(text.err).not.toMatch(/BUILD-\d/);

    const json = await door(['explain', 'E0560', '--json']);
    expect(json.exit).toBe(2);
    const body = JSON.parse(json.out);
    expect(body).toMatchObject({ ok: false, code: null, next: ['rustc --explain E0560'] });
    expect(body.message).toContain('rustc code');
    expect(JSON.stringify(body)).not.toMatch(/BUILD-\d/);
  });

  it('any E and four digits, in any case, trimmed; the next line holds the code as looked up', () => {
    for (const [wanted, code] of [['E0560', 'E0560'], ['e0308', 'E0308'], ['  E0599 ', 'E0599'], ['E0001', 'E0001']] as const) {
      const err = usageOf(wanted);
      expect(err.message, wanted).toBe(`${code} is a rustc code, not a Forma code: forma explain has no entry for it`);
      expect(err.next, wanted).toEqual([`rustc --explain ${code}`]);
      expect(explainOwnCode(bundle, wanted)).toBeNull();
    }
  });

  it('another unknown word keeps the nearest-code rule: npm\'s error words and near misses are not rustc codes', () => {
    for (const wanted of ['EUSAGE', 'E404', 'E056', 'E05600', 'E0560X', 'XE0560', 'E-0560', 'NOPE']) {
      const err = usageOf(wanted);
      expect(err.message, wanted).toContain('unknown code');
      expect(err.next.length, wanted).toBe(1);
      expect(err.next[0], wanted).toMatch(/^forma explain [A-Z]/);
    }
  });
});
