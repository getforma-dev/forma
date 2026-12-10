// BB-049 (bug bash stage 1 round 2, RS.5 and T2.16): a flag-value refusal
// stays true to what was passed and is in the CLI's own words. A padded
// cursor was echoed without its padding ("invalid cursor: 2 is not a whole
// number"), and a value the schema refused was told in the schema library's
// words ("Too small: expected number to be >=1").

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
import { parseNumberFlag } from '../../src/core/number-flag.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';

/** The schema library's phrasing: none of it may reach a door. */
const LIBRARY_WORDS = /Too small|Too big|Invalid input|Invalid option|expected (string|number|boolean|int|one of)|received|>=|<=/;

function flagError(value: string): string {
  try {
    parseNumberFlag('info', 'cursor', value);
  } catch (err) {
    if (err instanceof UsageError) return err.message;
    throw err;
  }
  throw new Error(`"${value}" was read as a number`);
}

async function runIn(cwd: string, argv: string[]) {
  let out = '';
  let err = '';
  const io = { stdout: { write: (s: string) => ((out += s), true) }, stderr: { write: (s: string) => ((err += s), true) } };
  const exit = await run(argv, { cwd, env: {}, reexec: false, ...io });
  return { exit, out, err };
}

describe('BB-049: a padded number flag is echoed with its padding', () => {
  for (const [value, echo] of [
    [' 2', '" 2"'],
    ['3 ', '"3 "'],
    ['  4  ', '"  4  "'],
    ['5\t', '"5 "'],
  ]) {
    it(`${JSON.stringify(value)} is shown as ${echo} and told it has spaces around it`, () => {
      const message = flagError(value);
      expect(message).toBe(`invalid cursor: ${echo} has spaces around the number; pass plain digits`);
      expect(message).not.toMatch(/: \d+ is not a whole number/);
    });
  }

  it('other values keep their reason, and the value is always one JSON string', () => {
    expect(flagError('0x10')).toBe('invalid cursor: "0x10" is not a whole number (0, 1, 2 ...)');
    expect(flagError('1 2')).toBe('invalid cursor: "1 2" is not a whole number (0, 1, 2 ...)');
    expect(flagError('')).toBe('invalid cursor: "" is not a whole number (0, 1, 2 ...)');
    expect(flagError(' ')).toBe('invalid cursor: " " is not a whole number (0, 1, 2 ...)');
    expect(flagError('99999999999999999999')).toContain('"99999999999999999999" is too large');
    expect(flagError('$(id) `id`')).not.toMatch(/\$\(|`/);
  });

  for (const command of ['info', 'check']) {
    it(`forma ${command} --cursor " 2": the refusal names the padded value`, async () => {
      const r = await runIn(makeStack(tempDir()), [command, '--cursor', ' 2']);
      expect(r.exit).toBe(2);
      expect(r.err).toContain('forma: invalid cursor: " 2" has spaces around the number; pass plain digits');
      expect(r.err).toContain(`next: forma ${command} --help`);
      // A run of spaces reaches the door as given: the door does not fold the message.
      const wide = await runIn(makeStack(tempDir()), [command, '--cursor', '  4  ', '--json']);
      expect(JSON.parse(wide.out).message).toBe('invalid cursor: "  4  " has spaces around the number; pass plain digits');
    });
  }
});

describe("BB-049: a flag value the schema refuses is told in the CLI's own words", () => {
  const cases: Array<[string[], string]> = [
    [['docs', 'routing', '--cursor', '0'], 'invalid cursor: it must be 1 or more'],
    [['docs', '--search', 'a'], 'invalid search: it must be at least 2 characters'],
    [['docs', 'x'.repeat(201)], 'invalid target: it must be at most 200 characters'],
    [['check', '--log='], 'invalid log: it must not be empty'],
    [['check', `--log=${'x'.repeat(4097)}`], 'invalid log: it must be at most 4096 characters'],
    [['verify', 'bogus'], 'invalid level: it must be one of: build, full'],
    [['verify', 'build', '--timeout', '0'], 'invalid timeout: it must be 1 or more'],
    [['verify', 'build', '--timeout', '3601'], 'invalid timeout: it must be 3600 or less'],
    [['new', 'app', '--template', 'bogus'], 'invalid template: it must be one of: minimal, native-router, dashboard'],
    [['new', 'x'.repeat(201), '--template', 'minimal'], 'invalid name: it must be at most 200 characters'],
  ];
  for (const [argv, message] of cases) {
    it(`forma ${argv.map((a) => (a.length > 30 ? `${a.slice(0, 12)}...` : a)).join(' ')}`, async () => {
      const cwd = tempDir();
      const text = await runIn(cwd, argv);
      expect(text.exit).toBe(2);
      expect(text.err.split('\n')[0]).toBe(`forma: ${message}`);
      expect(text.err).not.toMatch(LIBRARY_WORDS);
      const json = await runIn(cwd, [...argv, '--json']);
      expect(JSON.parse(json.out)).toMatchObject({ schema: 'forma-refusal/1', ok: false, code: null, kind: 'usage', message });
    });
  }
});

describe('BB-049: the class, an echo that stays true to a padded value', () => {
  it("check --log ' server.log' names the padded path, not the file beside it", async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'server.log'), 'nothing coded\n');
    const r = await runIn(root, ['check', '--no-types', '--log', ' server.log']);
    expect(r.exit).toBe(2);
    expect(r.err).toContain('no log file " server.log"');
    const plain = await runIn(root, ['check', '--no-types', '--log', 'gone.log']);
    expect(plain.err).toContain('no log file gone.log');
  });

  it('docs: an unknown slug or anchor with a run of spaces is echoed as given', async () => {
    const root = makeStack(tempDir());
    const slug = await runIn(root, ['docs', 'no  such']);
    expect(slug.exit).toBe(2);
    expect(slug.err).toContain('no document "no  such"');
    const anchor = await runIn(root, ['docs', 'routing#a  b']);
    expect(anchor.exit).toBe(2);
    expect(anchor.err).toContain('no section "#a  b" in routing');
    // docs trims the target before it looks it up, so the echo is the slug it looked for.
    const padded = await runIn(root, ['docs', ' nope ']);
    expect(padded.exit).toBe(2);
    expect(padded.err).toContain('no document nope in');
  });
});
