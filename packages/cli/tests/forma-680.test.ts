// FORMA-680, item 1: @getforma/router 3.2.0 takes what a visitor does for a
// reload loop (FORMA-658), and 3.2.1 repairs it. create-app 3.2.0, which forma
// new runs, still makes apps with 3.2.0. So forma new puts 3.2.1 in its place,
// and an app that has 3.2.0 hears of it: CHECK-105, a note, in forma check, and
// one line in forma verify and forma info.
//
// Tried for real on 2027-01-01, with the published packages:
// - What visitors see, in Chrome, on both starters that have the router. With
//   3.2.0 a page that Rust renders goes blank on the second return to its tab,
//   the second Back after a reload changes the address and leaves the old page,
//   and the second click on a link outside the routes does nothing. A page that
//   the browser renders does not go blank. With 3.2.1 none of it happens.
// - `npm i @getforma/router@3.2.1` in an app of each starter that has the CLI
//   changes the range (to ^3.2.1), and the version, resolved and integrity of
//   the router in the lockfile, and nothing else: forma new writes the same.
// - In an app of a release candidate npm refuses that command (ERESOLVE): the
//   router asks for @getforma/core ^3.2.0, and the app has 3.2.0-rc.3.
//
// The starters here are those of the pinned create-app, which needs no network.

import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { explainOwnCode } from '../src/commands/explain.js';
import { infoCommand, type InfoData } from '../src/commands/info.js';
import { createAppBin, newCommand, newSeams, type NewData } from '../src/commands/new.js';
import { loadBundle } from '../src/core/knowledge.js';
import { MESSAGE_CAP, type CheckData } from '../src/core/render.js';
import { ownVersion } from '../src/core/versions.js';
import { tsOnlyApp, stackApp, stubCargo, verify, WRITES_MANIFEST } from './bugbash/r3-verify-app.js';
import { install, makeTsOnly, tempDir, write, type Installed } from './fixtures.js';
import { DOORS } from './lint-app.js';
import { forma, scaffold } from './scaffold-app.js';

/** As npm has the two releases. Written out here, so that a slip in the source does not pass. */
const OLD = 'sha512-NNxbHjEdOyFabeGQPF0cyS7zeEEL4nWX2zKFkvzQETqwd6kAe5Y+c50ACG/573xzdCwAoRBZyXbrmbzrVjY+EA==';
const NEW = 'sha512-tSuaHxdETQRa6ZeVpFBcjKrLQZ1rJSp4NWDWCkpfO8fAfPVjLnZGLdmvDdlX3XHRHIK9QZecyQuvxb2HBrh0qQ==';
const tarball = (version: string) => `"resolved": "https://registry.npmjs.org/@getforma/router/-/router-${version}.tgz",`;

const WITH_ROUTER = ['native-router', 'dashboard'] as const;
const FILES = ['package.json', 'package-lock.json'] as const;

// ---------------------------------------------------------------------------
// forma new
// ---------------------------------------------------------------------------

const DONE = "admin/package.json and admin/package-lock.json have @getforma/router 3.2.1: the starter's 3.2.0 has faults that visitors see (forma explain CHECK-105). Commit both files.";
const BY_HAND = (flags = '') => `The starter's @getforma/router 3.2.0 has faults that visitors see (forma explain CHECK-105). After npm ci, run npm i @getforma/router@3.2.1${flags} in admin/.`;

/** A file of a starter, as create-app ships it. */
const starter = (template: string, name: string) => readFileSync(path.join(path.dirname(createAppBin()), '..', 'templates', template, 'admin', name), 'utf8');

/** The lines that differ between two texts, as [before, after]. They have as many lines, and no other byte differs. */
function changed(before: string, after: string): string[][] {
  const [a, b] = [before.split('\n'), after.split('\n')];
  expect(b).toHaveLength(a.length);
  return a.flatMap((line, i) => (line === b[i] ? [] : [[line.trim(), b[i].trim()]]));
}

describe('FORMA-680: forma new', () => {
  const GIT = { GIT_AUTHOR_NAME: 'forma-cli-test', GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid', GIT_COMMITTER_NAME: 'forma-cli-test', GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid' };
  beforeEach(() => {
    for (const [name, value] of Object.entries(GIT)) vi.stubEnv(name, value);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const make = async (cwd: string, template: string, ...more: string[]) => {
    const r = await forma(cwd, ['new', 'shop', '--template', template, ...more, '--json']);
    expect(r).toMatchObject({ exit: 0, err: '' });
    return JSON.parse(r.out) as NewData;
  };
  const made = (cwd: string, name: string) => readFileSync(path.join(cwd, 'shop', 'admin', name), 'utf8');

  it.each(WITH_ROUTER)('%s: router 3.2.1 in both files, and not one other byte of them changes', async (template) => {
    const cwd = tempDir();
    const data = await make(cwd, template);
    const range = ['"@getforma/router": "^3.2.0"', '"@getforma/router": "^3.2.1"'];
    expect(changed(starter(template, 'package.json'), made(cwd, 'package.json'))).toEqual([range]);
    expect(changed(starter(template, 'package-lock.json'), made(cwd, 'package-lock.json'))).toEqual([
      range,
      ['"version": "3.2.0",', '"version": "3.2.1",'],
      [tarball('3.2.0'), tarball('3.2.1')],
      [`"integrity": "${OLD}"`, `"integrity": "${NEW}"`],
    ]);
    // What changed in the lockfile is the router's: the entry of no other package.
    const { packages } = JSON.parse(made(cwd, 'package-lock.json'));
    expect(packages['node_modules/@getforma/router']).toEqual({
      version: '3.2.1',
      resolved: 'https://registry.npmjs.org/@getforma/router/-/router-3.2.1.tgz',
      license: 'MIT',
      peerDependencies: { '@getforma/core': '^3.2.0' },
      engines: { node: '>=22' },
      integrity: NEW,
    });
    expect(packages[''].dependencies).toEqual({ '@getforma/core': '^3.2.0', '@getforma/router': '^3.2.1' });
    // The answer says it in one line, and names the files that are not in create-app's commit.
    expect(data.files).toEqual(['shop/admin/package.json', 'shop/admin/package-lock.json']);
    expect(data.steps).toEqual([DONE, expect.stringMatching(/^The first verification compiles Rust/)]);
    const git = (...args: string[]) => spawnSync('git', args, { cwd: path.join(cwd, 'shop'), encoding: 'utf8' });
    if (git('rev-parse', 'HEAD').status === 0) {
      expect(git('status', '--porcelain').stdout.split('\n').filter(Boolean).sort()).toEqual([' M admin/package-lock.json', ' M admin/package.json']);
      expect(git('rev-list', '--count', 'HEAD').stdout.trim()).toBe('1');
    }
  });

  it("with --agents: the client's files and steps come first, and the text has the same one line", async () => {
    const cwd = tempDir();
    const r = await forma(cwd, ['new', 'shop', '--template', 'native-router', '--agents', 'claude']);
    expect(r).toMatchObject({ exit: 0, err: '' });
    const lines = r.out.split('\n');
    expect(lines.filter((line) => line.startsWith('  written ')).map((line) => line.trim().split(/ +/)[1])).toEqual([
      'shop/AGENTS.md', 'shop/CLAUDE.md', 'shop/.mcp.json', 'shop/admin/.mcp.json', 'shop/admin/package.json', 'shop/admin/package-lock.json',
    ]);
    const steps = lines.filter((line) => line.startsWith('step: '));
    expect(steps).toHaveLength(3);
    expect(steps[1]).toBe(`step: ${DONE}`);
    expect(r.out.match(/@getforma\/router/g)).toHaveLength(1);
  });

  it('minimal has no router: both files are the starter\'s, and no line speaks of it', async () => {
    const cwd = tempDir();
    const data = await make(cwd, 'minimal');
    for (const name of FILES) expect(made(cwd, name)).toBe(starter('minimal', name));
    expect(data.files).toEqual([]);
    expect(JSON.stringify(data)).not.toMatch(/router/);
  });

  /** create-app as it is, and then `edit` on the new admin/, as a git hook of the user's could change it. */
  function afterCreateApp(cwd: string, edit: (admin: string) => void): void {
    vi.spyOn(newSeams, 'spawn').mockImplementation(((command: string, args: string[], options: object) => {
      spawnSync(command, args, options);
      edit(path.join(cwd, 'shop', 'admin'));
      return spawn(command, ['-e', ''], options);
    }) as unknown as typeof spawn);
  }
  const replace = (name: string, from: string, to: string) => (admin: string) => {
    const text = readFileSync(path.join(admin, name), 'utf8');
    expect(text).toContain(from);
    writeFileSync(path.join(admin, name), text.replace(from, () => to));
  };

  it.each([
    ['another range in package.json', replace('package.json', '"@getforma/router": "^3.2.0"', '"@getforma/router": "=3.2.0"')],
    ['package.json names it a second time', replace('package.json', '"engines": {', '"overrides": {\n    "@getforma/router": "^3.2.0"\n  },\n  "engines": {')],
    ['another range at the root of the lockfile', replace('package-lock.json', '"@getforma/router": "^3.2.0"', '"@getforma/router": "3.2.0"')],
    ['another archive in the lockfile', replace('package-lock.json', OLD, `${OLD.slice(0, -4)}AA==`)],
    ['one field more in its entry', replace('package-lock.json', tarball('3.2.0'), `${tarball('3.2.0')}\n      "peer": true,`)],
    ['no lockfile', (admin: string) => rmSync(path.join(admin, 'package-lock.json'))],
  ])('%s: nothing is written, and a step gives the command', async (_case, edit) => {
    const cwd = tempDir();
    const admin = path.join(cwd, 'shop', 'admin');
    afterCreateApp(cwd, (at) => {
      edit(at);
      cpSync(at, path.join(cwd, 'before'), { recursive: true });
    });
    const data = await make(cwd, 'native-router');
    expect(spawnSync('diff', ['-r', path.join(cwd, 'before'), admin], { encoding: 'utf8' }).stdout).toBe('');
    expect(data).toMatchObject({ ok: true, files: [], steps: [BY_HAND(), expect.any(String)] });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder that cannot be written to: the app is there, nothing is half-written, exit 0', async () => {
    const cwd = tempDir();
    const admin = path.join(cwd, 'shop', 'admin');
    afterCreateApp(cwd, (at) => chmodSync(at, 0o555));
    try {
      const data = await make(cwd, 'dashboard');
      for (const name of FILES) expect(made(cwd, name)).toBe(starter('dashboard', name));
      expect(data).toMatchObject({ ok: true, files: [], steps: [BY_HAND(), expect.any(String)] });
    } finally {
      chmodSync(admin, 0o755);
    }
  });

  it('the command of that step brings dev dependencies too where npm leaves them out', async () => {
    const cwd = tempDir();
    afterCreateApp(cwd, (admin) => rmSync(path.join(admin, 'package-lock.json')));
    const { data } = await newCommand.run({ name: 'shop', template: 'dashboard' }, { cwd, cliVersion: ownVersion(), env: { ...process.env, NODE_ENV: 'production' } });
    expect(data.steps[0]).toBe(BY_HAND(' --include=dev'));
  });
});

// ---------------------------------------------------------------------------
// forma check, forma verify, forma info
// ---------------------------------------------------------------------------

const FAULTS = (version = '3.2.0') =>
  `With @getforma/router ${version}, a page that Rust renders can go blank when its reader comes back to the tab, Back after a reload can show the wrong page, and a link to an address outside the router's routes works once in a tab`;
const MEANT = 'This one update is meant for apps of Forma 3.2.0, in spite of the rule never to change Forma versions, and leaves every other package as it is.';
const FIX = (command: string) => `Run \`${command}\`, then build and deploy the app again. ${MEANT}`;
const LINE = (then: string, version = '3.2.0') => `@getforma/router ${version} has faults that visitors see. 3.2.1 repairs them and is meant for every app of Forma 3.2.0 (CHECK-105): ${then}`;
const ADD = 'npm i @getforma/router@3.2.1';
const FROM_ROOT = 'npm --prefix admin i @getforma/router@3.2.1';

/** An app of a starter as create-app makes it, with Forma's packages installed: router 3.2.0, as its lockfile has it. */
function app(template: 'minimal' | 'native-router' | 'dashboard', installed: Installed = {}): string {
  const root = scaffold(template);
  install(path.join(root, 'admin'), { router: '3.2.0', ...installed });
  return root;
}
const notes = (data: CheckData) => data.diagnostics.filter((d) => d.code === 'CHECK-105');
const check = async (cwd: string) => JSON.parse((await forma(cwd, ['check', '--no-types', '--json'])).out) as CheckData;
const info = (cwd: string) => (infoCommand.run({}, { cwd, cliVersion: ownVersion() }) as { data: InfoData }).data;
const line = (lines: readonly string[] = []) => lines.filter((text) => text.includes('@getforma/router'));

describe.each(DOORS)('FORMA-680: CHECK-105, %s', (_door, door) => {
  it.each([['native-router', 11], ['dashboard', 12]] as const)('the %s starter, as create-app makes it: one note, at the router in package.json', async (template, at) => {
    const data = await door(app(template));
    expect(data).toMatchObject({ ok: true, total: 1, next: ['forma verify full', expect.any(String)] });
    expect(data.diagnostics).toEqual([
      {
        layer: 'lint',
        code: 'CHECK-105',
        severity: 'note',
        page: '',
        file: 'admin/package.json',
        line: at,
        column: 5,
        title: '@getforma/router 3.2.0 has faults that visitors see',
        message: FAULTS(),
        why: expect.stringContaining('Recovery stopped. Refresh this page'),
        fix: FIX(FROM_ROOT),
        doc: { see: 'forma explain CHECK-105' },
      },
    ]);
  });

  it.each(['3.2.0-rc.1', '3.2.0-rc.3'])('router %s, a release candidate, has them too', async (router) => {
    expect(notes(await door(app('native-router', { router })))).toMatchObject([{ severity: 'note', message: FAULTS(router), fix: FIX(FROM_ROOT) }]);
  });

  it.each([
    ['router 3.2.1', () => app('native-router', { router: '3.2.1' })],
    ['a later router', () => app('dashboard', { router: '3.2.2' })],
    ['a router that is not installed', () => scaffold('native-router')],
    ['an app without the router', () => scaffold('minimal')],
    ['a router that package.json does not name', () => app('minimal')],
  ])('control: %s, and nobody hears of it', async (_case, make) => {
    const root = make();
    expect(await door(root)).toMatchObject({ ok: true, total: 0 });
    expect(line(info(root).info)).toEqual([]);
  });
});

describe('FORMA-680: the place and the command', () => {
  const PKG = (fields: object) => JSON.stringify({ private: true, ...fields }, null, 2);
  it.each([
    ['devDependencies, below an override of the same name', PKG({ overrides: { '@getforma/router': '^3.2.0' }, devDependencies: { '@getforma/router': '^3.2.0' } }), 7, 5],
    ['Windows line ends and a byte order mark', `\uFEFF${PKG({ dependencies: { '@getforma/core': '^3.2.0', '@getforma/router': '^3.2.0' } }).replaceAll('\n', '\r\n')}`, 5, 5],
    ['all on one line', '{"dependencies":{"@getforma/router":"^3.2.0"}}', 1, 18],
    ['the name also in a script', PKG({ scripts: { why: 'npm ls "@getforma/router"' }, dependencies: { '@getforma/router': '^3.2.0' } }), 7, 5],
  ])('%s', async (_case, text, at, column) => {
    const root = app('native-router');
    write(path.join(root, 'admin', 'package.json'), text);
    expect(notes(await check(root))).toMatchObject([{ file: 'admin/package.json', line: at, column }]);
  });

  it('a package.json that is no JSON object names no router', async () => {
    for (const text of ['{ "dependencies": { "@getforma/router": ', 'null\n', '[]', '{"dependencies":["@getforma/router"]}', '{"dependencies":null}']) {
      const root = app('native-router');
      write(path.join(root, 'admin', 'package.json'), text);
      expect(notes(await check(root)), text).toEqual([]);
    }
  });

  it('a TypeScript-only app, with and without a build.ts', async () => {
    const root = makeTsOnly(tempDir(), { core: '3.2.0', build: '3.2.0', router: '3.2.0' });
    write(path.join(root, 'package.json'), PKG({ dependencies: { '@getforma/core': '^3.2.0', '@getforma/router': '^3.2.0' } }));
    const found = [{ file: 'package.json', line: 5, column: 5, severity: 'note', fix: FIX(ADD) }];
    expect(notes(await check(root))).toMatchObject(found);
    write(path.join(root, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ entryPoints: [], routes: {}, outputDir: 'dist' });\n");
    expect(notes(await check(root))).toMatchObject(found);
  });

  it.each([
    ['npm, from admin/', {}, ADD, 'admin'],
    ['npm that leaves dev dependencies out', { '.npmrc': 'omit=dev\n' }, `${FROM_ROOT} --include=dev`, ''],
    ['pnpm', { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'node_modules/.modules.yaml': '' }, 'cd admin && pnpm add @getforma/router@3.2.1', ''],
    ['yarn 1', { 'yarn.lock': '# yarn lockfile v1\n', 'node_modules/.yarn-integrity': '' }, 'cd admin && yarn add @getforma/router@3.2.1', ''],
    ['yarn 4', { 'yarn.lock': '__metadata:\n  version: 8\n', 'node_modules/.yarn-state.yml': '' }, 'cd admin && yarn add @getforma/router@3.2.1', ''],
  ])('by %s: the command of whoever installed the app, for the folder that forma runs in', async (_by, files, command, from) => {
    const root = app('dashboard');
    for (const [name, text] of Object.entries(files)) write(path.join(root, 'admin', name), text);
    const cwd = path.join(root, from);
    expect(notes(await check(cwd))).toMatchObject([{ fix: FIX(command) }]);
    expect(line(info(cwd).info)).toEqual([LINE(command)]);
  });

  /** Moves a folder of the app to another checkout, and leaves a link to it. */
  const linked = (root: string, folder: string) => {
    const to = path.join(tempDir(), 'main', folder);
    mkdirSync(path.dirname(to), { recursive: true });
    write(path.join(to, '..', '..', 'main', 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n');
    renameSync(path.join(root, folder), to);
    symlinkSync(to, path.join(root, folder), 'junction');
    return root;
  };

  it("another checkout's packages: the link goes first, and where admin/ itself is one there is no command", async () => {
    const scope = linked(app('native-router'), 'admin/node_modules/@getforma');
    const unlink = `cd admin && node -e "fs.unlinkSync('node_modules/@getforma')" && ${ADD}`;
    expect(notes(await check(scope))).toMatchObject([{ fix: `admin/node_modules/@getforma is a link to another folder, and the next line gives this app an install of its own. ${FIX(unlink)}` }]);
    expect(line(info(scope).info)).toEqual([LINE(unlink)]);

    const admin = linked(app('native-router'), 'admin');
    const [note] = notes(await check(admin));
    const words = "Replace the link admin/ with a folder of the app's own, or run forma in the checkout that it leads to";
    expect(note.fix).toBe(`admin/ is a link to another folder, and an install there would change that folder, not this app. ${words}. ${MEANT}`);
    expect(line(info(admin).info)).toEqual([LINE(words)]);
  });

  it('an app whose @getforma/core is a release candidate, for which npm refuses the command: what comes first', async () => {
    const root = app('native-router', { core: '3.2.0-rc.3', build: '3.2.0-rc.3', router: '3.2.0-rc.3' });
    const first = 'bring the app from its release candidate to Forma 3.2.0, packages and crates together';
    const [note] = notes(await check(root));
    expect(note).toMatchObject({ severity: 'note', message: FAULTS('3.2.0-rc.3') });
    expect(note.fix).toBe(`First ${first}: router 3.2.1 needs @getforma/core 3.2.0. forma check then gives the command for the router.`);
    expect(line(info(root).info)).toEqual([LINE(`first ${first}`, '3.2.0-rc.3')]);
  });
});

describe('FORMA-680: forma verify and forma info', () => {
  const named = (root: string, npmDir = root) => {
    const file = path.join(npmDir, 'package.json');
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    write(file, JSON.stringify({ ...pkg, dependencies: { ...pkg.dependencies, '@getforma/router': '^3.2.0' } }));
    install(npmDir, { router: '3.2.0' });
    return root;
  };

  it('verify full is done, exit 0, with one info line; verify build has it too', async () => {
    const root = tsOnlyApp(WRITES_MANIFEST());
    named(root);
    for (const level of ['full', 'build'] as const) {
      const r = await verify(root, level);
      expect(r).toMatchObject({ exit: 0, data: { done: level === 'full', ok: true, total: 0, diagnostics: [] } });
      expect(line(r.data.info)).toEqual([LINE(ADD)]);
    }
    install(root, { router: '3.2.1' });
    expect(line((await verify(root, 'full')).data.info)).toEqual([]);
  }, 60_000);

  it('a run that fails has the line too', async () => {
    const root = stackApp('process.exit(1)');
    named(root, path.join(root, 'admin'));
    const r = await verify(root, 'full', stubCargo('exit 9'));
    expect(r).toMatchObject({ exit: 2, data: { done: false, steps: { build: 'failed' } } });
    expect(line(r.data.info)).toEqual([LINE(FROM_ROOT)]);
  }, 60_000);

  it('info: one line beside the versions, exit 0, and none for versions that do not match', async () => {
    const root = app('dashboard');
    const r = await forma(root, ['info']);
    expect(r.exit).toBe(0);
    expect(r.out).toContain('router 3.2.0');
    expect(line(r.out.split('\n').filter((text) => text.startsWith('info: ')))).toEqual([`info: ${LINE(FROM_ROOT)}`]);
    install(path.join(root, 'admin'), { core: '3.1.0' });
    expect(line(info(root).info)).toEqual([]);
  });

  it('the line is whole with the longest command that one linked folder and npm\'s settings make', async () => {
    const long = LINE(`cd admin && node -e "fs.unlinkSync('node_modules/@getforma')" && ${ADD} --include=dev`);
    expect(long.length).toBeLessThanOrEqual(MESSAGE_CAP);
  });
});

describe('FORMA-680: forma explain CHECK-105', () => {
  it('what visitors see, that it is a note, and the command with its exception to the rule', async () => {
    const data = explainOwnCode(loadBundle('3.2.0'), 'CHECK-105')!;
    expect(data).toMatchObject({ code: 'CHECK-105', family: 'CHECK', title: '@getforma/router 3.2.0 has faults that visitors see' });
    for (const part of ['go blank', 'Back after a reload', 'outside the routes', 'release candidates', 'note (exit 0']) expect(data.why, part).toContain(part);
    for (const part of [`\`${ADD}\``, 'admin/', MEANT]) expect(data.fix, part).toContain(part);
    expect(await forma(tempDir(), ['explain', 'check-105'])).toMatchObject({ exit: 0, out: expect.stringMatching(/^CHECK-105 \(CHECK\): @getforma\/router 3\.2\.0 has faults/) });
  });
});
