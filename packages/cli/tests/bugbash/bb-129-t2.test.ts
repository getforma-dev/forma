// BB-129 (bug bash round 6, T2): check's next line said "Fix each finding at
// its file:line" where no error had one: a log's finding with no place, an
// entry that names no file (BB-126).

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { CHECK_NEXT } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const NO_PLACE = 'Fix each finding, then run forma check again';
const LOAD = 'route /about: IR file about.87b21233.ir: LOAD-102 bad signature\n';

/** The codes of the check of an app, and the next line that says what to fix. */
async function check(root: string, log?: string) {
  if (log !== undefined) write(path.join(root, 'server.log'), log);
  const { data } = await checkCommand.run({ noTypes: true, ...(log !== undefined && { log: 'server.log' }) }, { cwd: root, cliVersion: ownVersion() });
  return [data.diagnostics.map((d) => `${d.severity} ${d.code}`), data.next[0]];
}

describe("BB-129: check's next line gives a file:line only where a finding has one", () => {
  it('a log finding with no place', async () => {
    expect(await check(makeCheckApp(tempDir()), LOAD)).toEqual([['error LOAD-102'], NO_PLACE]);
  });

  it('a finding with a file and no line', async () => {
    expect(await check(makeCheckApp(tempDir(), {}, BUILD_TS.replace('src/about/', 'src/abuot/')))).toEqual([['error CHECK-001'], NO_PLACE]);
  });

  it('the place of a note is not one of the error', async () => {
    const [codes, next] = await check(makeCheckApp(tempDir(), { home: '// note: BUILD-205 2 1 advisory only\n' }), LOAD);
    expect([...codes].sort()).toEqual(['error LOAD-102', 'note BUILD-205']);
    expect(next).toBe(NO_PLACE);
  });

  it('guard: one error with a place keeps the line as it was', async () => {
    const [codes, next] = await check(makeCheckApp(tempDir(), { home: '// report: BUILD-501 1 3 boom\n' }), LOAD);
    expect(codes).toHaveLength(2);
    expect(next).toBe(CHECK_NEXT.fixThenRecheck);
  });
});
