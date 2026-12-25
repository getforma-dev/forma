// BB-271 (3.2.6 bug hunt, D.2): npm 10 writes a lockfile that holds esbuild's
// program for the platform of whoever made it only. On another one its npm ci
// succeeds and leaves the program out, and so does its npm install, while forma
// check and forma verify said npm ci every time. They now name the lockfile as
// the cause, and the line is the one that completes it: npm 11's install.

import { rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { stackApp, verify } from './r3-verify-app.js';

afterEach(() => vi.unstubAllEnvs());

const HERE = `@esbuild/${process.platform}-${process.arch}`;
const OTHER = '@esbuild/aix-ppc64';
const LINE = 'npx -y npm@11 install';
const CAUSE = 'package-lock.json was made on another platform and has no @esbuild package for this machine';

/** A lockfile whose esbuild lists the programs of this machine and of another, and that holds those of `held`. */
function lock(root: string, held: string[], name = 'package-lock.json'): string {
  const admin = path.join(root, 'admin');
  const programs = Object.fromEntries(held.map((program) => [`node_modules/${program}`, { version: '0.28.1', optional: true }]));
  const esbuild = { version: '0.28.1', optionalDependencies: { [HERE]: '0.28.1', [OTHER]: '0.28.1' } };
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0', '@getforma/build': '=3.2.0', esbuild: '0.28.1' } }));
  write(path.join(admin, name), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/build': { version: '3.2.0' }, 'node_modules/esbuild': esbuild, ...programs } }));
  return root;
}

/** An app whose esbuild does not find its program. */
function app(held: string[], name?: string): string {
  const root = makeCheckApp(tempDir());
  write(path.join(root, 'admin', 'node_modules', 'esbuild', 'lib', 'main.js'), "exports.build = async () => { throw new Error('The service was stopped'); };\n");
  return lock(root, held, name);
}
const check = async (cwd: string) => JSON.parse((await forma(cwd, ['check', '--json', '--no-types'])).out);

describe('BB-271: a lockfile without the esbuild program of this machine', () => {
  it('forma check, at the app root, in admin/ and in forma mcp', async () => {
    const root = app([OTHER]);
    const want = { code: 'CLI-003', next: [`cd admin && ${LINE}`], message: expect.stringContaining(`; ${CAUSE}; run ${LINE} in admin/`) };
    expect(await check(root)).toMatchObject(want);
    expect((await call(await connect(root), 'check', { noTypes: true })).structuredContent).toMatchObject(want);
    expect(await check(path.join(root, 'admin'))).toMatchObject({ next: [LINE], message: expect.stringContaining(CAUSE) });
    vi.stubEnv('npm_config_omit', 'optional');
    expect(await check(root)).toMatchObject({ next: [`cd admin && ${LINE} --include=optional`] });
  });

  it('an npm-shrinkwrap.json is named, since npm reads that one', async () => {
    expect((await check(app([OTHER], 'npm-shrinkwrap.json'))).message).toContain(CAUSE.replace('package-lock.json', 'npm-shrinkwrap.json'));
  });

  it('nothing installed yet: the same line at once', async () => {
    const root = app([OTHER]);
    rmSync(path.join(root, 'admin', 'node_modules'), { recursive: true });
    expect(await check(root)).toMatchObject({ code: 'CLI-003', next: [`cd admin && ${LINE}`], message: expect.stringContaining(CAUSE) });
  });

  it('forma verify build', async () => {
    const root = lock(stackApp(`console.error('Error: The package "${HERE}" could not be found, and is needed by esbuild.'); process.exitCode = 1;`), [OTHER]);
    const { data } = await verify(root, 'build');
    expect(data.next).toEqual([`cd admin && ${LINE}`, 'cd admin && npx --offline --no-install @getforma/cli verify build']);
    expect(data.diagnostics).toMatchObject([{ code: 'CLI-003', message: expect.stringContaining(CAUSE) }]);
  }, 60_000);
});

describe('BB-271: the line stays as it was', () => {
  it('where the lockfile holds the program: npm ci', async () => {
    const refused = await check(app([OTHER, HERE]));
    expect(refused).toMatchObject({ code: 'CLI-003', next: ['cd admin && npm ci'] });
    expect(refused.message).not.toContain('platform');
  });

  it('where the program is installed, and something else is wrong', async () => {
    const root = app([OTHER]);
    write(path.join(root, 'admin', 'node_modules', HERE, 'package.json'), '{}');
    expect((await check(root)).next).toEqual(['cd admin && npm install']);
  });
});
