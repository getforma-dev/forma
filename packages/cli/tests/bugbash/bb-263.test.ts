// BB-263 (3.2.6 bug hunt, C.2, D.1 and A.2): BB-251 compared the lockfile with
// package.json's own packages only. Where it lagged an override, a package
// linked from a folder of the app, or a package further down (one lost in a
// merge, or the esbuild programs of other platforms), CLI-003 said npm ci,
// npm refused it (EUSAGE), and forma said npm ci again. npm install is now the
// line wherever the lockfile is incomplete for certain, and npm ci wherever
// forma cannot tell. Each case below was run with npm 11's own npm ci.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { npmInstallVerb } from '../../src/core/project.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

const REPO = fileURLToPath(new URL('../../../..', import.meta.url));
/** An app that asks for debug, which needs ms. */
const APP = { dependencies: { debug: '^4.3.0' } };
const DEBUG = { version: '4.4.3', dependencies: { ms: '^2.1.3' } };
const LOCKED = { 'node_modules/debug': DEBUG, 'node_modules/ms': { version: '2.1.3' } };
const KIT = { 'node_modules/kit': { resolved: 'packages/kit', link: true }, 'packages/kit': { version: '1.0.0' } };
const LINKS = { dependencies: { kit: 'file:packages/kit' } };

type Files = Record<string, object>;
function files(dir: string, pkg: object, packages: Files, more: Files = {}): string {
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'admin', ...pkg }));
  write(path.join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': pkg, ...packages } }));
  for (const [folder, manifest] of Object.entries(more)) write(path.join(dir, folder, 'package.json'), JSON.stringify(manifest));
  return dir;
}

describe('BB-263: a lockfile that is not complete below package.json', () => {
  it.each<[string, object, Files, Files?]>([
    ['a package further down that is not there', APP, { 'node_modules/debug': DEBUG }],
    ['one that is out of the range', APP, { ...LOCKED, 'node_modules/ms': { version: '2.0.0' } }],
    ['an override of a package that only a peer asks for', { dependencies: { kit: '1.0.0' }, overrides: { react: '18.2.0' } }, { 'node_modules/kit': { version: '1.0.0', peerDependencies: { react: '^18' } }, 'node_modules/react': { version: '18.3.1', peer: true } }],
    ['a nested one that is out of the range', APP, { ...LOCKED, 'node_modules/debug/node_modules/ms': { version: '2.0.0' } }],
    ["another platform's esbuild program", { dependencies: { esbuild: '0.28.1' } }, { 'node_modules/esbuild': { version: '0.28.1', optionalDependencies: { '@esbuild/aix-ppc64': '0.28.1', '@esbuild/linux-x64': '0.28.1' } }, 'node_modules/@esbuild/linux-x64': { version: '0.28.1', optional: true } }],
    ['a package that is lost below one that brings a shrinkwrap', { dependencies: { cli: '1.0.0' } }, { 'node_modules/cli': { version: '1.0.0', hasShrinkwrap: true, dependencies: { prompts: '^2.4.2' } }, 'node_modules/cli/node_modules/prompts': { version: '2.4.2', dependencies: { kleur: '^3.0.3' } } }],
    ['one lost there while another package has its own at another version further up', { dependencies: { cli: '1.0.0', kleur: '4.1.5' } }, { 'node_modules/cli': { version: '1.0.0', hasShrinkwrap: true, dependencies: { prompts: '^2.4.2' } }, 'node_modules/cli/node_modules/prompts': { version: '2.4.2', dependencies: { kleur: '^3.0.3' } }, 'node_modules/kleur': { version: '4.1.5' } }],
    ['an override that no copy fits', { ...APP, overrides: { ms: '2.1.2' } }, LOCKED],
    ['an override that a nested copy does not fit', { ...APP, overrides: { ms: '2.1.3' } }, { ...LOCKED, 'node_modules/debug/node_modules/ms': { version: '2.1.4' } }],
    ['a linked package that gained a dependency', LINKS, KIT, { 'packages/kit': { dependencies: { clsx: '^2.0.0' } } }],
    ['a linked package that gained a dev dependency', LINKS, KIT, { 'packages/kit': { devDependencies: { clsx: '^2.0.0' } } }],
    ['a linked package that moved a range', LINKS, { ...KIT, 'packages/kit': { version: '1.0.0', dependencies: { ms: '2.1.3' } }, 'node_modules/ms': { version: '2.1.3' } }, { 'packages/kit': { dependencies: { ms: '2.1.2' } } }],
  ])('%s: npm install', (_name, pkg, packages, more) => {
    expect(npmInstallVerb(files(tempDir(), pkg, packages, more))).toBe('install');
  });

  it.each<[string, object, Files, Files?]>([
    ['a complete one', APP, LOCKED],
    ['a nested copy that fits, beside one that does not', APP, { ...LOCKED, 'node_modules/ms': { version: '2.0.0' }, 'node_modules/debug/node_modules/ms': { version: '2.1.3' } }],
    ['an override that every copy fits', { ...APP, overrides: { ms: '2.1.3' } }, LOCKED],
    ['an override out of the range that a package asks for', { ...APP, overrides: { ms: '2.0.0' } }, { ...LOCKED, 'node_modules/ms': { version: '2.0.0' } }],
    ['an override of a package that is not used', { ...APP, overrides: { nanoid: '5.0.0' } }, LOCKED],
    ['an override that takes everything', { ...APP, overrides: { ms: '*' } }, LOCKED],
    ['a nested override', { ...APP, overrides: { debug: { ms: '2.0.0' } } }, { ...LOCKED, 'node_modules/ms': { version: '2.0.0' } }],
    ['a plain override and a nested one of the same name', { ...APP, overrides: { ms: '2.1.3', debug: { ms: '2.0.0' } } }, { ...LOCKED, 'node_modules/ms': { version: '2.0.0' } }],
    ['an override for some versions, one by reference, one by another name', { ...APP, overrides: { 'ms@^2': '2.0.0', debug: '$debug', nanoid: 'npm:ms@2' } }, { ...LOCKED, 'node_modules/ms': { version: '2.0.0' }, 'node_modules/nanoid': { version: '9.0.0' } }],
    ['an override of a copy that a package bundles, or that comes with a shrinkwrap', { ...APP, overrides: { zod: '4.0.0' } }, { ...LOCKED, 'node_modules/zod': { version: '3.0.0', inBundle: true }, 'node_modules/cli': { version: '1.0.0', hasShrinkwrap: true }, 'node_modules/cli/node_modules/zod': { version: '4.6.7' } }],
    ["what a package with a shrinkwrap asks for itself, which npm takes from the shrinkwrap, and a range or an override below it", { dependencies: { cli: '1.0.0' }, overrides: { kleur: '4.0.0' } }, { 'node_modules/cli': { version: '1.0.0', hasShrinkwrap: true, dependencies: { zod: '4.6.7', prompts: '^2.4.2' } }, 'node_modules/cli/node_modules/prompts': { version: '2.4.2', dependencies: { kleur: '^3.0.3', sisteransi: '^1.0.5' } }, 'node_modules/cli/node_modules/kleur': { version: '3.0.3' }, 'node_modules/cli/node_modules/sisteransi': { version: '2.0.0' } }],
    ['an override beside a linked package, below which npm keeps a copy as it is', { dependencies: { ...LINKS.dependencies, ms: '^2.1.3' }, overrides: { ms: '^2.1.3' } }, { ...KIT, 'node_modules/ms': { version: '2.1.3' }, 'packages/kit/node_modules/ms': { version: '2.0.0' } }],
    ['peers', { dependencies: { kit: '1.0.0' } }, { 'node_modules/kit': { version: '1.0.0', peerDependencies: { react: '^19' } } }],
    ['a bundled package', { dependencies: { kit: '1.0.0' } }, { 'node_modules/kit': { version: '1.0.0', dependencies: { ms: '^2' }, bundleDependencies: ['ms'] } }],
    ['a request that is no range', { dependencies: { kit: '1.0.0' } }, { 'node_modules/kit': { version: '1.0.0', dependencies: { a: 'latest', b: 'file:b', c: 'github:c/c', d: 'npm:ms@2' } } }],
    ['a copy under another name', APP, { ...LOCKED, 'node_modules/ms': { name: 'nanoid', version: '3.0.0' } }],
    ['a prerelease where any version will do', { dependencies: { kit: '*' } }, { 'node_modules/kit': { version: '2.0.0-rc.1', dependencies: { ms: '*', debug: '>=0' } }, 'node_modules/ms': { version: '3.0.0-canary.1' }, 'node_modules/debug': { version: '5.0.0-beta.1' } }],
    ['a linked package whose dependency is locked', LINKS, { ...KIT, ...LOCKED }, { 'packages/kit': { dependencies: { debug: '^4.0.0' } } }],
    ['what is missing below a package that only a linked one asks for, where npm does not look', LINKS, { ...KIT, 'node_modules/debug': DEBUG }, { 'packages/kit': { dependencies: { debug: '^4.0.0' } } }],
    ['a linked package outside the npm folder', { dependencies: { kit: 'file:../kit' } }, { 'node_modules/kit': { resolved: '../kit', link: true }, '../kit': { version: '1.0.0', dependencies: { clsx: '^2.0.0' } } }],
  ])('%s: npm ci', (_name, pkg, packages, more) => {
    expect(npmInstallVerb(files(tempDir(), pkg, packages, more))).toBe('ci');
  });

  it('a lockfile of 5,000 packages is judged at once', () => {
    const name = (i: number) => `node_modules/p${i % 5000}`;
    const packages = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [name(i), { version: '1.2.3', dependencies: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`p${(i * 5 + n) % 5000}`, `^1.${n % 3}.0 || >=1.2.${n % 4} <3`])) }]));
    const dir = files(tempDir(), { dependencies: { p0: '^1.0.0' } }, packages);
    const start = performance.now();
    expect(npmInstallVerb(dir)).toBe('ci');
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("the repository's own lockfiles, which npm ci accepts: npm ci", () => {
    for (const dir of ['', 'e2e/frame/app', ...['minimal', 'native-router', 'dashboard'].map((name) => `packages/create-app/templates/${name}/admin`)]) {
      const from = path.join(REPO, dir);
      expect([dir, existsSync(path.join(from, 'package-lock.json')), npmInstallVerb(from)]).toEqual([dir, true, 'ci']);
    }
  });

  it('CLI-003, in the shell and in forma mcp: npm install', async () => {
    const root = makeStack(tempDir(), {});
    const forms = { '@getforma/core': '3.2.0', '@getforma/build': '3.2.0' };
    const locked = Object.fromEntries(Object.entries(forms).map(([name, version]) => [`node_modules/${name}`, { version }]));
    files(path.join(root, 'admin'), { dependencies: { ...APP.dependencies, ...forms }, overrides: { ms: '2.1.2' } }, { ...LOCKED, ...locked });
    const want = { code: 'CLI-003', next: ['cd admin && npm install'], message: expect.stringContaining('run npm install in admin/') };
    expect(JSON.parse((await forma(root, ['info', '--json'])).out)).toMatchObject(want);
    expect((await call(await connect(root), 'check')).structuredContent).toMatchObject(want);
  });
});
