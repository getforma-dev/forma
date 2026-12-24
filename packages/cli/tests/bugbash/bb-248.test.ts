// BB-248 (3.2.4 bug hunt, round 1, C.1): with prompts, kleur or sisteransi
// missing from the CLI's install (the packages create-app stands on), forma new
// ended in an internal error, exit 1, that named the version of Node and no
// next line. It is an install that lacks a part, as one without zod is: the
// same CLI-003 and repair line. Any other end of create-app stays what it was.

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppBin, newCommand, newSeams } from '../../src/commands/new.js';
import { ownPackageDir } from '../../src/core/versions.js';
import { BIN_UNDER_ROOT } from '../../src/mcp.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { installCli } from './r3-fixtures.js';
import { CLI } from './r3-verify-app.js';

const PACKAGES = ['prompts', 'kleur', 'sisteransi'];
const GIT = { GIT_AUTHOR_NAME: 'forma-cli-test', GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid', GIT_COMMITTER_NAME: 'forma-cli-test', GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid' };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("BB-248: one of create-app's own packages is missing", () => {
  it.each(PACKAGES)('%s: the answer of an install without zod', (missing) => {
    const app = makeStack(tempDir());
    installCli(app);
    const modules = path.join(app, 'admin', 'node_modules');
    for (const name of ['@getforma/create-app', ...PACKAGES]) cpSync(path.join(ownPackageDir(), 'node_modules', name), path.join(modules, name), { recursive: true });
    const cwd = tempDir();
    /** forma new, with `name` taken out of the install meanwhile. */
    const without = (name: string) => {
      const aside = path.join(tempDir(), 'aside');
      renameSync(path.join(modules, name), aside);
      const r = spawnSync(process.execPath, [path.join(app, ...BIN_UNDER_ROOT), 'new', 'shop', '--template', 'minimal', '--json'], { cwd, encoding: 'utf8', env: { ...process.env, ...GIT, FORMA_CLI_REEXEC: '1' } });
      renameSync(aside, path.join(modules, name));
      return { exit: r.status, answer: JSON.parse(r.stdout) };
    };
    const zod = without('zod');
    expect(zod).toMatchObject({ exit: 3, answer: { code: 'CLI-003' } });
    expect(without(missing)).toEqual(zod);
    expect(readdirSync(cwd)).toEqual([]);
  }, 60_000);
});

/** What forma new makes of a create-app that is this script. */
async function answer(script: string): Promise<unknown> {
  const file = path.join(tempDir(), 'child.cjs');
  write(file, script);
  vi.spyOn(newSeams, 'spawn').mockImplementation(((cmd: string, _args: string[], options: object) => spawn(cmd, [file], options)) as unknown as typeof spawn);
  try {
    return await newCommand.run({ name: 'shop', template: 'minimal' }, { cwd: tempDir(), cliVersion: CLI });
  } catch (err) {
    return err;
  }
}

describe('BB-248: which ends of create-app are a broken install', () => {
  it('a require stack of many long paths is read from its start', async () => {
    const modules = /^.*?[\\/]node_modules[\\/]/.exec(createAppBin())![0];
    const stack = Array.from({ length: 80 }, (_, i) => `- ${modules}prompts/${'lib/'.repeat(20)}${i}.js`).join('\n');
    expect(existsSync(modules)).toBe(true);
    expect(await answer(`console.error(${JSON.stringify(`Error: Cannot find module 'kleur'\nRequire stack:\n${stack}\n\nNode.js v24.22.0`)}); process.exitCode = 1;`)).toMatchObject({ code: 'CLI-003' });
  });

  it('the error is read with the line ends of Windows too', async () => {
    const modules = /^.*?[\\/]node_modules[\\/]/.exec(createAppBin())![0];
    const text = `Error: Cannot find module 'kleur'\r\nRequire stack:\r\n- ${modules}prompts/index.js\r\n\r\nNode.js v24.24.0`;
    expect(await answer(`console.error(${JSON.stringify(text)}); process.exitCode = 1;`)).toMatchObject({ code: 'CLI-003' });
  });

  it.each([
    ['a module that some other program misses', "require('./not-there.js');", 'Node.js'],
    ['an error of its own that speaks of a module', "console.error('The template names a module: Cannot find module x'); process.exitCode = 1;", 'The template names a module'],
    ['any other error', "throw new Error('no room here');", 'Node.js'],
  ])('%s: a failure of the tool, as before', async (_name, script, last) => {
    const err = await answer(script);
    expect(err).not.toHaveProperty('code');
    expect(err).toMatchObject({ message: expect.stringContaining(`create-app exited with status 1: ${last}`) });
  });
});
