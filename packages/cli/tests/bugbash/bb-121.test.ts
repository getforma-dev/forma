// BB-121 (bug bash round 4): @babel/traverse 7.29.16 and later say that every
// import is reassigned, and @getforma/compiler 3.2.0 takes them at their word,
// so it refuses every page with BUILD-611. No 3.2.x runtime patch can ship, so
// the CLI says it: check and verify give one CLI-001 in place of the false
// findings, and info a line, with the install that clears it.

import { mkdirSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, infoText } from '../../src/commands/info.js';
import type { CliRefusal } from '../../src/core/codes.js';
import { MESSAGE_CAP } from '../../src/core/render.js';
import { BUILD_TS, FAKE_COMPILER, installFakeToolchain, makeCheckApp } from '../check-fixtures.js';
import { install, makeTsOnly, tempDir, write } from '../fixtures.js';
import { checkBin, installCli, mcpChild } from './r3-fixtures.js';
import { CLI, MANIFEST, stackApp, tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const NEXT = 'cd admin && npm install --save-dev --save-exact @babel/traverse@7.29.15';
const says = (version: string, rest: string) => `@babel/traverse ${version} does not work with @getforma/compiler 3.2.0: it refuses pages that are right (BUILD-611); run the next line${rest}`;
const PAGE = "import { mount } from '@getforma/core';\n";
const REFUSED = `${PAGE}// throw: BUILD-611 3 7 the core mount import must be called directly\n`;

const HOISTED = ['@babel', 'traverse'];
const NESTED = ['@getforma', 'compiler', 'node_modules', '@babel', 'traverse'];

/** Installs a @babel/traverse of this version in the npm folder, where npm hoists it or under the compiler. */
function babel(npmDir: string, version: string, at: readonly string[] = HOISTED): void {
  write(path.join(npmDir, 'node_modules', ...at, 'package.json'), JSON.stringify({ name: '@babel/traverse', version }));
}

/** A stack app for check, whose home page the compiler refuses. */
function checkApp(version: string, home = REFUSED): { root: string; admin: string } {
  const root = makeCheckApp(tempDir(), { home });
  const admin = path.join(root, 'admin');
  babel(admin, version);
  return { root, admin };
}

/** check's answer: its findings' codes, or its refusal. */
async function check(root: string): Promise<string[] | CliRefusal> {
  try {
    const r = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI });
    return r.data.diagnostics.map((d) => d.code);
  } catch (err) {
    return err as CliRefusal;
  }
}

describe('BB-121: check, with a Babel the compiler misreads', () => {
  it.each(['7.29.16', '7.29.18', '7.30.0'])('%s: one CLI-001 stands in place of the findings', async (version) => {
    const { root } = checkApp(version);
    const err = (await check(root)) as CliRefusal;
    expect([err.code, err.exit]).toEqual(['CLI-001', 3]);
    expect(err.message).toBe(says(version, ', then forma check again'));
    expect(err.message.length).toBeLessThan(MESSAGE_CAP);
    expect(err.next).toEqual([NEXT]);
    const bin = checkBin(root);
    expect(bin.exit).toBe(3);
    expect(bin.body).toMatchObject({ ok: false, code: 'CLI-001', message: err.message, next: [NEXT] });
  }, 60_000);

  it.each(['7.29.15', '7.29.16-rc.1', '8.0.0', '17.29.16', 'latest'])('%s is not that pair', async (version) => {
    expect(await check(checkApp(version).root)).toEqual(['BUILD-611']);
  });

  it("the compiler's own copy is the one it loads", async () => {
    const good = checkApp('7.29.18');
    babel(good.admin, '7.29.15', NESTED);
    expect(await check(good.root)).toEqual(['BUILD-611']);
    const bad = checkApp('7.29.15');
    babel(bad.admin, '7.29.18', NESTED);
    expect(((await check(bad.root)) as CliRefusal).code).toBe('CLI-001');
  });

  it('another compiler, or a package.json that cannot be read, is not that pair', async () => {
    const other = checkApp('7.29.18');
    const pkg = { name: '@getforma/compiler', version: '3.2.1', type: 'module', exports: { '.': { import: './dist/index.js' } } };
    write(path.join(other.admin, 'node_modules', '@getforma', 'compiler', 'package.json'), JSON.stringify(pkg));
    expect(await check(other.root)).toEqual(['BUILD-611']);
    const folder = checkApp('7.29.18');
    mkdirSync(path.join(folder.admin, 'node_modules', ...NESTED, 'package.json'), { recursive: true });
    expect(await check(folder.root)).toEqual(['BUILD-611']);
    expect(await check(makeCheckApp(tempDir(), { home: REFUSED }))).toEqual(['BUILD-611']);
  });

  it('no BUILD error: the answer is as it was', async () => {
    expect(await check(checkApp('7.29.18', PAGE).root)).toEqual([]);
    expect(await check(checkApp('7.29.18', `${PAGE}// note: BUILD-205 2 1 a note\n`).root)).toEqual(['BUILD-205']);
    expect(await check(checkApp('7.29.18', `${PAGE}// esbuild: 2 1 a syntax error\n`).root)).toEqual(['CHECK-001']);
  });

  it('a TypeScript-only app: its own folder', async () => {
    const root = makeTsOnly(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
    installFakeToolchain(root);
    write(path.join(root, 'build.ts'), BUILD_TS);
    write(path.join(root, 'src', 'home', 'app.tsx'), REFUSED);
    write(path.join(root, 'src', 'about', 'app.tsx'), PAGE);
    babel(root, '7.29.18');
    expect(((await check(root)) as CliRefusal).message).toBe(says('7.29.18', ' in the app root, then forma check again'));
  });

  it('forma mcp: the same, and the check after the next line answers in the same session', async () => {
    const { root, admin } = checkApp('7.29.18', PAGE);
    // A compiler that loads the Babel it finds, as the real one does: once in a process.
    const modules = path.join(admin, 'node_modules');
    const compiler = FAKE_COMPILER.replace("const src = readFileSync(options.entryPoint, 'utf8');", "const src = readFileSync(options.entryPoint, 'utf8') + refusal;");
    write(path.join(modules, '@getforma', 'compiler', 'dist', 'index.js'), `import refusal from '@babel/traverse';\n${compiler}`);
    write(path.join(modules, ...HOISTED, 'index.js'), "module.exports = '// throw: BUILD-611 3 7 the core mount import';\n");
    installCli(root);
    const session = await mcpChild(root);
    try {
      for (let i = 0; i < 2; i++) {
        const refused = await session.call('check', { noTypes: true });
        expect(refused.isError).toBe(true);
        expect(refused.structuredContent).toMatchObject({ code: 'CLI-001', message: says('7.29.18', ', then forma check again'), next: [NEXT] });
      }
      babel(admin, '7.29.15');
      write(path.join(modules, ...HOISTED, 'index.js'), "module.exports = '';\n");
      const repaired = await session.call('check', { noTypes: true });
      expect(repaired.structuredContent).toMatchObject({ ok: true, total: 0, layers: { compiler: 'ran' } });
    } finally {
      await session.close();
    }
  }, 60_000);
});

/** A build script that fails with the compiler's refusal of two pages. */
const BUILD_FAILS = `console.error(process.cwd() + '/src/home/app.tsx:2:1  BUILD-611  the core mount import must be called directly');
console.error('(page about)  BUILD-611  the mount callback is not a function');
process.exit(1);
`;

/** Moves a package of the npm folder's node_modules to `to`, and links it back, as pnpm does. */
function linkTo(npmDir: string, name: readonly string[], to: string): void {
  const at = path.join(npmDir, 'node_modules', ...name);
  mkdirSync(path.dirname(to), { recursive: true });
  renameSync(at, to);
  symlinkSync(to, at, 'junction');
}

/** Puts the compiler and its Babel where pnpm does: node_modules/.pnpm/<name>@<version>/node_modules, with links. Its lockfile is in `lockDir`. */
function pnpm(npmDir: string, version: string, lockDir = npmDir): void {
  const store = path.join(npmDir, 'node_modules', '.pnpm');
  const beside = path.join(store, '@getforma+compiler@3.2.0', 'node_modules');
  linkTo(npmDir, ['@getforma', 'compiler'], path.join(beside, '@getforma', 'compiler'));
  const at = path.join(store, `@babel+traverse@${version}`, 'node_modules', '@babel', 'traverse');
  write(path.join(at, 'package.json'), JSON.stringify({ name: '@babel/traverse', version }));
  mkdirSync(path.join(beside, '@babel'), { recursive: true });
  symlinkSync(at, path.join(beside, '@babel', 'traverse'), 'junction');
  write(path.join(lockDir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
}

describe('BB-121: an app installed with pnpm or yarn, which do not read package-lock.json', () => {
  const PNPM_NEXT =
    "Add overrides: { '@babel/traverse': 7.29.15 } to the workspace's pnpm-workspace.yaml (in no pnpm workspace: to one beside package.json; make the file if there is none), then run pnpm install --no-frozen-lockfile in admin/ (pnpm 10.6 or later)";
  const YARN_NEXT = 'cd admin && npm pkg set resolutions.@babel/traverse=7.29.15 && yarn install --no-immutable';
  const follow = (rest: string) => says('7.29.18', ` in ${rest}`).replace('run the next line', 'follow the next line');
  const pnpmApp = (version: string) => {
    const root = makeCheckApp(tempDir(), { home: REFUSED });
    pnpm(path.join(root, 'admin'), version);
    return { root, admin: path.join(root, 'admin') };
  };

  it('pnpm: the Babel in node_modules/.pnpm is the one the compiler loads, and the next line pins it there', async () => {
    const { root } = pnpmApp('7.29.18');
    const bin = checkBin(root);
    expect(bin.exit).toBe(3);
    expect(bin.body).toMatchObject({ ok: false, code: 'CLI-001', message: follow('admin/, then forma check again'), next: [PNPM_NEXT] });
    const { data } = await infoCommand.run({}, { cwd: root, cliVersion: CLI });
    expect(data.info).toContain(follow('admin/'));
    expect(data.next).toEqual([PNPM_NEXT]);
    const built = stackApp(BUILD_FAILS);
    pnpm(path.join(built, 'admin'), '7.29.18');
    const r = await verify(built, 'build');
    expect(r.data.diagnostics.map((d) => d.message)).toEqual([follow('admin/, then forma verify build again')]);
    expect(r.data.next).toEqual([PNPM_NEXT]);
  }, 60_000);

  // BB-115's own next line gives this install: virtualStoreDir: admin/node_modules/.pnpm. npm's line crashes in it.
  it.each([
    ['the app root', (root: string) => root],
    ['a folder above the app', (root: string) => path.dirname(root)],
  ])('a pnpm workspace, whose lockfile is in %s: the same line', async (_name, above) => {
    const root = makeCheckApp(path.join(tempDir(), 'app'), { home: REFUSED });
    write(path.join(above(root), 'pnpm-workspace.yaml'), 'packages: [admin]\nvirtualStoreDir: admin/node_modules/.pnpm\n');
    pnpm(path.join(root, 'admin'), '7.29.18', above(root));
    const err = (await check(root)) as CliRefusal;
    expect(err.message).toBe(follow('admin/, then forma check again'));
    expect(err.next).toEqual([PNPM_NEXT]);
  });

  it("pnpm: the app's own @babel/traverse is not the compiler's", async () => {
    const bad = pnpmApp('7.29.18');
    babel(bad.admin, '7.29.15');
    expect(((await check(bad.root)) as CliRefusal).code).toBe('CLI-001');
    const good = pnpmApp('7.29.15');
    babel(good.admin, '7.29.18');
    expect(await check(good.root)).toEqual(['BUILD-611']);
  });

  it('yarn: the next line is a resolution', async () => {
    const { root, admin } = checkApp('7.29.18');
    write(path.join(admin, 'yarn.lock'), '# yarn lockfile v1\n');
    const err = (await check(root)) as CliRefusal;
    expect(err.message).toBe(says('7.29.18', ', then forma check again'));
    expect(err.next).toEqual([YARN_NEXT]);
  });

  it("nothing outside the npm folder's node_modules is read", async () => {
    // Above it, where Node would look next.
    const above = makeCheckApp(tempDir(), { home: REFUSED });
    babel(above, '7.29.18');
    expect(await check(above)).toEqual(['BUILD-611']);
    // A link that leads out: the Babel, and the compiler with a Babel of its own.
    const out = checkApp('7.29.18');
    linkTo(out.admin, HOISTED, path.join(out.root, 'elsewhere', 'traverse'));
    expect(await check(out.root)).toEqual(['BUILD-611']);
    const moved = stackApp(BUILD_FAILS);
    const admin = path.join(moved, 'admin');
    install(admin, { compiler: '3.2.0' });
    babel(admin, '7.29.18', NESTED);
    linkTo(admin, ['@getforma', 'compiler'], path.join(moved, 'elsewhere', 'compiler'));
    expect((await verify(moved, 'build')).data.diagnostics.map((d) => d.code)).toEqual(['BUILD-611', 'BUILD-611']);
  }, 60_000);
});

describe('BB-121: verify, with a Babel the compiler misreads', () => {
  it.each(['build', 'full'] as const)('verify %s: one CLI-001 stands in place of the findings', async (level) => {
    const root = stackApp(BUILD_FAILS);
    babel(path.join(root, 'admin'), '7.29.18');
    const r = await verify(root, level);
    expect(r.data.diagnostics.map((d) => [d.layer, d.code, d.severity, d.message])).toEqual([['build', 'CLI-001', 'error', says('7.29.18', `, then forma verify ${level} again`)]]);
    expect(r.data.diagnostics[0].title).toBe('Version mismatch');
    expect(r.data.diagnostics[0].fix).toBeTruthy();
    expect(r.data.next).toEqual([NEXT]);
    expect(r.data.steps).toEqual({ build: 'failed' });
    expect(r.exit).toBe(3);
  }, 60_000);

  it('a TypeScript-only app: its own folder', async () => {
    const root = tsOnlyApp(BUILD_FAILS);
    install(root, { compiler: '3.2.0' });
    babel(root, '7.29.18');
    const r = await verify(root, 'build');
    expect(r.data.diagnostics.map((d) => d.message)).toEqual([says('7.29.18', ' in the app root, then forma verify build again')]);
  }, 60_000);

  it.each([
    ['another Babel', '7.29.15', BUILD_FAILS, ['BUILD-611', 'BUILD-611']],
    ['a failure with no BUILD code', '7.29.18', "console.error('Error: no');\nprocess.exit(1);\n", ['VERIFY-001']],
    ['a build that passes', '7.29.18', `${WRITES_MANIFEST()}console.error('(page about)  BUILD-205  a note');\n`, ['BUILD-205']],
  ])('%s: the findings are as they were', async (_name, version, buildJs, codes) => {
    const root = stackApp(buildJs);
    babel(path.join(root, 'admin'), version);
    expect((await verify(root, 'build')).data.diagnostics.map((d) => d.code)).toEqual(codes);
  }, 60_000);
});

describe('BB-121: info, with a Babel the compiler misreads', () => {
  const info = async (root: string) => (await infoCommand.run({}, { cwd: root, cliVersion: CLI })).data;

  it('an app with a server-rendered page: one info line, and the next line first', async () => {
    const { root, admin } = checkApp('7.29.18');
    const data = await info(root);
    expect(data.match).toBe(true);
    expect(data.info?.filter((line) => line.includes('@babel/'))).toEqual([says('7.29.18', '')]);
    expect(data.next).toEqual([NEXT]);
    expect(infoText(data)).toContain(`\nnext: ${NEXT}`);
    // Before the SSR build line of a page the last build left in browser mode (CLI-007).
    write(path.join(admin, 'dist', 'manifest.json'), MANIFEST);
    const flagged = await info(root);
    expect(flagged.pages?.map((p) => p.flag)).toContain('CLI-007');
    expect(flagged.next[0]).toBe(NEXT);
    expect(flagged.next).toHaveLength(2);
  });

  it.each([
    ['no server-rendered page', '7.29.18', BUILD_TS.replace('ssr: true', 'ssr: false')],
    ['another Babel', '7.29.15', BUILD_TS],
  ])('%s: nothing of it', async (_name, version, buildTs) => {
    const root = makeCheckApp(tempDir(), {}, buildTs);
    babel(path.join(root, 'admin'), version);
    expect(JSON.stringify(await info(root))).not.toContain('babel');
  });
});
