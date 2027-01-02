// BB-314 (3.2.8 bug hunt, round 1, A.3): started by npx -y in an app that has
// no CLI of its own, forma verify gave a last line that runs the app's own, and
// npx ended it: nothing was installed. forma agents --check did the same with
// its first line. Such an app now gets the line that was typed, which needs no
// install and finds the app from any of its folders.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { CLI, stackApp, tsOnlyApp, verify, verifyEnv } from './r3-verify-app.js';

const OWN = 'npx --offline --no-install @getforma/cli';
const TYPED = `npx -y @getforma/cli@${CLI}`;
const BIN = ['node_modules', '@getforma', 'cli', 'bin', 'forma.js'];
/** The build's package asks for one that is gone, so that the build never begins. */
function broken(root: string, npmDir = path.join(root, 'admin')): string {
  write(path.join(npmDir, 'node_modules', '@getforma', 'build', 'package.json'), '{"name":"@getforma/build","version":"3.2.0","dependencies":{"smol-toml":"1.9.1"}}');
  return root;
}
const last = async (root: string, level: 'build' | 'full') => (await verify(root, level)).data.next.at(-1);
const agentsCheck = async (cwd: string) => JSON.parse((await forma(cwd, ['agents', '--client', 'claude', '--check', '--json'])).out).next;

describe('BB-314: an app that has no CLI of its own', () => {
  it('verify, after the line that mends the install: the line that was typed', async () => {
    const root = broken(stackApp('process.exit(1);'));
    expect((await verify(root, 'full')).data.next).toEqual(['cd admin && npm install', `${TYPED} verify full`]);
    expect(await last(root, 'build')).toBe(`${TYPED} verify build`);
    const web = tsOnlyApp('process.exit(1);');
    expect(await last(broken(web, web), 'build')).toBe(`${TYPED} verify build`);
  }, 60_000);

  it('verify where npm is not found', async () => {
    const real = process.execPath;
    process.execPath = path.join(tempDir(), 'bin', 'node');
    try {
      const run = verifyCommand.run({ level: 'full' }, { cwd: stackApp(''), cliVersion: CLI, env: { PATH: tempDir() } });
      await expect(run).rejects.toMatchObject({ code: 'CLI-003', next: [expect.stringMatching(/^Install the npm /), `${TYPED} verify full`] });
    } finally {
      process.execPath = real;
    }
  });

  it('agents --check: its first line can run before the one that installs the CLI, declared or not', async () => {
    const root = makeStack(tempDir());
    for (const cwd of [root, path.join(root, 'admin')]) expect((await agentsCheck(cwd))[0]).toBe(`${TYPED} agents --client claude`);
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
    expect((await agentsCheck(root))[0]).toBe(`${TYPED} agents --client claude`);
  });
});

describe('BB-314: an app that has one keeps its own', () => {
  it('in admin/, for the folder where forma runs', async () => {
    const root = broken(stackApp('process.exit(1);'));
    write(path.join(root, 'admin', ...BIN), '');
    expect(await last(root, 'full')).toBe(`cd admin && ${OWN} verify full`);
    expect((await verifyCommand.run({ level: 'build' }, { cwd: path.join(root, 'admin'), cliVersion: CLI, env: verifyEnv() })).data.next.at(-1)).toBe(`${OWN} verify build`);
    expect((await agentsCheck(root))[0]).toBe(`cd admin && ${OWN} agents --client claude`);
  }, 60_000);

  it('above admin/, where a workspace has it', async () => {
    const base = tempDir();
    write(path.join(base, ...BIN), '');
    expect((await agentsCheck(makeStack(path.join(base, 'web'))))[0]).toBe(`cd admin && ${OWN} agents --client claude`);
  });
});
