// BB-021 (bug bash stage 1, T1.8): one cursor rule for the paged commands.
// A cursor that is not a plain decimal (blank, hex, exponent, signed, padded)
// is a usage refusal; a cursor past the end gives an empty page with an info
// line that says so and names the total, never a reversed range.

import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const CLI = ownVersion();

async function usage(argv: string[]): Promise<{ exit: number; err: string }> {
  let err = '';
  const io = { stdout: { write: () => true }, stderr: { write: (s: string) => ((err += s), true) } };
  const exit = await run(argv, { cwd: tempDir(), env: {}, reexec: false, ...io });
  return { exit, err };
}

describe('BB-021: one cursor parser', () => {
  for (const command of ['info', 'check']) {
    for (const value of ['', '0x10', '1e1', ' 7', '+3', '-1', '1.5']) {
      it(`forma ${command} --cursor ${JSON.stringify(value)} is a usage refusal`, async () => {
        const r = await usage([command, `--cursor=${value}`]);
        expect(r.exit).toBe(2);
        expect(r.err).toContain('invalid cursor');
        expect(r.err).toContain(`next: forma ${command} --help`);
      });
    }
  }

  it('forma docs refuses a hex cursor the same way', async () => {
    const r = await usage(['docs', 'routing', '--cursor', '0x10']);
    expect(r.exit).toBe(2);
    expect(r.err).toContain('invalid cursor');
  });
});

describe('BB-021: a cursor past the end', () => {
  it('info: an empty page, a past-the-end line with the total, and no reversed range', () => {
    const root = makeCheckApp(tempDir());
    const r = infoCommand.run({ cursor: 7 }, { cwd: root, cliVersion: CLI }) as { data: InfoData };
    expect(r.data.pages).toEqual([]);
    expect(r.data.pages_total).toBe(2);
    expect(r.data.info?.join('\n')).not.toMatch(/showing pages 3-2/);
    expect(r.data.info).toContainEqual(expect.stringMatching(/cursor 7 is past the end: 2 pages in all/));
  });

  it('check: an empty page under a non-zero total says it is past the end', async () => {
    const root = makeCheckApp(tempDir(), { home: "import { mount } from '@getforma/core';\n// report: BUILD-610 2 1 bad props\n" });
    const r = await checkCommand.run({ cursor: 5, noTypes: true }, { cwd: root, cliVersion: CLI });
    expect(r.data.total).toBe(1);
    expect(r.data.diagnostics).toEqual([]);
    expect(r.data.info).toContainEqual(expect.stringMatching(/cursor 5 is past the end: 1 finding in all/));
  });
});

// Round 2 (D62a and the review's wording nits).
describe('BB-021: the words of the cursor lines', () => {
  for (const command of ['info', 'check']) {
    it(`forma ${command}: a cursor too large to count is told it is too large, not "not a whole number"`, async () => {
      const r = await usage([command, '--cursor', '99999999999999999999']);
      expect(r.exit).toBe(2);
      expect(r.err).toContain('invalid cursor');
      expect(r.err).toContain('too large');
      expect(r.err).not.toContain('not a whole number');
      expect(r.err).toContain(`next: forma ${command} --help`);
    });
  }

  it('info: the past-the-end line names the command that gives the first page', () => {
    const root = makeCheckApp(tempDir());
    const r = infoCommand.run({ cursor: 7 }, { cwd: root, cliVersion: CLI }) as { data: InfoData };
    expect(r.data.info).toContainEqual('cursor 7 is past the end: 2 pages in all; run forma info for the first page');
  });

  it('check: the past-the-end line names the command that gives the first page', async () => {
    const root = makeCheckApp(tempDir(), { home: "import { mount } from '@getforma/core';\n// report: BUILD-610 2 1 bad props\n" });
    const r = await checkCommand.run({ cursor: 5, noTypes: true }, { cwd: root, cliVersion: CLI });
    expect(r.data.info).toContainEqual('cursor 5 is past the end: 1 finding in all; run forma check --no-types for the first page');
  });

  it('docs keeps its refusal for a line past the end (D62a): a line cursor is a position in one document', async () => {
    const r = await usage(['docs', 'routing', '--cursor', '999999']);
    expect(r.exit).toBe(2);
    expect(r.err).toMatch(/cursor 999999 is outside lines 1-\d+/);
  });
});

