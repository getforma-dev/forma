// BB-171 (bug bash round 6, D.2): npm was looked for in npm_execpath and
// beside the real path of node only. A node linked into a prefix (Homebrew)
// has its npm in that prefix: verify said npm was not found though it was on
// PATH, and gave an npx line that does not run in the app root.

import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import type { CliRefusal } from '../../src/core/codes.js';
import { npmCliPath } from '../../src/core/exec.js';
import { tempDir, write } from '../fixtures.js';
import { CLI, stackApp, tsOnlyApp, verifyEnv, WRITES_MANIFEST, type Ran } from './r3-verify-app.js';

const POSIX = process.platform !== 'win32';

/** The files that are there, and where the links among them lead. */
const disk = (files: string[], links: Record<string, string> = {}) =>
  [(p: string) => files.includes(p), (p: string) => links[p] ?? (files.includes(p) ? p : null)] as const;

describe('BB-171: npm is found where the shell finds it', () => {
  const NPM = '/brew/lib/node_modules/npm/bin/npm-cli.js';

  it('the first npm of PATH whose real path is an npm-cli.js', () => {
    const env = { PATH: '/usr/bin:/brew/bin:/other/bin' };
    expect(npmCliPath(env, '/brew/Cellar/node/24/bin/node', 'darwin', ...disk([NPM], { '/brew/bin/npm': NPM, '/other/bin/npm': '/o/npm-cli.js' }))).toBe(NPM);
  });

  it("a shim that is no npm-cli.js is passed over, and so is a PATH entry that is no absolute path", () => {
    expect(npmCliPath({ PATH: '/shims:.:' }, '/n/bin/node', 'linux', ...disk([NPM], { '/shims/npm': '/usr/bin/volta-shim', npm: NPM, './npm': NPM }))).toBeNull();
  });

  it('npm_execpath and the npm beside node come first, as they did', () => {
    const beside = '/n/lib/node_modules/npm/bin/npm-cli.js';
    const on = disk([NPM, beside, '/x/npm-cli.js'], { '/brew/bin/npm': NPM });
    expect(npmCliPath({ PATH: '/brew/bin' }, '/n/bin/node', 'linux', ...on)).toBe(beside);
    expect(npmCliPath({ PATH: '/brew/bin', npm_execpath: '/x/npm-cli.js' }, '/n/bin/node', 'linux', ...on)).toBe('/x/npm-cli.js');
  });

  it('on Windows, the npm-cli.js beside npm.cmd, however PATH is spelled', () => {
    const cli = 'D:\\tools\\node_modules\\npm\\bin\\npm-cli.js';
    for (const key of ['Path', 'PATH']) {
      expect(npmCliPath({ [key]: 'C:\\Windows;D:\\tools' }, 'C:\\node\\node.exe', 'win32', ...disk(['D:\\tools\\npm.cmd', cli]))).toBe(cli);
    }
    expect(npmCliPath({ Path: 'D:\\tools' }, 'C:\\node\\node.exe', 'win32', ...disk([cli]))).toBeNull();
  });
});

describe('BB-171: verify with a node that has no npm beside it', () => {
  const real = process.execPath;
  afterEach(() => {
    process.execPath = real;
  });

  const run = (cwd: string, level: 'build' | 'full', env: NodeJS.ProcessEnv) => verifyCommand.run({ level }, { cwd, cliVersion: CLI, env }) as Promise<Ran>;

  it.skipIf(!POSIX)('runs the npm of PATH, as this node and its arguments', async () => {
    const prefix = tempDir();
    const cellar = path.join(prefix, 'Cellar', 'bin', 'node');
    mkdirSync(path.dirname(cellar), { recursive: true });
    symlinkSync(real, cellar);
    const npm = npmCliPath(process.env, real);
    expect(npm).not.toBeNull();
    mkdirSync(path.join(prefix, 'bin'));
    symlinkSync(npm!, path.join(prefix, 'bin', 'npm'));
    process.execPath = cellar;
    const env: NodeJS.ProcessEnv = { ...verifyEnv(), PATH: [path.join(prefix, 'bin'), path.dirname(real), '/usr/bin', '/bin'].join(path.delimiter) };
    delete env.npm_execpath;
    const r = await run(stackApp(WRITES_MANIFEST()), 'build', env);
    expect(r.data.diagnostics).toEqual([]);
    expect(r.data.steps.build).toBe('ok');
    expect(r.exit).toBe(0);
  }, 60_000);

  /** The refusal of verify in `cwd` where no npm is. */
  const refusal = async (cwd: string, level: 'build' | 'full'): Promise<CliRefusal> => {
    process.execPath = path.join(tempDir(), 'bin', 'node');
    const env: NodeJS.ProcessEnv = { PATH: tempDir() };
    return run(cwd, level, env).then(
      () => expect.unreachable('verify ran'),
      (err) => err as CliRefusal,
    );
  };

  // npx ships with npm, so its line can run only once there is an npm.
  it('none found: install npm, then a line that runs where it is printed and names the level typed', async () => {
    // Apps that have the CLI: the line runs that one (BB-314).
    const withCli = (app: string, npmDir = app) => {
      write(path.join(npmDir, 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'), '');
      return app;
    };
    const root = stackApp('');
    withCli(root, path.join(root, 'admin'));
    write(path.join(root, 'src', 'x', 'mod.rs'), '');
    const npm = 'Install the npm that ships with Node.js, or put the one you have on PATH';
    const npx = (level: string) => `npx --offline --no-install @getforma/cli verify ${level}`;
    for (const [cwd, level, next] of [
      [root, 'build', `cd admin && ${npx('build')}`],
      [path.join(root, 'src', 'x'), 'full', `cd ../../admin && ${npx('full')}`],
      [path.join(root, 'admin'), 'full', npx('full')],
      [path.join(root, 'admin', 'src'), 'build', npx('build')],
    ] as const) {
      const err = await refusal(cwd, level);
      expect([err.code, ...err.next]).toEqual(['CLI-003', npm, next]);
      expect(err.message).toContain('PATH');
    }
    expect((await refusal(withCli(tsOnlyApp('')), 'full')).next).toEqual([npm, npx('full')]);
  }, 60_000);
});
