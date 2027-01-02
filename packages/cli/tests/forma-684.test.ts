// FORMA-684: `npm install` broke a new server-rendered app. In the lockfiles of
// create-app 3.2.0's minimal and native-router starter, packages stand nested
// below the Forma package that asks for them, several levels deep, and at the
// top as well. npm takes both away as doubles of each other, and the build
// stops: "Cannot find package '@babel/parser'".
//
// Tried for real on 2027-01-01, with the published packages and npm 10.9, 11.21
// and 12.2, in both starters:
// - The starter's lockfile: npm install, or npm ci and then npm install, leaves
//   34 of its 163 entries, and the build stops. A second npm install brings the
//   newest Babel, which compiler 3.2.0 misreads (BUILD-611).
// - lockfiles/*.json, which the three npm wrote alike, byte for byte: npm
//   install, npm ci, one after the other, npm install twice, npm i of another
//   package or of the CLI. After each the build works and check has no finding,
//   and npm install leaves the file as it is.
// - `npm ci` and then `npm i` of the newer versions, for an app that forma new
//   could not change: the same.
//
// The starters here are those of the pinned create-app, which needs no network.

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppBin, newCommand, newSeams, type NewData } from '../src/commands/new.js';
import { lockIncomplete } from '../src/core/npm-lock.js';
import { npmAdmits } from '../src/core/semver-range.js';
import { ownVersion } from '../src/core/versions.js';
import { tempDir } from './fixtures.js';
import { forma } from './scaffold-app.js';

const LOCKFILES = fileURLToPath(new URL('../lockfiles', import.meta.url));
const STARTERS = ['minimal', 'native-router'] as const;
type Starter = (typeof STARTERS)[number];
const FILES = ['package.json', 'package-lock.json'] as const;

interface Locked {
  version: string;
  resolved?: string;
  integrity?: string;
  optional?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}
type Packages = Record<string, Locked>;

/** A file of a starter, as create-app ships it. */
const starter = (template: string, name: string) => readFileSync(path.join(path.dirname(createAppBin()), '..', 'templates', template, 'admin', name), 'utf8');
const lockfile = (template: Starter) => readFileSync(path.join(LOCKFILES, `${template}.json`), 'utf8');
const packagesOf = (text: string) => JSON.parse(text).packages as Packages;
const nameOf = (key: string) => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
/** The starter's package.json with the ranges that the newer releases have. */
const packageJson = (template: Starter) => starter(template, 'package.json').replace('"@getforma/compiler": "^3.2.0"', '"@getforma/compiler": "^3.2.1"').replace('"@getforma/router": "^3.2.0"', '"@getforma/router": "^3.2.1"');

/** The key of what the package at `from` gets for `name`, as Node looks it up. */
function found(packages: Packages, from: string, name: string): string | null {
  for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) {
    const key = `${at === '' ? '' : `${at}/`}node_modules/${name}`;
    if (key in packages) return key;
    if (at === '') return null;
  }
}
/** The nested entries in whose place the one above would do for each package that gets them. */
function doubles(packages: Packages): string[] {
  const asks = ({ dependencies, optionalDependencies, peerDependencies }: Locked) => ({ ...peerDependencies, ...optionalDependencies, ...dependencies });
  return Object.keys(packages).filter((key) => {
    const [, parent] = /^(.*)\/node_modules\/(?:@[^/]+\/)?[^/]+$/.exec(key) ?? [];
    if (!parent) return false;
    const above = found(packages, parent.slice(0, Math.max(0, parent.lastIndexOf('node_modules/') - 1)), nameOf(key));
    const ranges = Object.entries(packages).flatMap(([from, entry]) => (from !== '' && found(packages, from, nameOf(key)) === key ? (asks(entry)[nameOf(key)] ?? []) : []));
    return above !== null && ranges.every((range) => npmAdmits(range, packages[above].version) !== false);
  });
}

describe('FORMA-684: the lockfiles that npm wrote (scripts/make-lockfiles.mjs)', () => {
  it('there is one for each starter that has the fault, and the package ships them', () => {
    expect(readdirSync(LOCKFILES).sort()).toEqual(STARTERS.map((template) => `${template}.json`));
    expect(JSON.parse(readFileSync(path.join(LOCKFILES, '..', 'package.json'), 'utf8')).files).toContain('lockfiles');
  });

  it.each(STARTERS)('%s: every entry has an integrity and the public address of that package', (template) => {
    const text = lockfile(template);
    expect(JSON.parse(text)).toMatchObject({ name: 'admin', lockfileVersion: 3, requires: true });
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`);
    for (const [key, { version, resolved, integrity }] of Object.entries(packagesOf(text))) {
      if (key === '') continue;
      const name = nameOf(key);
      expect(resolved, key).toBe(`https://registry.npmjs.org/${name}/-/${name.replace(/^@[^/]+\//, '')}-${version}.tgz`);
      expect(integrity, key).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    }
  });

  it.each(STARTERS)("%s: its root asks for what the new app's package.json asks for, and nothing is missing below", (template) => {
    const packages = packagesOf(lockfile(template));
    const { dependencies, devDependencies, engines, overrides } = JSON.parse(packageJson(template));
    expect(packages['']).toEqual({ dependencies, devDependencies, engines });
    const asked = { ...devDependencies, ...dependencies } as Record<string, string>;
    for (const [name, range] of Object.entries(asked)) expect(npmAdmits(range, packages[`node_modules/${name}`]?.version ?? ''), name).toBe(true);
    expect(lockIncomplete(packages as never, Object.keys(asked), overrides, () => null)).toBe(false);
  });

  it.each(STARTERS)("%s: no package stands in a nest where the one above would do, as they do in the starter's", (template) => {
    expect(doubles(packagesOf(lockfile(template)))).toEqual([]);
    // The control: what this looks for is the fault.
    expect(doubles(packagesOf(starter(template, 'package-lock.json')))).toContain('node_modules/@getforma/compiler/node_modules/@babel/types');
  });

  it.each(STARTERS)("%s: the starter's versions, but for the compiler and the router; esbuild for every platform", (template) => {
    const [ours, theirs] = [packagesOf(lockfile(template)), packagesOf(starter(template, 'package-lock.json'))];
    const newer: Record<string, string> = { '@getforma/compiler': '3.2.1', '@getforma/router': '3.2.1' };
    for (const [key, { version }] of Object.entries(ours)) {
      const name = nameOf(key);
      if (key === '') continue;
      // What stands at the top of the starter's, or else nested there.
      const was = theirs[`node_modules/${name}`]?.version ?? Object.entries(theirs).find(([other]) => other !== '' && nameOf(other) === name)?.[1].version;
      expect(version, key).toBe(newer[name] ?? was);
    }
    const platforms = Object.keys(ours['node_modules/esbuild'].optionalDependencies ?? {});
    expect(platforms.length).toBeGreaterThanOrEqual(26);
    for (const name of platforms) expect(ours[`node_modules/${name}`], name).toMatchObject({ version: ours['node_modules/esbuild'].version, optional: true });
    // The one version whose install script the starter's package.json allows.
    expect(JSON.parse(packageJson(template)).allowScripts).toMatchObject({ [`esbuild@${ours['node_modules/esbuild'].version}`]: true });
  });
});

// ---------------------------------------------------------------------------
// forma new
// ---------------------------------------------------------------------------

const LOSES = 'npm install takes away packages that the build needs';
const ROUTER = ', and router 3.2.0 has faults that visitors see (forma explain CHECK-105)';
const DONE = { minimal: '', 'native-router': ROUTER };
const STEP = (template: Starter) => `forma new replaced the starter's admin/package.json and admin/package-lock.json: with those, ${LOSES}${DONE[template]}. Commit both files.`;
const ASK = { minimal: '@getforma/compiler@3.2.1', 'native-router': '@getforma/compiler@3.2.1 @getforma/router@3.2.1' };
const BY_HAND = (template: Starter, flags = '') => `With the starter's lockfile, ${LOSES}${DONE[template]}. After npm ci, run npm i ${ASK[template]}${flags} in admin/.`;

describe('FORMA-684: forma new', () => {
  const GIT = { GIT_AUTHOR_NAME: 'forma-cli-test', GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid', GIT_COMMITTER_NAME: 'forma-cli-test', GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid' };
  beforeEach(() => {
    for (const [name, value] of Object.entries(GIT)) vi.stubEnv(name, value);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const make = async (cwd: string, template: string) => {
    const r = await forma(cwd, ['new', 'shop', '--template', template, '--json']);
    expect(r).toMatchObject({ exit: 0, err: '' });
    return JSON.parse(r.out) as NewData;
  };
  const made = (cwd: string, name: string) => readFileSync(path.join(cwd, 'shop', 'admin', name), 'utf8');

  it.each(STARTERS)("%s: npm's own lockfile, and package.json with the newer ranges and no other change", async (template) => {
    const cwd = tempDir();
    const data = await make(cwd, template);
    expect(made(cwd, 'package-lock.json')).toBe(lockfile(template));
    expect(made(cwd, 'package.json')).toBe(packageJson(template));
    expect(made(cwd, 'package.json')).toContain('"@getforma/compiler": "^3.2.1"');
    expect(data.files).toEqual(['shop/admin/package.json', 'shop/admin/package-lock.json']);
    expect(data.steps).toEqual([STEP(template), expect.stringMatching(/^The first verification compiles Rust/)]);
    const git = (...args: string[]) => spawnSync('git', args, { cwd: path.join(cwd, 'shop'), encoding: 'utf8' });
    if (git('rev-parse', 'HEAD').status === 0) {
      expect(git('status', '--porcelain').stdout.split('\n').filter(Boolean).sort()).toEqual([' M admin/package-lock.json', ' M admin/package.json']);
      expect(git('rev-list', '--count', 'HEAD').stdout.trim()).toBe('1');
    }
  });

  it('the text says it in one line', async () => {
    const r = await forma(tempDir(), ['new', 'shop', '--template', 'minimal', '--agents', 'claude']);
    expect(r).toMatchObject({ exit: 0, err: '' });
    expect(r.out.split('\n').filter((line) => line.includes('npm install'))).toEqual([`step: ${STEP('minimal')}`]);
  });

  it('dashboard has no such fault, and keeps its lockfile but for the router', async () => {
    const cwd = tempDir();
    const data = await make(cwd, 'dashboard');
    const entries = (text: string) => Object.entries(packagesOf(text)).filter(([key]) => key !== '' && key !== 'node_modules/@getforma/router');
    expect(entries(made(cwd, 'package-lock.json'))).toEqual(entries(starter('dashboard', 'package-lock.json')));
    expect(JSON.stringify(data)).not.toContain('npm install');
  });

  /** create-app as it is, and then `edit` on the new admin/, as a git hook of the user's could change it. */
  function afterCreateApp(cwd: string, edit: (admin: string) => void): void {
    vi.spyOn(newSeams, 'spawn').mockImplementation(((command: string, args: string[], options: object) => {
      spawnSync(command, args, options);
      edit(path.join(cwd, 'shop', 'admin'));
      return spawn(command, ['-e', ''], options);
    }) as unknown as typeof spawn);
  }

  it.each([
    ['one line end more in package.json', 'minimal', (admin: string) => appendFileSync(path.join(admin, 'package.json'), '\n')],
    ['one space more in the lockfile', 'native-router', (admin: string) => appendFileSync(path.join(admin, 'package-lock.json'), ' ')],
    ['no lockfile', 'minimal', (admin: string) => rmSync(path.join(admin, 'package-lock.json'))],
  ] as const)('%s: nothing is written, and a step gives the command', async (_case, template, edit) => {
    const cwd = tempDir();
    afterCreateApp(cwd, (admin) => {
      edit(admin);
      cpSync(admin, path.join(cwd, 'before'), { recursive: true });
    });
    const data = await make(cwd, template);
    const names = readdirSync(path.join(cwd, 'before'));
    expect(readdirSync(path.join(cwd, 'shop', 'admin'))).toEqual(names);
    for (const name of FILES) if (names.includes(name)) expect(made(cwd, name)).toBe(readFileSync(path.join(cwd, 'before', name), 'utf8'));
    expect(data).toMatchObject({ ok: true, files: [], steps: [BY_HAND(template), expect.any(String)] });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder that cannot be written to: the app is there, nothing is half-written, exit 0', async () => {
    const cwd = tempDir();
    afterCreateApp(cwd, (admin) => chmodSync(admin, 0o555));
    try {
      const data = await make(cwd, 'minimal');
      for (const name of FILES) expect(made(cwd, name)).toBe(starter('minimal', name));
      expect(data).toMatchObject({ ok: true, files: [], steps: [BY_HAND('minimal'), expect.any(String)] });
    } finally {
      chmodSync(path.join(cwd, 'shop', 'admin'), 0o755);
    }
  });

  it('the command of that step brings dev dependencies too where npm leaves them out', async () => {
    const cwd = tempDir();
    afterCreateApp(cwd, (admin) => rmSync(path.join(admin, 'package-lock.json')));
    const { data } = await newCommand.run({ name: 'shop', template: 'native-router' }, { cwd, cliVersion: ownVersion(), env: { ...process.env, NODE_ENV: 'production' } });
    expect(data.steps[0]).toBe(BY_HAND('native-router', ' --include=dev'));
  });
});
