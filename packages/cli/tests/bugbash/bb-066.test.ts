// BB-066 (bug bash round 3, T4.6): verify worded every lock cargo waited for
// as "the target lock, which another process holds (an editor, another
// build)". While another cargo held the package cache (any cargo build on the
// machine), that line was a false statement about this app, and verify went
// to stop process groups for a lock no earlier verify could hold.
//
// cargo's whole line is matched ("    Blocking waiting for file lock on
// <what>") and the info line is worded by the lock cargo names. Only the
// build directory and the artifact directory are this app's target.

import { describe, expect, it } from 'vitest';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const POSIX = process.platform !== 'win32';
const TARGET_LINE = 'cargo is waiting for the target lock, which another process holds (an editor, another build)';

/** verify full with a cargo that prints `lines` on stderr and then fails as rustc does; the info lines about a lock. */
async function lockInfo(lines: string[]): Promise<string[]> {
  const says = lines.map((l) => `echo '${l}' >&2`).join('\n');
  const r = await verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`${says}\necho 'error: could not compile \`app\`' >&2\nexit 101`));
  expect(r.data.steps.cargo).toBe('failed');
  return r.data.info.filter((l) => l.includes('lock'));
}

describe.skipIf(!POSIX)('BB-066: a lock wait is worded by the lock cargo names', () => {
  it('the package cache is not the target lock', async () => {
    expect(await lockInfo(['    Blocking waiting for file lock on package cache'])).toEqual([
      'cargo waited for its package cache lock, which another cargo process holds',
    ]);
  }, 60_000);

  it('any other lock is named as cargo names it', async () => {
    expect(await lockInfo(['    Blocking waiting for file lock on registry index'])).toEqual([
      'cargo waited for its registry index lock, which another cargo process holds',
    ]);
  }, 60_000);

  for (const what of ['build directory', 'artifact directory']) {
    it(`the ${what} is this app's target, worded as before`, async () => {
      expect(await lockInfo([`    Blocking waiting for file lock on ${what}`])).toEqual([TARGET_LINE]);
    }, 60_000);
  }

  it('a wait for the package cache and then for the target gives one line each', async () => {
    expect(
      await lockInfo(['    Blocking waiting for file lock on package cache', '    Blocking waiting for file lock on build directory', '    Blocking waiting for file lock on artifact directory']),
    ).toEqual(['cargo waited for its package cache lock, which another cargo process holds', TARGET_LINE]);
  }, 60_000);

  it("the words inside another line (a warning, a build script's output) are no lock wait", async () => {
    expect(await lockInfo(['warning: app@0.1.0: note: Blocking waiting for file lock on build directory', '  Blocking waiting for file lock'])).toEqual([]);
  }, 60_000);
});
