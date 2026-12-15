// BB-092 (bug bash round 4, A.5): a program verify could not start for any
// reason but ENOENT ended the run in an internal error, exit 1 ("spawn ENOEXEC",
// "spawn cargo EACCES"), and the steps that passed were lost. Node gives some
// of these errors as an event (EACCES) and throws the others from spawn
// (ENOEXEC, ENOTDIR). A missing cargo stays the CLI-003 refusal bb-033.test.ts pins.

import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { npmCliPath } from '../../src/core/exec.js';
import type { VerifyData } from '../../src/core/render.js';
import { tempDir, write } from '../fixtures.js';
import { CLI, stackApp, stubCargo, verify, verifyEnv, WRITES_MANIFEST } from './r3-verify-app.js';
import { cargoNaming } from './r4-verify-app.js';

const POSIX = process.platform !== 'win32';

describe.skipIf(!POSIX)('BB-092: a program that cannot be started is coded, and keeps the steps that passed', () => {
  // Node throws ENOTDIR from spawn, as it throws ENOEXEC; EACCES it reports as an event.
  for (const [errno, place] of [
    ['ENOTDIR', 'Cargo.toml/app'],
    ['EACCES', 'target/app'],
  ] as const) {
    it(`the app's binary, ${errno}: VERIFY-003, the bind step failed`, async () => {
      const root = stackApp(WRITES_MANIFEST());
      write(path.join(root, 'target', 'app'), 'not a program');
      const r = await verify(root, 'full', cargoNaming(root, path.join(root, place)));
      expect(r.data.diagnostics.map((d) => [d.code, d.message])).toEqual([
        ['VERIFY-003', `the app's binary could not be started (${errno}): it was built for another platform, or this folder does not allow running programs`],
      ]);
      expect(r.data.steps).toEqual({ build: 'ok', dist: 'ok', cargo: 'ok', bind: 'failed', pages: 'skipped' });
      expect(r.exit).toBe(2);
    }, 60_000);
  }

  it('cargo that may not be run: CLI-010 with the errno, exit 3, the cargo step failed', async () => {
    const bin = stubCargo('exit 0');
    chmodSync(path.join(bin, 'cargo'), 0o644);
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', bin);
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-010']);
    expect(r.data.diagnostics[0].message).toContain('cargo could not be started (EACCES)');
    expect(r.data.steps).toEqual({ build: 'ok', dist: 'ok', cargo: 'failed' });
    expect(r.data.next.join(' ')).not.toContain('file:line');
    expect(r.exit).toBe(3);
  }, 60_000);

  it('npm that may not be run: CLI-010 with the errno, exit 3, the build step failed', async () => {
    const node = path.join(tempDir(), 'node');
    writeFileSync(node, 'x', { mode: 0o644 });
    const real = process.execPath;
    const env = { ...verifyEnv(), npm_execpath: npmCliPath(process.env) ?? '' };
    expect(env.npm_execpath).not.toBe('');
    process.execPath = node;
    try {
      const r = (await verifyCommand.run({ level: 'full' }, { cwd: stackApp(''), cliVersion: CLI, env })) as { exit: number; data: VerifyData };
      expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-010']);
      expect(r.data.diagnostics[0].message).toContain('npm could not be started (EACCES)');
      expect(r.data.steps).toEqual({ build: 'failed' });
      expect(r.exit).toBe(3);
    } finally {
      process.execPath = real;
    }
  }, 60_000);
});
