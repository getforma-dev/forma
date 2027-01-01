// BB-292 (3.2.6 bug hunt, the check of the last changes, A): BB-289 looked at
// node_modules itself. One folder below it, with node_modules/@getforma a link
// to another checkout's, forma mcp, agents and info printed install lines that
// broke that checkout, and where admin/ is such a link, each line wrote there.
// What the tools do, run on 2027-01-01, the other checkout's files counted and
// compared before and after, with a lockfile that agrees and one that moved on:
// - A scope folder that is a link. npm 10, 11 and 12: `npm install` and
//   `npm i -D -E` rename the other checkout's packages (.core-sA8h5iPE), and
//   remove those that the app does not ask for; `npm ci` replaces the link
//   alone. pnpm 10 and 12, yarn 1 and 4: an add writes the new package there,
//   and an install changes or removes each package there whose version moved.
// - A link to one package, scoped or not, to an installed one or to a source
//   folder (npm link): none of them changes a file there. npm puts its own
//   package in place of the link, or removes the link; pnpm keeps it; yarn does
//   one or the other. So such a link stays, and no line speaks of it.
// - admin/ as a link: all of them write there, npm ci too, and cargo, started
//   in admin/, takes the other checkout's workspace.
// Once the scope link is gone, pnpm 12 says "Already up to date" and installs
// nothing, unless it has --force. So the links go first, pnpm gets that flag,
// and no line leads through an admin/ that is another checkout's: a link to a
// folder that stands in an app of its own, beside a Cargo.toml. A frontend/
// beside the app's backend/ (BB-194, BB-224) is the app's own, and its lines
// stay, also where one Cargo.toml above holds both as a workspace.

import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { installRecovery } from '../../src/core/install-recovery.js';
import { findProject, outsideModulesRefusal, reinstallLine } from '../../src/core/project.js';
import { babelMisread, readVersions } from '../../src/core/versions.js';
import { assertOwnInstall, BIN_UNDER_ROOT, mcpLaunch } from '../../src/mcp.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { installCli } from './r3-fixtures.js';
import { CLI, stackApp, verify } from './r3-verify-app.js';

const SCOPE = 'node_modules/@getforma';
const UNLINK = `node -e "fs.unlinkSync('${SCOPE}')"`;
const NOTE = `admin/${SCOPE} is a link to another folder, and the next line gives this app an install of its own`;
const PKG = { name: 'admin', dependencies: { '@getforma/core': '=3.2.0', '@getforma/build': '=3.2.0' } };
const LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': PKG, 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/build': { version: '3.2.0' } } });
const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

/** An app whose admin/ holds `installed` and `files`, each of `links` (paths below admin/) a link to another checkout's. */
function app(installed: object, files: Record<string, string>, ...links: string[]): string {
  const root = makeStack(tempDir(), installed, null);
  const admin = path.join(root, 'admin');
  for (const [name, text] of Object.entries({ 'package.json': JSON.stringify(PKG), ...files })) write(path.join(admin, name), text);
  const other = path.join(tempDir(), 'main', 'admin');
  for (const link of links) {
    mkdirSync(path.join(admin, link), { recursive: true });
    mkdirSync(path.dirname(path.join(other, link)), { recursive: true });
    renameSync(path.join(admin, link), path.join(other, link));
    symlinkSync(path.join(other, link), path.join(admin, link), 'junction');
  }
  return root;
}
/** Another checkout of the app at `root`, whose admin/ becomes a link to that one's. */
function adminOut(root: string): string {
  const main = path.join(tempDir(), 'main');
  const admin = path.join(root, 'admin');
  cpSync(root, main, { recursive: true, filter: (file) => file !== admin });
  renameSync(admin, path.join(main, 'admin'));
  symlinkSync(path.join(main, 'admin'), admin, 'junction');
  return main;
}
/** Every file below `dir` with its text, and every link. */
function files(dir: string): Record<string, string> {
  const all = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory());
  return Object.fromEntries(all.map((e) => [path.join(e.parentPath, e.name), e.isFile() ? readFileSync(path.join(e.parentPath, e.name), 'utf8') : 'link']));
}
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    return err as { code: string; message: string; next: string[] };
  }
  throw new Error('no refusal');
};
const json = async (cwd: string, ...args: string[]) => JSON.parse((await forma(cwd, [...args, '--json'])).out);
const agents = (root: string, args = {}) => (agentsCommand.run(args, { cwd: root, cliVersion: CLI }) as { data: AgentsData }).data;
/** npm without a registry, which copies a package of a folder as it does one of the registry. */
const env = () => ({ ...process.env, npm_config_cache: tempDir(), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_install_links: 'true' });

describe('BB-292: a scope folder in node_modules that is a link', () => {
  it.each([
    ['npm', { 'package-lock.json': LOCK }, 'npm ci'],
    ['pnpm', { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'node_modules/.modules.yaml': '' }, 'pnpm install --force'],
    ['yarn 1', { 'yarn.lock': '# yarn lockfile v1\n' }, 'yarn install --check-files'],
    ['yarn 4', { 'yarn.lock': '__metadata:\n  version: 8\n' }, 'yarn install'],
  ])('installed by %s, CLI-003 and CLI-001: the link goes first, and the message names it', async (_by, locks, line) => {
    const run = `${UNLINK} && ${line}`;
    const gone = app({ core: '3.2.0' }, locks, SCOPE);
    for (const refused of [await json(gone, 'check'), (await call(await connect(gone), 'check')).structuredContent]) {
      expect(refused).toMatchObject({ code: 'CLI-003', next: [`cd admin && ${run}`], message: expect.stringContaining(`; ${NOTE}; run ${run} in admin/`) });
    }
    // With the link go the packages too, so pnpm is told to look where only their version is another.
    const old = readVersions(findProject(app({ core: '3.1.0', build: '3.1.0' }, locks, SCOPE)), CLI);
    expect(old.next).toEqual([run]);
    expect(old.message).toContain(NOTE);
  });

  it('the lines that add a package or pin the CLI, and the launcher', async () => {
    const add = `${UNLINK} && npm i -D -E @getforma/cli@${CLI}`;
    const root = app({ core: '3.2.0', build: '3.2.0' }, {}, SCOPE);
    expect(agents(root)).toMatchObject({ next: [`cd admin && ${add}`], info: expect.arrayContaining([NOTE]) });
    expect(await json(root, 'mcp')).toMatchObject({ code: 'CLI-015', next: [`cd admin && ${add}`, expect.stringMatching(/ mcp$/)], message: expect.stringContaining(NOTE) });

    write(path.join(root, ...BIN_UNDER_ROOT.slice(0, 4), 'package.json'), `{"version":"${CLI}"}`);
    expect(refusal(() => assertOwnInstall(root, '3.2.1'))).toMatchObject({ next: [add], message: expect.stringContaining(NOTE) });
    const { message, next } = installRecovery(pathToFileURL(path.join(root, ...BIN_UNDER_ROOT)));
    expect(next.slice(-3)).toEqual([expect.stringMatching(/^node -e "fs\.unlinkSync\('.*node_modules\/@getforma'\)"$/), expect.stringMatching(/--package-lock-only/), expect.stringMatching(/ ci --include=dev$/)]);
    expect(message).toContain(`${SCOPE} is a link to another folder`);

    const older = app({ core: '3.1.0', build: '3.1.0' }, { 'package.json': '{"name":"admin"}' }, SCOPE);
    expect(readVersions(findProject(older), CLI)).toMatchObject({ next: [expect.any(String), add], message: expect.stringContaining(NOTE) });
    expect(refusal(() => agents(older))).toMatchObject({ code: 'CLI-001', message: expect.stringContaining(NOTE) });
  });

  it("the other lines: for a Babel that is misread, for a store of pnpm's outside, and for a link to a folder in no app", () => {
    const babel = app({ compiler: '3.2.0' }, { 'node_modules/@babel/traverse/package.json': '{"version":"7.29.18"}' }, 'node_modules/@babel');
    expect(babelMisread(findProject(babel))).toBeNull(); // Behind the link: not read.
    const own = app({ compiler: '3.2.0' }, { 'node_modules/@babel/traverse/package.json': '{"version":"7.29.18"}' }, 'node_modules/@acme');
    expect(babelMisread(findProject(own))).toMatchObject({ next: expect.stringContaining("fs.unlinkSync('node_modules/@acme')"), message: expect.stringContaining('admin/node_modules/@acme is a link') });
    const admin = path.join(app({}, {}, SCOPE), 'admin');
    const outside = outsideModulesRefusal(admin, '@getforma/compiler', path.join(tempDir(), 'node_modules', '.pnpm', 'c', 'node_modules', '@getforma', 'compiler'));
    expect(outside.next.find((line) => line.includes('pnpm install'))).toContain(`${UNLINK} && pnpm install`);
    expect(outside.message).toContain(`${SCOPE} is a link`);
    const shared = path.join(tempDir(), 'shared');
    write(path.join(shared, 'cli', 'bin', 'forma.js'), '');
    const root = app({}, { 'package-lock.json': LOCK, 'node_modules/left/index.js': '' });
    symlinkSync(shared, path.join(root, 'admin', SCOPE), 'junction');
    expect(refusal(() => mcpLaunch(path.join(root, ...BIN_UNDER_ROOT)))).toMatchObject({ code: 'CLI-015', next: [expect.stringContaining(`${UNLINK} && npm ci`)], message: expect.stringContaining(`admin/${SCOPE} is a link`) });
  });

  it('pnpm is told to look where only the version is another, as the packages go with the link', () => {
    const files = { 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'node_modules/.modules.yaml': '' };
    const stale = (...links: string[]) => reinstallLine(path.join(app({ core: '3.1.0' }, files, ...links), 'admin'), undefined, {}, false).line;
    expect(stale()).toBe('pnpm install');
    expect(stale(SCOPE)).toBe(`${UNLINK} && pnpm install --force`);
  });

  it('several, and links to one package: the printed line, run, leaves the other checkout as it was', async () => {
    const names = ['@acme/one', '@getforma/build', '@getforma/core', 'left'];
    const vendor = Object.fromEntries(names.map((name) => [`vendor/${name}/package.json`, JSON.stringify({ name, version: '3.2.0' })]));
    const deps = (of: string[]) => JSON.stringify({ name: 'admin', version: '1.0.0', dependencies: Object.fromEntries(of.map((name) => [name, `file:vendor/${name}`])) });
    const root = app({}, { ...vendor, 'package.json': deps(names.slice(0, 2)) });
    const admin = path.join(root, 'admin');
    const npm = env();
    const sh = (line: string) => spawnSync(line, { cwd: root, shell: true, encoding: 'utf8', env: npm });
    expect(sh('cd admin && npm install').status).toBe(0);
    // package.json moved on, so the line is npm install, which is the one that breaks the other checkout.
    write(path.join(admin, 'package.json'), deps(names));
    const main = path.join(tempDir(), 'main', 'admin');
    cpSync(admin, main, { recursive: true });
    write(path.join(main, 'packages', 'left', 'index.js'), 'source');
    const scopes = ['@acme', '@getforma', '@odd name'];
    mkdirSync(path.join(main, 'node_modules', '@odd name', 'kept'), { recursive: true });
    write(path.join(main, 'node_modules', '@odd name', 'kept', 'package.json'), '{}');
    for (const scope of scopes) {
      rmSync(path.join(admin, 'node_modules', scope), { recursive: true, force: true });
      symlinkSync(path.join(main, 'node_modules', scope), path.join(admin, 'node_modules', scope), 'junction');
    }
    symlinkSync(path.join(main, 'packages', 'left'), path.join(admin, 'node_modules', 'left'), 'junction');
    const before = files(main);
    const { message, next } = await json(root, 'check');
    const ran = sh(next[0]);
    expect(ran.status, ran.stderr).toBe(0);
    expect(files(main)).toEqual(before);
    expect(next).toHaveLength(1);
    for (const scope of scopes) expect(message).toContain(scope);
    expect(next[0]).not.toContain('left');
    for (const name of names) expect(lstatSync(path.join(admin, 'node_modules', name)).isDirectory(), name).toBe(true);
    for (const scope of scopes.slice(0, 2)) expect(lstatSync(path.join(admin, 'node_modules', scope)).isSymbolicLink()).toBe(false);
  }, 60_000);

  it('a CLI that is broken behind the link: the launcher mends this app, not the other checkout', () => {
    const root = tempDir();
    const npm = env();
    const sh = (line: string, cwd = root) => spawnSync(line, { cwd, shell: true, encoding: 'utf8', env: npm });
    const source = path.join(root, 'vendor');
    write(path.join(source, 'package.json'), JSON.stringify({ name: '@getforma/cli', version: CLI, type: 'module' }));
    mkdirSync(path.join(source, 'bin'));
    copyFileSync(BIN, path.join(source, 'bin', 'forma.js'));
    write(path.join(source, 'dist', 'cli.js'), "export const run = () => { console.log('restored'); return 0; };\n");
    write(path.join(root, 'wt', 'Cargo.toml'), '[package]\nname = "app"\n');
    write(path.join(root, 'wt', 'admin', 'package.json'), JSON.stringify({ name: 'admin', devDependencies: { '@getforma/cli': 'file:../../vendor' } }));
    expect(sh('npm install', path.join(root, 'wt', 'admin')).status).toBe(0);
    cpSync(path.join(root, 'wt'), path.join(root, 'main'), { recursive: true });
    const main = path.join(root, 'main', 'admin');
    rmSync(path.join(main, SCOPE, 'cli', 'dist'), { recursive: true });
    const before = files(main);
    for (const link of [SCOPE, 'node_modules', `${SCOPE}/cli`]) {
      const at = path.join(root, 'wt', 'admin', link);
      rmSync(at, { recursive: true });
      symlinkSync(path.join(main, link), at, 'junction');
      const bin = path.join(root, 'wt', 'admin', SCOPE, 'cli', 'bin', 'forma.js');
      // Started by its path from in and outside the app, and by its real path, as another forma starts the app's own.
      for (const [cwd, file] of [['wt', bin], ['wt/admin', bin], ['.', bin], ['wt', realpathSync.native(bin)]]) {
        const { next } = JSON.parse(spawnSync(process.execPath, [file, 'check', '--json'], { cwd: path.join(root, cwd), encoding: 'utf8' }).stdout);
        expect(next.join('\n'), `${link} from ${cwd}`).not.toContain('main');
      }
      const check = () => spawnSync(process.execPath, [`admin/${SCOPE}/cli/bin/forma.js`, 'check', '--json'], { cwd: path.join(root, 'wt'), encoding: 'utf8' }).stdout;
      for (const line of JSON.parse(check()).next) {
        const ran = sh(line, path.join(root, 'wt'));
        expect(ran.status, `${line}: ${ran.stderr}`).toBe(0);
      }
      expect(check().trim()).toBe('restored');
      expect(files(main)).toEqual(before);
    }
  }, 120_000);

  it('in a TypeScript-only app', async () => {
    const root = makeTsOnly(tempDir(), { core: '3.2.0' });
    const other = path.join(tempDir(), '@getforma');
    renameSync(path.join(root, SCOPE), other);
    symlinkSync(other, path.join(root, SCOPE), 'junction');
    expect(await json(root, 'check')).toMatchObject({ next: [`${UNLINK} && npm install`], message: expect.stringContaining(`; ${SCOPE} is a link to another folder`) });
  });

  it('a link to one package: the lines as they were', async () => {
    const root = app({ core: '3.2.0' }, { 'package-lock.json': LOCK }, `${SCOPE}/core`, 'node_modules/left');
    expect(await json(root, 'check')).toMatchObject({ next: ['cd admin && npm ci'], message: expect.not.stringContaining('link') });
    expect(agents(root).info.join()).not.toContain('link');
  });
});

describe("BB-292: an admin/ that is a link to another checkout's", () => {
  const SAYS = 'admin/ is a link to another folder';
  /** Words, and no command: what each of `next` has to be. */
  const words = (next: string[]) => {
    expect(next).toEqual([expect.stringMatching(/^Replace the link admin\/ .*checkout that it leads to$/)]);
    expect(next[0]).not.toMatch(/\b(npm|npx|pnpm|yarn|cargo|cd)\b/);
  };

  it.each([
    ['nothing installed', {}, {}],
    ['a package that package.json does not declare', { core: '3.2.0' }, { 'package.json': '{"dependencies":{"@getforma/core":"=3.2.0"}}', 'yarn.lock': '# yarn lockfile v1\n' }],
    ["Plug'n'Play", {}, { '.pnp.cjs': '', 'yarn.lock': '' }],
    ['an older Forma', { core: '3.1.0', build: '3.1.0' }, { 'package.json': '{"name":"admin"}' }],
    ['a stale install', { core: '3.1.0', build: '3.1.0' }, { 'package-lock.json': LOCK }],
    ['versions that differ', { core: '3.2.0', build: '3.1.0' }, { 'package.json': '{"name":"admin"}' }],
  ])('%s: no command of info, check, verify, add and the MCP door, and the message says why', async (_what, installed, more) => {
    const root = app(installed, more);
    adminOut(root);
    for (const args of [['info'], ['check'], ['verify', 'build'], ['add', 'page', 'shop', '--route', '/shop']]) {
      const { message, next } = await json(root, ...args);
      expect(message, args[0]).toContain(SAYS);
      words(next);
    }
    const mcp = (await call(await connect(root), 'check')).structuredContent as { message: string; next: string[] };
    expect(mcp.message).toContain(SAYS);
    words(mcp.next);
  });

  it('agents, mcp and the launcher', async () => {
    const root = app({ core: '3.2.0', build: '3.2.0' }, {});
    const main = adminOut(root);
    const { info, next } = agents(root);
    expect(info.join()).toContain(SAYS);
    words(next);
    const mcp = await json(root, 'mcp');
    expect(mcp).toMatchObject({ code: 'CLI-015', message: expect.stringContaining(SAYS) });
    words(mcp.next);

    mkdirSync(path.join(main, ...BIN_UNDER_ROOT.slice(0, 5)), { recursive: true });
    copyFileSync(BIN, path.join(main, ...BIN_UNDER_ROOT));
    const start = (cwd: string) => JSON.parse(spawnSync(process.execPath, [path.relative(cwd, path.join(root, ...BIN_UNDER_ROOT)), 'info', '--json'], { cwd, encoding: 'utf8' }).stdout);
    for (const cwd of [root, path.dirname(root)]) {
      expect(start(cwd).message).toContain(SAYS);
      words(start(cwd).next);
    }
  });

  it('verify, where the build stops on esbuild or on the network', async () => {
    for (const stderr of ['Error: The package \\"@esbuild/linux-x64\\" could not be found, and is needed by esbuild.', 'npm error code ENOTFOUND\\nnpm error network request to https://registry.npmjs.org failed']) {
      const root = stackApp(`console.error("${stderr}"); process.exitCode = 1;`);
      adminOut(root);
      const { data } = await verify(root, 'build');
      expect(data.diagnostics[0].message).toContain(SAYS);
      words(data.next.slice(0, 1));
      expect(data.next.join('\n')).not.toMatch(/npm ci|install/);
    }
  }, 60_000);

  it("cargo's lines are for the app root: in admin/ cargo takes the other checkout", () => {
    const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0' }, { 'forma-server': '3.1.0' });
    adminOut(root);
    const report = readVersions(findProject(root), CLI);
    expect(report.next.at(-1)).toMatch(/^cargo update /);
    expect(report.message).toMatch(/in the app root$/);
  });

  it('the line of agents --check, run, writes the files of this app', async () => {
    const root = app({ core: '3.2.0', build: '3.2.0' }, {});
    installCli(root);
    cpSync(fileURLToPath(new URL('../../templates', import.meta.url)), path.join(root, ...BIN_UNDER_ROOT.slice(0, 4), 'templates'), { recursive: true });
    expect((await forma(root, ['agents'])).exit).toBe(0);
    const file = path.join(root, 'AGENTS.md');
    write(file, readFileSync(file, 'utf8').replace(`cli=${CLI}`, 'cli=3.2.1'));
    const main = adminOut(root);
    const before = readFileSync(file, 'utf8');
    const { next } = agents(root, { check: true });
    expect(next).toHaveLength(1);
    const ran = spawnSync(next[0], { cwd: root, shell: true, encoding: 'utf8' });
    expect(ran.status, ran.stderr).toBe(0);
    expect(readFileSync(file, 'utf8')).toContain(`cli=${CLI}`);
    expect(readFileSync(path.join(main, 'AGENTS.md'), 'utf8')).toBe(before);
  }, 60_000);

  it.each([
    ["a frontend/ beside the app's backend/, as in BB-224", 'repo/backend', 'repo/frontend', null],
    ['the same in one cargo workspace', 'repo/backend', 'repo/frontend', 'repo'],
    ['a folder of the app itself', 'repo', 'repo/frontend', null],
    ['a folder of one of its crates', 'repo', 'repo/crates/web/ui', 'repo/crates/web'],
  ])('control: a link to %s keeps its lines', async (_what, at, to, cargo) => {
    const base = tempDir();
    const root = makeStack(path.join(base, at), {}, null);
    if (cargo !== null) write(path.join(base, cargo, 'Cargo.toml'), '[workspace]\nmembers = ["backend"]\n');
    mkdirSync(path.dirname(path.join(base, to)), { recursive: true });
    renameSync(path.join(root, 'admin'), path.join(base, to));
    symlinkSync(path.join(base, to), path.join(root, 'admin'), 'junction');
    expect(await json(root, 'info')).toMatchObject({ next: ['cd admin && npm install'], message: expect.not.stringContaining('link') });
    expect(agents(root).next).toEqual([`npm --prefix admin i -D -E @getforma/cli@${CLI}`]);
  });
});
