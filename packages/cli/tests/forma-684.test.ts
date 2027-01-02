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
// - `npm i -D -E @getforma/compiler@3.2.1` in the damaged app, and after the
//   second npm install: the build works, also after one more npm install.
// - `npm ci` and then `npm i` of the newer versions, for an app that forma new
//   could not change: the same.
//
// The starters here are those of the pinned create-app, which needs no network.

import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppBin, newCommand, newSeams, type NewData } from '../src/commands/new.js';
import { lockIncomplete } from '../src/core/npm-lock.js';
import type { VerifyData } from '../src/core/render.js';
import { npmAdmits } from '../src/core/semver-range.js';
import { ownVersion } from '../src/core/versions.js';
import { installCli, mcpChild } from './bugbash/r3-fixtures.js';
import { verify } from './bugbash/r3-verify-app.js';
import { FAKE_COMPILER, FAKE_ESBUILD } from './check-fixtures.js';
import { tempDir, write } from './fixtures.js';
import { call, connect } from './mcp-client.js';
import { forma, scaffold } from './scaffold-app.js';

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

// ---------------------------------------------------------------------------
// An app that npm install has broken
// ---------------------------------------------------------------------------

/** What npm install took away in a real minimal app, and @getforma/core's alien-signals with it. */
const GONE = ['@babel/code-frame', '@babel/generator', '@babel/helper-globals', '@babel/helper-string-parser', '@babel/helper-validator-identifier', '@babel/parser', '@babel/template', '@babel/traverse', '@babel/types', '@jridgewell/gen-mapping', '@jridgewell/resolve-uri', '@jridgewell/sourcemap-codec', '@jridgewell/trace-mapping', 'alien-signals', 'debug', 'js-tokens', 'jsesc', 'ms', 'picocolors'];
/** What the two packages ask for, as they are published. */
const ASKS = { compiler: { '@babel/parser': '^7.29.8', '@babel/traverse': '^7.29.8', '@babel/types': '^7.29.8' }, build: { '@babel/parser': '^7.29.8', esbuild: '^0.28.1', 'smol-toml': '1.9.1' } };

interface State {
  compiler?: string;
  /** The lockfile; the damaged one without it. */
  lock?: string | null;
  /** Files in admin/, by their path there. */
  files?: Record<string, string>;
}
const damaged = () => {
  const lock = JSON.parse(starter('minimal', 'package-lock.json')) as { packages: Packages };
  for (const key of Object.keys(lock.packages)) if (GONE.includes(nameOf(key)) || /^node_modules\/@getforma\/compiler\//.test(key)) delete lock.packages[key];
  return JSON.stringify(lock, null, 2);
};

/** A minimal app whose installed compiler and build package do not find @babel/parser, by Node's own error. */
function app({ compiler = '3.2.0', lock = damaged(), files = {} }: State = {}): string {
  const root = scaffold('minimal');
  const admin = path.join(root, 'admin');
  const at = (...name: string[]) => path.join(admin, 'node_modules', ...name);
  for (const [name, version] of [['compiler', compiler], ['build', '3.2.0']] as const) {
    write(at('@getforma', name, 'package.json'), JSON.stringify({ name: `@getforma/${name}`, version, type: 'module', exports: { '.': { import: './dist/index.js' } }, dependencies: ASKS[name] }));
    write(at('@getforma', name, 'dist', 'index.js'), `import '@babel/parser';\n${name === 'compiler' ? FAKE_COMPILER : ''}`);
  }
  write(at('smol-toml', 'package.json'), '{"version":"1.9.1"}');
  write(at('esbuild', 'package.json'), '{"version":"0.28.2","main":"lib/main.js"}');
  write(at('esbuild', 'lib', 'main.js'), FAKE_ESBUILD);
  const pkg = JSON.parse(readFileSync(path.join(admin, 'package.json'), 'utf8'));
  write(path.join(admin, 'package.json'), JSON.stringify({ ...pkg, scripts: { 'build:ssr': 'node build-fake.mjs' } }, null, 2));
  write(path.join(admin, 'build-fake.mjs'), "import '@getforma/build';\n");
  if (lock === null) rmSync(path.join(admin, 'package-lock.json'));
  else write(path.join(admin, 'package-lock.json'), lock);
  for (const [name, text] of Object.entries(files)) write(path.join(admin, name), text);
  return root;
}

/** The packages come back, as an install brings them. */
function mend(root: string): void {
  for (const name of GONE) write(path.join(root, 'admin', 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '7.29.9', main: 'index.js' }));
  write(path.join(root, 'admin', 'node_modules', '@babel', 'parser', 'index.js'), 'module.exports = {};\n');
}

interface Refusal {
  code: string;
  message: string;
  next: string[];
}
const DOORS: Array<[string, (root: string) => Promise<Refusal>]> = [
  ['the shell', async (root) => JSON.parse((await forma(root, ['check', '--no-types', '--json'])).out)],
  ['forma mcp', async (root) => (await call(await connect(root), 'check', { noTypes: true })).structuredContent as unknown as Refusal],
];
const built = async (root: string, level: 'build' | 'full' = 'build') => (await verify(root, level)).data as VerifyData;

const REPAIR = 'npm i -D -E @getforma/compiler@3.2.1';
const REASON = '@babel/parser, which @getforma/compiler needs, is gone: npm install does that with a 3.2.0 starter';

describe('FORMA-684: an app that npm install has broken', () => {
  it.each(DOORS)('check, %s: CLI-003 with the one command that helps, and why', async (_door, check) => {
    const refused = await check(app());
    expect(refused).toMatchObject({ code: 'CLI-003', next: [`cd admin && ${REPAIR}`] });
    expect(refused.message).toBe(`${REASON}; run ${REPAIR} in admin/`);
  });

  it('from admin/ the command stands alone', async () => {
    const root = app();
    expect(JSON.parse((await forma(path.join(root, 'admin'), ['check', '--no-types', '--json'])).out)).toMatchObject({ code: 'CLI-003', next: [REPAIR], message: `${REASON}; run ${REPAIR}` });
  });

  it('a session of forma mcp goes on after the repair', async () => {
    const root = app();
    const at = (...name: string[]) => path.join(root, 'admin', 'node_modules', ...name);
    // The CLI as npm installs it, with its own two packages below it: the app has no @babel/parser.
    installCli(root);
    for (const name of ['zod', '@babel/parser']) {
      mkdirSync(path.dirname(at('@getforma', 'cli', 'node_modules', name)), { recursive: true });
      renameSync(at(name), at('@getforma', 'cli', 'node_modules', name));
    }
    const session = await mcpChild(root);
    try {
      const check = async () => (await session.call('check', { noTypes: true })).structuredContent;
      for (let i = 0; i < 2; i++) expect(await check()).toMatchObject({ code: 'CLI-003', next: [`cd admin && ${REPAIR}`] });
      mend(root);
      expect(await check()).toMatchObject({ ok: true, total: 0, layers: { compiler: 'ran' } });
      expect(await session.close()).toBe(0);
    } finally {
      await session.close();
    }
  }, 60_000);

  it('verify: the same in place of VERIFY-001, and then itself again', async () => {
    for (const level of ['build', 'full'] as const) {
      const data = await built(app(), level);
      expect(data).toMatchObject({ done: false, steps: { build: 'failed' }, diagnostics: [{ layer: 'build', code: 'CLI-003', severity: 'error', message: `${REASON}; run ${REPAIR} in admin/`, fix: 'Run the next line: npm install and npm ci do not help here.' }] });
      expect(data.total).toBe(1);
      expect(data.next).toEqual([`cd admin && ${REPAIR}`, `cd admin && npx --offline --no-install @getforma/cli verify ${level}`]);
    }
  }, 60_000);

  it.each(DOORS)("through the helpers for install lines, %s: where npm leaves dev dependencies out, and where node_modules is a link to another checkout's", async (_door, check) => {
    expect((await check(app({ files: { '.npmrc': 'omit=dev\n' } }))).next).toEqual([`cd admin && ${REPAIR} --include=dev`]);
    const root = app();
    const [own, other] = [path.join(root, 'admin', 'node_modules'), path.join(tempDir(), 'main', 'admin', 'node_modules')];
    mkdirSync(path.dirname(other), { recursive: true });
    renameSync(own, other);
    symlinkSync(other, own, 'junction');
    const run = `node -e "fs.unlinkSync('node_modules')" && ${REPAIR}`;
    expect(await check(root)).toMatchObject({ next: [`cd admin && ${run}`], message: `${REASON}; admin/node_modules is a link to another folder, and the next line gives this app an install of its own; run ${run} in admin/` });
  });

  it.each([
    // An install that was cut short: the lockfile is whole, and npm ci brings all of it.
    ["the starter's lockfile, which is complete", { lock: starter('minimal', 'package-lock.json') }, 'npm ci'],
    // The newest Babel does this compiler no harm.
    ['compiler 3.2.1', { compiler: '3.2.1' }, 'npm install'],
    ['a release candidate, beside which npm refuses compiler 3.2.1', { compiler: '3.2.0-rc.3' }, 'npm install'],
    ['no lockfile', { lock: null }, 'npm install'],
    ['pnpm', { lock: null, files: { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'node_modules/.modules.yaml': '' } }, 'pnpm install --force'],
    ['yarn 1', { lock: null, files: { 'yarn.lock': '# yarn lockfile v1\n' } }, 'yarn install --check-files'],
  ] as Array<[string, State, string]>)('control: %s keeps its line, in verify too', async (_case, state, line) => {
    const root = app(state);
    for (const [, check] of DOORS) {
      const refused = await check(root);
      expect(refused).toMatchObject({ code: 'CLI-003', message: `the installed @getforma/compiler failed to load (Error); run ${line} in admin/`, next: [`cd admin && ${line}`] });
    }
    const data = await built(root);
    expect(data.diagnostics).toMatchObject([{ code: 'CLI-003', message: `@babel/parser, which @getforma/compiler needs, is gone from node_modules; run ${line} in admin/` }]);
    expect(data.next).toEqual([`cd admin && ${line}`, 'cd admin && npx --offline --no-install @getforma/cli verify build']);
  }, 60_000);

  it('control: packages that are not installed yet, and an error of the build itself, keep their lines', async () => {
    const fresh = app();
    rmSync(path.join(fresh, 'admin', 'node_modules'), { recursive: true });
    const refused = await DOORS[0][1](fresh);
    expect(refused).toMatchObject({ code: 'CLI-003', next: ['cd admin && npm install'], message: expect.stringContaining('Forma is not installed in admin/: missing @getforma/core, @getforma/build') });
    // All packages are there: what the script prints is its own.
    const own = app({ files: { 'build-fake.mjs': "import 'no-such-package';\n" } });
    mend(own);
    expect((await built(own)).diagnostics).toMatchObject([{ code: 'VERIFY-001', message: expect.stringContaining("Cannot find package 'no-such-package'") }]);
  }, 60_000);

  it('a healthy app hears nothing of it', async () => {
    const root = app({ lock: lockfile('minimal') });
    mend(root);
    for (const [, check] of DOORS) expect(await check(root)).toMatchObject({ ok: true, total: 0, layers: { compiler: 'ran' } });
    // The script ends without a manifest, which is all that verify finds.
    expect((await built(root)).diagnostics).toMatchObject([{ code: 'CLI-007' }]);
  }, 60_000);
});
