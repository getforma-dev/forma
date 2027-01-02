// BB-241 (3.2.4 bug hunt, round 1, D.2): forma mcp started from an npx or
// global copy, in an app whose admin/ has no @getforma/cli, refused with
// CLI-015 and one next line, which ran the file that is not there (Node's
// MODULE_NOT_FOUND). The first next line now installs the CLI in admin/ and the
// second starts the server, each written for the folder it is printed in.

import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODES } from '../../src/core/codes.js';
import { stackAppLine } from '../../src/core/project.js';
import { install, makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { installCli } from './r3-fixtures.js';
import { CLI } from './r3-verify-app.js';

const INSTALL = `i -D -E @getforma/cli@${CLI}`;
const LAUNCH = CODES['CLI-015'].next;

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The next lines of `forma mcp` in `cwd`, from this checkout: a copy outside any app, as npx's is. */
async function refused(cwd: string): Promise<string[]> {
  const { exit, out } = await forma(cwd, ['mcp', '--json']);
  expect(exit).toBe(3);
  const answer = JSON.parse(out);
  expect(answer.code).toBe('CLI-015');
  return answer.next;
}

describe('BB-241: CLI-015 in an app without the CLI', () => {
  it('installs it first, and then the line that starts the server runs where it was printed', async () => {
    const root = makeStack(tempDir());
    const admin = path.join(root, 'admin');
    mkdirSync(path.join(admin, 'src'));
    const folders: Array<[string, string]> = [[root, `npm --prefix admin ${INSTALL}`], [admin, `npm ${INSTALL}`], [path.join(admin, 'src'), `npm ${INSTALL}`]];
    const printed: Array<[string, string[]]> = [];
    for (const [cwd, install] of folders) {
      const next = await refused(cwd);
      expect(next).toEqual([install, expect.stringMatching(/^node .* mcp$/)]);
      printed.push([cwd, next]);
    }
    expect(printed[0][1][1]).toBe(LAUNCH);
    // What the first line does, without the registry.
    installCli(root);
    for (const [cwd, next] of printed) {
      const started = spawnSync(next[1], { cwd, shell: true, input: '', encoding: 'utf8' });
      expect(started.status, `${next[1]} in ${cwd}: ${started.stderr}`).toBe(0);
    }
  }, 60_000);

  it('an app that declares the CLI gets it with its other packages, at the version it names', async () => {
    const root = makeStack(tempDir());
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': '3.2.2' } }));
    write(path.join(root, 'admin', 'package-lock.json'), '{"lockfileVersion":3}');
    expect(await refused(root)).toEqual(['npm --prefix admin ci', LAUNCH]);
  });

  it('where npm leaves out dev dependencies, the install includes them (BB-240)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect((await refused(makeStack(tempDir())))[0]).toBe(`npm --prefix admin ${INSTALL} --include=dev`);
  });

  describe('in an npm workspace that hoists Forma above admin/', () => {
    /** The app as a workspace root whose member is admin/, installed from the root; admin/package.json declares `more` too. */
    function hoisted(more: object): string {
      const root = makeStack(tempDir(), {});
      write(path.join(root, 'package.json'), JSON.stringify({ private: true, workspaces: ['admin'] }));
      write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'web-admin', dependencies: { '@getforma/core': '=3.2.0' }, ...more }));
      install(root, { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
      return root;
    }

    it('the install puts the CLI in admin/, so the second line runs', async () => {
      const root = hoisted({ devDependencies: { '@getforma/cli': CLI } });
      const admin = path.join(root, 'admin');
      expect((await refused(root))[0]).toBe('npm --prefix admin install --no-workspaces');
      const next = await refused(admin);
      expect(next).toEqual(['npm install --no-workspaces', 'node node_modules/@getforma/cli/bin/forma.js mcp']);
      vi.stubEnv('NODE_ENV', 'production');
      expect((await refused(admin))[0]).toBe('npm install --no-workspaces --include=dev');
    });

    it('a CLI that admin/package.json does not declare is added there', async () => {
      expect((await refused(path.join(hoisted({}), 'admin')))[0]).toBe(`npm ${INSTALL} --no-workspaces`);
    });

    it('where admin/ needs another package of the workspace, no line can: none is given (BB-195)', async () => {
      const root = hoisted({ devDependencies: { '@getforma/cli': CLI, shared: '1.0.0' } });
      write(path.join(root, 'shared', 'package.json'), '{"name":"shared","version":"1.0.0"}');
      symlinkSync(path.join(root, 'shared'), path.join(root, 'node_modules', 'shared'), 'junction');
      expect(await refused(path.join(root, 'admin'))).toEqual([]);
    });
  });

  it('guard: one line, as before, in an app that has the CLI; in no app (BB-331) and in a TypeScript-only one, which has no admin/ (BB-296), the way to a Stack app', async () => {
    const root = makeStack(tempDir());
    installCli(root);
    expect(await refused(root)).toEqual([LAUNCH]);
    for (const cwd of [tempDir(), makeTsOnly(tempDir())]) expect(await refused(cwd)).toEqual([stackAppLine()]);
  });
});
