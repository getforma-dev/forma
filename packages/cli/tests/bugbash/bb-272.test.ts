// BB-272 (3.2.6 bug hunt, E.1): for an esbuild or a compiler that is installed
// and does not load, forma check at the app root said npm ci. There is no
// lockfile there, so npm refused it and check said it again; in a folder with a
// project of its own, npm ci installed that one anew. The line, and the message
// too, now name the folder where npm has to run, as for a package that is
// missing. So do the lines for an install older than its lockfile.

import { mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncAgents } from '../../src/core/agents.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

/** The app, with a lockfile that holds what its package.json declares, and with one of its tools broken by `damage`. */
function app(damage: (modules: string) => void): string {
  const root = makeCheckApp(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/@getforma/core': { version: '3.2.0' } } }));
  damage(path.join(admin, 'node_modules'));
  return root;
}

const DAMAGE: Array<[string, (modules: string) => void]> = [
  ['esbuild is not installed', (modules) => renameSync(path.join(modules, 'esbuild'), path.join(modules, 'away'))],
  ['esbuild does not load', (modules) => write(path.join(modules, 'esbuild', 'lib', 'main.js'), 'exports.build = (')],
  ["esbuild's service does not run", (modules) => write(path.join(modules, 'esbuild', 'lib', 'main.js'), "exports.build = async () => { throw new Error('The service was stopped: write EPIPE'); };\n")],
  ['the compiler has no package.json to read', (modules) => write(path.join(modules, '@getforma', 'compiler', 'package.json'), '{')],
];

describe('BB-272: the install line of a tool that does not load names the npm folder', () => {
  it.each(DAMAGE)('%s: at the app root, in a folder beside admin/, in admin/ and in forma mcp', async (_name, damage) => {
    const root = app(damage);
    mkdirSync(path.join(root, 'src'), { recursive: true });
    for (const [cwd, next, run] of [
      ['.', 'cd admin && npm ci', 'run npm ci in admin/'],
      ['src', 'cd ../admin && npm ci', 'run npm ci in admin/'],
      ['admin', 'npm ci', 'run npm ci'],
      ['admin/src', 'npm ci', 'run npm ci'],
    ] as const) {
      expect(JSON.parse((await forma(path.join(root, cwd), ['check', '--json', '--no-types'])).out), cwd).toMatchObject({ code: 'CLI-003', next: [next], message: expect.stringContaining(run) });
    }
    const { structuredContent } = await call(await connect(root), 'check', { noTypes: true });
    expect(structuredContent).toMatchObject({ code: 'CLI-003', next: ['cd admin && npm ci'], message: expect.stringContaining('run npm ci in admin/') });
  }, 60_000);
});

describe('BB-272: the install line of an install that is older than its lockfile', () => {
  const locked = (root: string, packages: object) => {
    write(path.join(root, 'admin', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/@getforma/core': { version: '3.2.0' }, ...packages } }));
    return root;
  };
  const refused = (run: () => unknown) => {
    try {
      run();
    } catch (err) {
      return err;
    }
    return null;
  };

  it("Forma's packages", () => {
    const root = locked(makeStack(tempDir(), { core: '3.1.0', build: '3.2.0' }), {});
    expect(readVersions(findProject(root), '3.2.5', root).next).toEqual(['cd admin && npm ci']);
    expect(readVersions(findProject(root), '3.2.5', path.join(root, 'admin')).next).toEqual(['npm ci']);
  });

  it('the CLI itself, in forma agents', () => {
    const cli = { 'node_modules/@getforma/cli': { version: '3.2.6' } };
    const opts = { cliVersion: '3.2.5', check: false, skill: false };
    const root = locked(makeStack(tempDir()), cli);
    expect(refused(() => syncAgents(root, { ...opts, cwd: root }))).toMatchObject({ code: 'CLI-003', next: ['cd admin && npm ci'], message: expect.stringContaining('run npm ci in admin/') });
    expect(refused(() => syncAgents(root, { ...opts, cwd: path.join(root, 'admin') }))).toMatchObject({ next: ['npm ci'] });
    // A lockfile that npm ci refuses (BB-251).
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0', clsx: '^2.0.0' } }));
    expect(refused(() => syncAgents(root, { ...opts, cwd: root }))).toMatchObject({ next: ['cd admin && npm install'] });
  });
});
