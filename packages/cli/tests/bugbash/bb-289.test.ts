// BB-289 (3.2.6 bug hunt, round 2, B.1): in a git worktree whose
// admin/node_modules is a link to another checkout's, as coding agents make it,
// forma printed npm ci, and npm emptied the other checkout's install through
// the link. What the tools do where node_modules is such a link, run on
// 2026-12-25 with a lockfile that agrees and with one that moved on:
// - npm 10 and 11: `npm ci` empties the other folder, then replaces the link.
//   `npm install` and `npm i -D` replace the link and leave the other alone.
// - pnpm 12: `pnpm install`, `--force` and `pnpm add -D` write into the other
//   folder. pnpm 10 refuses, but writes there with --force.
// - yarn 1.22: `yarn install --check-files` and `yarn add -D` write into the
//   other folder; plain `yarn install` where the lockfile moved on.
// - yarn 4 (nodeLinker: node-modules): the same as yarn 1.
// pnpm and yarn keep the link, so the next install writes there again. Every
// line that installs now first removes the link itself. unlink fails on a real
// folder, and then && stops, so nothing is lost where there is no link.

import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { installRecovery } from '../../src/core/install-recovery.js';
import { findProject, outsideModulesRefusal } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { assertOwnInstall, BIN_UNDER_ROOT } from '../../src/mcp.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { CLI, stackApp, verify } from './r3-verify-app.js';

const UNLINK = `node -e "fs.unlinkSync('node_modules')"`;
const NOTE = 'admin/node_modules is a link to another folder, and the next line gives this app an install of its own';
const PKG = { name: 'admin', dependencies: { '@getforma/core': '=3.2.0', '@getforma/build': '=3.2.0' } };
const LOCK = { lockfileVersion: 3, packages: { '': PKG, 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/build': { version: '3.2.0' } } };
const LOCKS: Array<[string, string, string, string]> = [
  ['npm', 'package-lock.json', JSON.stringify(LOCK), 'npm ci'],
  ['pnpm', 'pnpm-lock.yaml', "lockfileVersion: '9.0'\n", 'pnpm install'],
  ['yarn 1', 'yarn.lock', '# yarn lockfile v1\n', 'yarn install --check-files'],
  ['yarn 4', 'yarn.lock', '__metadata:\n  version: 8\n', 'yarn install'],
];

/** Moves the app's node_modules to another checkout and links it back. */
function linked(root: string, pkg: object = PKG): string {
  const admin = path.join(root, 'admin');
  const other = path.join(tempDir(), 'node_modules');
  if (existsSync(path.join(admin, 'node_modules'))) renameSync(path.join(admin, 'node_modules'), other);
  write(path.join(other, 'left', 'index.js'), '');
  write(path.join(admin, 'package.json'), JSON.stringify(pkg));
  symlinkSync(other, path.join(admin, 'node_modules'), 'junction');
  return root;
}
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    return err as { code: string; message: string; next: string[] };
  }
  throw new Error('no refusal');
};
const lock = (root: string, name: string, text: string) => (write(path.join(root, 'admin', name), text), root);

describe('BB-289: an app whose node_modules is a link to another folder', () => {
  it.each(LOCKS)('installed by %s, CLI-003 and CLI-001: the link goes first, and the message says why', async (_by, name, text, line) => {
    const run = `${UNLINK} && ${line}`;
    const gone = lock(linked(makeStack(tempDir(), {})), name, text);
    const mcp = (await call(await connect(gone), 'check')).structuredContent;
    for (const refused of [JSON.parse((await forma(gone, ['check', '--json'])).out), mcp]) {
      expect(refused).toMatchObject({ code: 'CLI-003', next: [`cd admin && ${run}`], message: expect.stringContaining(`; ${NOTE}; run ${run} in admin/`) });
    }
    expect(JSON.parse((await forma(path.join(gone, 'admin'), ['info', '--json'])).out).next).toEqual([run]);
    const old = lock(linked(makeStack(tempDir(), { core: '3.1.0', build: '3.1.0' }, null)), name, text);
    const report = readVersions(findProject(old), CLI);
    expect(report.next).toEqual([run]);
    expect(report.message).toContain(NOTE);
  });

  it('a tool that does not load, in forma check and in forma verify', async () => {
    const root = lock(linked(makeCheckApp(tempDir())), 'package-lock.json', JSON.stringify(LOCK));
    write(path.join(root, 'admin', 'node_modules', 'esbuild', 'lib', 'main.js'), 'exports.build = (');
    const refused = JSON.parse((await forma(root, ['check', '--json', '--no-types'])).out);
    expect(refused).toMatchObject({ code: 'CLI-003', next: [`cd admin && ${UNLINK} && npm ci`], message: expect.stringContaining(NOTE) });
    for (const stderr of ['Error: The package \\"@esbuild/linux-x64\\" could not be found, and is needed by esbuild.', 'npm error code ENOTFOUND\\nnpm error network request to https://registry.npmjs.org failed']) {
      const built = linked(stackApp(`console.error("${stderr}"); process.exitCode = 1;`), { ...PKG, scripts: { 'build:ssr': 'node build-fake.cjs' } });
      const { data } = await verify(lock(built, 'package-lock.json', JSON.stringify(LOCK)), 'build');
      expect(data.next[0]).toContain(`${UNLINK} && npm ci`);
      expect(data.diagnostics[0].message).toContain(NOTE);
    }
  }, 60_000);

  it('the lines that add a package or pin the CLI', async () => {
    const add = `npm i -D -E @getforma/cli@${CLI}`;
    const root = linked(makeStack(tempDir()));
    const agents = (agentsCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: AgentsData }).data;
    expect(agents.next).toEqual([`cd admin && ${UNLINK} && ${add}`]);
    expect(agents.info).toContain(NOTE);
    expect(JSON.parse((await forma(root, ['mcp', '--json'])).out).next[0]).toBe(`cd admin && ${UNLINK} && ${add}`);

    const older = readVersions(findProject(linked(makeStack(tempDir(), { core: '3.1.0', build: '3.1.0' }, null), { name: 'admin' })), CLI);
    expect(older.next.at(-1)).toBe(`${UNLINK} && ${add}`);
    expect(older.message).toContain(NOTE);

    write(path.join(root, ...BIN_UNDER_ROOT.slice(0, 4), 'package.json'), `{"version":"${CLI}"}`);
    const own = refusal(() => assertOwnInstall(root, '3.2.1'));
    expect(own.next).toEqual([`${UNLINK} && ${add}`]);
    expect(own.message).toContain(NOTE);

    const bare = linked(makeStack(tempDir(), { core: '3.2.0' }), { name: 'admin', dependencies: { '@getforma/core': '=3.2.0' } });
    write(path.join(bare, 'admin', 'yarn.lock'), '# yarn lockfile v1\n');
    const undeclared = refusal(() => readVersions(findProject(bare), CLI));
    expect(undeclared.next).toEqual([`${UNLINK} && yarn add -D @getforma/build@3.2`]);
    expect(undeclared.message).toContain(NOTE);
  });

  it('two lines that install: the link goes once', () => {
    const root = linked(makeStack(tempDir(), { core: '3.2.0', build: '3.1.0' }), { name: 'admin' });
    const { next } = readVersions(findProject(root), CLI);
    expect(next.filter((line) => line.includes('npm i')).length).toBeGreaterThan(1);
    expect(next.filter((line) => line.includes(UNLINK))).toHaveLength(1);
    expect(next.find((line) => line.includes('npm i'))).toContain(UNLINK);
  });

  it("the launcher's lines, and pnpm's for a store outside", () => {
    for (const [name, text] of [['package-lock.json', JSON.stringify({ packages: { 'node_modules/@getforma/cli': { version: CLI } } })], ['yarn.lock', '']]) {
      const root = lock(linked(makeStack(tempDir()), { name: 'admin' }), name, text);
      const cli = path.join(root, 'admin', 'node_modules', '@getforma', 'cli');
      write(path.join(cli, 'package.json'), `{"version":"${CLI}"}`);
      const { next } = installRecovery(pathToFileURL(path.join(cli, 'dist', 'cli.js')));
      expect(next.at(-1)).toMatch(/install|ci/);
      expect(next.at(-2)).toMatch(/^node -e "fs\.unlinkSync\(process\.argv\[1\]\)" ".*node_modules"$/);
    }
    const admin = path.join(linked(makeStack(tempDir())), 'admin');
    const outside = outsideModulesRefusal(admin, 'typescript', path.join(tempDir(), 'node_modules', '.pnpm', 'typescript@5', 'node_modules', 'typescript'));
    for (const line of outside.next.filter((next) => next.includes('pnpm install'))) expect(line).toContain(UNLINK);
  });

  it('the printed line, run: the other folder keeps all it has, and a real folder is never removed', async () => {
    const root = linked(makeStack(tempDir(), {}), { name: 'admin', version: '1.0.0', dependencies: { '@getforma/core': 'file:vendor/core', '@getforma/build': 'file:vendor/build' } });
    const admin = path.join(root, 'admin');
    for (const name of ['core', 'build']) write(path.join(admin, 'vendor', name, 'package.json'), JSON.stringify({ name: `@getforma/${name}`, version: '3.2.0' }));
    const env = { ...process.env, npm_config_cache: tempDir(), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_install_links: 'true' };
    const sh = (line: string) => spawnSync(line, { cwd: root, shell: true, encoding: 'utf8', env });
    expect(sh('cd admin && npm install --package-lock-only').status).toBe(0);
    const { next } = JSON.parse((await forma(root, ['info', '--json'])).out);
    expect(next).toEqual([`cd admin && ${UNLINK} && npm ci`]);
    const other = realpathSync.native(path.join(admin, 'node_modules'));
    const kept = readdirSync(other);
    expect(kept).toContain('left');
    const ran = sh(next[0]);
    expect(ran.status, ran.stderr).toBe(0);
    expect(lstatSync(path.join(admin, 'node_modules')).isSymbolicLink()).toBe(false);
    expect(existsSync(path.join(admin, 'node_modules', '@getforma', 'core', 'package.json'))).toBe(true);
    expect(readdirSync(other)).toEqual(kept);
    // Once more, where node_modules is the app's own: it stays, and npm does not run.
    expect(sh(next[0]).status).not.toBe(0);
    expect(readFileSync(path.join(admin, 'node_modules', '@getforma', 'core', 'package.json'), 'utf8')).toContain('3.2.0');
  }, 60_000);

  it('a node_modules of its own: the lines as they were', () => {
    const root = lock(makeStack(tempDir(), { core: '3.2.0' }), 'package-lock.json', JSON.stringify(LOCK));
    write(path.join(root, 'admin', 'package.json'), JSON.stringify(PKG));
    expect(refusal(() => readVersions(findProject(root), CLI)).next).toEqual(['npm ci']);
  });
});
