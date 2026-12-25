// BB-276 (review of 3.2.6): in an app that pnpm or yarn installed, the install
// lines were npm's. Over pnpm's node_modules npm fails; over yarn's it leaves a
// lockfile of its own beside yarn's. Each line that installs in the app's npm
// folder is now the one of whoever installed the app, told as in BB-252. yarn 1
// looks at its record alone, so its line has --check-files: without it, yarn
// says that all is up to date and the same refusal comes back.

import { renameSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { installRecovery } from '../../src/core/install-recovery.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { assertOwnInstall, BIN_UNDER_ROOT } from '../../src/mcp.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { CLI, stackApp, verify } from './r3-verify-app.js';

afterEach(() => vi.unstubAllEnvs());

const BY: Array<{ by: string; record: string; lock: string; text: string; restore: string; all: string; add: string; dev: string }> = [
  { by: 'pnpm', record: '.modules.yaml', lock: 'pnpm-lock.yaml', text: "lockfileVersion: '9.0'\n", restore: 'pnpm install', all: 'pnpm install --prod=false', add: 'pnpm add', dev: '' },
  { by: 'yarn 1', record: '.yarn-integrity', lock: 'yarn.lock', text: '# yarn lockfile v1\n', restore: 'yarn install --check-files', all: 'yarn install --check-files --production=false', add: 'yarn add', dev: ' --production=false' },
  { by: 'yarn 4', record: '.yarn-state.yml', lock: 'yarn.lock', text: '__metadata:\n  version: 8\n', restore: 'yarn install', all: 'yarn install', add: 'yarn add', dev: '' },
];
/** A restore line where the installer's record of the last install stands in node_modules. */
const recorded = (restore: string) => (restore === 'pnpm install' ? 'pnpm install --force' : restore);
const cliOf = (add: string) => `${add} -D -E @getforma/cli@${CLI}`;
const next = (run: () => unknown): unknown => {
  try {
    run();
  } catch (err) {
    return (err as { next: string[] }).next;
  }
  return null;
};

describe.each(BY)('BB-276: an app that $by installed', ({ record, lock, text, restore, all, add, dev }) => {
  const locked = (root: string) => {
    write(path.join(root, 'admin', lock), text);
    return root;
  };

  it('forma check and forma mcp, for an esbuild that is gone and for a missing package', async () => {
    const root = locked(makeCheckApp(tempDir()));
    // pnpm looks again only when told to, beside its record of the last install (BB-284).
    const again = recorded(restore);
    const modules = path.join(root, 'admin', 'node_modules');
    // One of another platform's npm (BB-271) is not what this app is installed from: the record in node_modules says so.
    write(path.join(modules, record), '');
    write(path.join(root, 'admin', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/esbuild': { version: '0.28.1', optionalDependencies: { [`@esbuild/${process.platform}-${process.arch}`]: '0.28.1' } } } }));
    for (const gone of ['esbuild', '@getforma/core']) {
      renameSync(path.join(modules, gone), path.join(modules, 'away'));
      const want = { code: 'CLI-003', next: [`cd admin && ${again}`], message: expect.stringContaining(`; run ${again} in admin/`) };
      expect(JSON.parse((await forma(root, ['check', '--json', '--no-types'])).out)).toMatchObject(want);
      expect((await call(await connect(root), 'check', { noTypes: true })).structuredContent).toMatchObject(want);
      expect(JSON.parse((await forma(path.join(root, 'admin'), ['check', '--json', '--no-types'])).out)).toMatchObject({ next: [again] });
      renameSync(path.join(modules, 'away'), path.join(modules, gone));
    }
  });

  it('where dev dependencies are left out, with the flag that brings them, and none for optional ones', async () => {
    const root = locked(makeStack(tempDir(), {}));
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0', '@getforma/build': '=3.2.0' } }));
    vi.stubEnv('npm_config_omit', 'optional');
    expect(next(() => readVersions(findProject(root), CLI))).toEqual([restore]);
    vi.stubEnv('NODE_ENV', 'production');
    expect(next(() => readVersions(findProject(root), CLI))).toEqual([all]);
  });

  it('forma verify build', async () => {
    const root = locked(stackApp("console.error('Error: The package \"@esbuild/linux-x64\" could not be found, and is needed by esbuild.'); process.exitCode = 1;"));
    expect((await verify(root, 'build')).data.next).toEqual([`${restore} in admin/ (with network approval), then forma verify again`]);
  }, 60_000);

  it('forma agents and a started forma mcp: the CLI, declared or not', async () => {
    const root = locked(makeStack(tempDir()));
    const agents = () => (agentsCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: AgentsData }).data.next;
    const started = async () => JSON.parse((await forma(root, ['mcp', '--json'])).out).next[0];
    expect(agents()).toEqual([`cd admin && ${cliOf(add)}`]);
    expect(await started()).toBe(`cd admin && ${cliOf(add)}`);
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
    expect(agents()).toEqual([`cd admin && ${restore}`]);
    expect(await started()).toBe(`cd admin && ${restore}`);
  });

  it('CLI-001: the CLI for the app, and the packages that are apart', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const old = locked(makeStack(tempDir(), { core: '3.1.0', build: '3.1.0' }, null));
    expect(readVersions(findProject(old), CLI).next.at(-1)).toBe(`${cliOf(add)}${dev}`);
    const apart = locked(makeStack(tempDir(), { core: '3.2.0', build: '3.1.0' }, null));
    expect(readVersions(findProject(apart), CLI).next.at(-1)).toBe(`${add} @getforma/build@3.2${dev}`);
    const other = locked(makeStack(tempDir()));
    write(path.join(other, ...BIN_UNDER_ROOT.slice(0, 4), 'package.json'), `{"version":"${CLI}"}`);
    expect(next(() => assertOwnInstall(other, '3.2.1'))).toEqual([`${cliOf(add)}${dev}`]);
  });

  it('a stray lockfile of theirs beside the npm one: npm, by its record or without any', () => {
    const root = locked(makeStack(tempDir(), {}));
    const admin = path.join(root, 'admin');
    const pkg = { dependencies: { '@getforma/core': '=3.2.0', '@getforma/build': '=3.2.0' } };
    write(path.join(admin, 'package.json'), JSON.stringify(pkg));
    write(path.join(admin, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': pkg, 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/build': { version: '3.2.0' }, 'node_modules/@getforma/cli': { version: CLI } } }));
    const lines = () => next(() => readVersions(findProject(root), CLI));
    const cli = path.join(admin, 'node_modules', '@getforma', 'cli');
    const launcher = () => installRecovery(pathToFileURL(path.join(cli, 'dist', 'cli.js'))).next.at(-1);
    write(path.join(cli, 'package.json'), `{"version":"${CLI}"}`);
    expect(lines()).toEqual(['npm ci']);
    expect(launcher()).toMatch(/^npm /);
    write(path.join(admin, 'node_modules', record), '');
    expect(lines()).toEqual([recorded(restore)]);
    expect(launcher()).toMatch(/^(pnpm|yarn) /);
    write(path.join(admin, 'node_modules', '.package-lock.json'), JSON.stringify({ packages: { 'node_modules/@getforma/cli': { version: CLI } } }));
    expect(lines()).toEqual(['npm ci']);
    expect(launcher()).toMatch(/^npm /);
  });

  // From a folder that no line can name, such as one on another drive of Windows, the first line is a sentence.
  it.each(['app', 'a$b'])("the CLI's own install that is broken, in a folder named %s", (name) => {
    const root = locked(makeStack(path.join(tempDir(), name)));
    const pkg = path.join(root, 'admin', 'node_modules', '@getforma', 'cli');
    write(path.join(pkg, 'package.json'), `{"version":"${CLI}"}`);
    for (const line of installRecovery(pathToFileURL(path.join(pkg, 'dist', 'cli.js'))).next) expect(line).not.toMatch(/\bnpm\b/);
  });
});

describe('BB-276: beside that', () => {
  it('at the root of a workspace, with the flag that pnpm and yarn 1 ask for there', () => {
    for (const [lock, text, line] of [
      ['pnpm-lock.yaml', "lockfileVersion: '9.0'\n", `pnpm add -D -E -w @getforma/cli@${CLI}`],
      ['yarn.lock', '# yarn lockfile v1\n', `yarn add -D -E -W @getforma/cli@${CLI}`],
    ]) {
      const root = makeStack(tempDir());
      write(path.join(root, 'admin', 'package.json'), JSON.stringify({ private: true, workspaces: ['packages/*'], dependencies: { '@getforma/core': '=3.2.0' } }));
      write(path.join(root, 'admin', 'pnpm-workspace.yaml'), 'packages: [packages/*]\n');
      write(path.join(root, 'admin', lock), text);
      expect((agentsCommand.run({}, { cwd: path.join(root, 'admin'), cliVersion: CLI }) as { data: AgentsData }).data.next).toEqual([line]);
    }
  });

  it("a broken CLI in pnpm's store, of which no lockfile stands beside it: pnpm", () => {
    const root = makeStack(tempDir());
    const pkg = path.join(root, 'admin', 'node_modules', '.pnpm', '@getforma+cli@1', 'node_modules', '@getforma', 'cli');
    write(path.join(pkg, 'package.json'), `{"version":"${CLI}"}`);
    expect(installRecovery(pathToFileURL(path.join(pkg, 'dist', 'cli.js'))).next.at(-1)).toMatch(/^pnpm --dir .* install --force --prod=false$/);
  });

  it('an app whose installer is not known stays with npm', () => {
    expect(next(() => readVersions(findProject(makeStack(tempDir(), {})), CLI))).toEqual(['npm install']);
  });
});
