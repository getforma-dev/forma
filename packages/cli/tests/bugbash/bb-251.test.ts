// BB-251 (3.2.5 bug hunt, round 1, A.4): with "@getforma/cli" typed into
// admin/package.json and no npm install after it, forma mcp, forma agents and
// CLI-003 said npm ci. npm refuses that (EUSAGE), since the lockfile does not
// hold what package.json declares, and running forma again gave the same line.
// npm ci is now offered only where the two agree, else npm install. A lockfile
// that has no entry of the app itself is not known to disagree; one that is not
// JSON does, since npm ci refuses it (BB-262).

import { spawnSync } from 'node:child_process';
import { renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { CODES } from '../../src/core/codes.js';
import { npmInstallVerb } from '../../src/core/project.js';
import { BIN_UNDER_ROOT, mcpLaunch } from '../../src/mcp.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { CLI, stackApp, verify } from './r3-verify-app.js';

const CORE = { '@getforma/core': '=3.2.0' };
const BUILD = { '@getforma/build': '=3.2.0' };
const LOCKED = { 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/build': { version: '3.2.0', dev: true } };

/** The files npm reads in `npmDir`: package.json as `pkg`, and a lockfile that npm wrote when it declared core and build. */
function files(npmDir: string, pkg: object, packages: object = LOCKED, name = 'package-lock.json'): void {
  write(path.join(npmDir, 'package.json'), JSON.stringify({ name: 'admin', private: true, ...pkg }));
  write(path.join(npmDir, name), JSON.stringify({ name: 'admin', lockfileVersion: 3, packages: { '': { name: 'admin', dependencies: CORE, devDependencies: BUILD }, ...packages } }));
}
/** The CLI typed into package.json, and no install after it. */
const TYPED = { dependencies: CORE, devDependencies: { ...BUILD, '@getforma/cli': CLI } };

describe('BB-251: a package that package.json declares and the lockfile does not hold', () => {
  it('forma mcp and forma agents: npm install', async () => {
    const root = makeStack(tempDir());
    files(path.join(root, 'admin'), TYPED);
    expect(JSON.parse((await forma(root, ['mcp', '--json'])).out).next).toEqual(['npm --prefix admin install', CODES['CLI-015'].next]);
    expect((agentsCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: AgentsData }).data.next).toEqual(['npm --prefix admin install']);
  });

  it('CLI-003, in the shell and in forma mcp: npm install, in its message too', async () => {
    const root = makeStack(tempDir(), {});
    files(path.join(root, 'admin'), TYPED);
    const want = { code: 'CLI-003', next: ['cd admin && npm install'], message: expect.stringContaining('run npm install in admin/') };
    expect(JSON.parse((await forma(root, ['info', '--json'])).out)).toMatchObject(want);
    expect((await call(await connect(root), 'check')).structuredContent).toMatchObject(want);
  });

  it('CLI-003 for an esbuild that is not installed or cannot run: npm install', async () => {
    const root = makeCheckApp(tempDir());
    renameSync(path.join(root, 'admin', 'node_modules', 'esbuild'), path.join(root, 'admin', 'away'));
    files(path.join(root, 'admin'), TYPED);
    expect(JSON.parse((await forma(path.join(root, 'admin'), ['check', '--json'])).out)).toMatchObject({ code: 'CLI-003', next: ['npm install'], message: expect.stringContaining('run npm install') });
    const built = stackApp("console.error('Error: The package \"@esbuild/linux-x64\" could not be found, and is needed by esbuild.'); process.exitCode = 1;");
    files(path.join(built, 'admin'), { ...TYPED, scripts: { 'build:ssr': 'node build-fake.cjs' } });
    expect((await verify(built, 'build')).data.next).toEqual([expect.stringMatching(/^npm install in admin\//)]);
    const offline = stackApp("console.error('npm error code ENOTFOUND\\nnpm error network request to https://registry.npmjs.org failed'); process.exitCode = 1;");
    files(path.join(offline, 'admin'), { ...TYPED, scripts: { 'build:ssr': 'node build-fake.cjs' } });
    expect((await verify(offline, 'build')).data.next).toEqual([expect.stringMatching(/^npm install in admin\//)]);
  }, 60_000);

  it('CLI-015 for a linked admin/node_modules: npm install', () => {
    const root = makeStack(tempDir(), {});
    files(path.join(root, 'admin'), TYPED);
    const shared = path.join(tempDir(), 'node_modules');
    write(path.join(shared, ...BIN_UNDER_ROOT.slice(2)), '');
    symlinkSync(shared, path.join(root, 'admin', 'node_modules'), 'junction');
    expect(() => mcpLaunch(path.join(root, ...BIN_UNDER_ROOT))).toThrow(expect.objectContaining({ code: 'CLI-015', next: [expect.stringContaining('run npm install in admin/')] }));
  });
});

describe('BB-251: when the two agree', () => {
  const kit = { 'node_modules/kit': { resolved: 'packages/kit', link: true }, 'packages/kit': { version: '1.0.0' } };

  it.each<[string, object, object, 'ci' | 'install']>([
    ['a version out of the range', { dependencies: { '@getforma/core': '^3.2.1' } }, LOCKED, 'install'],
    ['a peer, which npm installs too', { peerDependencies: CORE }, {}, 'install'],
    ['an address that is not the one locked', { dependencies: { kit: 'file:other/kit' } }, { ...kit, '': { dependencies: { kit: 'file:packages/kit' } } }, 'install'],
    ['a version in the range', { devDependencies: { '@getforma/core': '^3.1.0' } }, LOCKED, 'ci'],
    ['a peer that is locked, and an optional one that is not', { peerDependencies: { ...CORE, react: '*' }, peerDependenciesMeta: { react: { optional: true } } }, LOCKED, 'ci'],
    ['a package linked from the app itself, whose link has no version', { dependencies: { kit: '^1.0.0' } }, { ...kit, '': { dependencies: { kit: '^1.0.0' } } }, 'ci'],
    ['a peer at an address', { peerDependencies: { kit: 'file:packages/kit' } }, { ...kit, '': { peerDependencies: { kit: 'file:packages/kit' } } }, 'ci'],
    ['a peer that npm left out of the lockfile it wrote, as with legacy-peer-deps', { peerDependencies: { react: '*' } }, { ...LOCKED, '': { peerDependencies: { react: '*' } } }, 'ci'],
    ['a peer typed in after that', { peerDependencies: { react: '^19' } }, { ...LOCKED, '': { peerDependencies: { react: '*' } } }, 'install'],
    ['a package that only the lockfile still has', {}, LOCKED, 'ci'],
  ])('%s', (_name, pkg, packages, verb) => {
    const dir = tempDir();
    files(dir, pkg, packages);
    expect(npmInstallVerb(dir)).toBe(verb);
  });

  it('npm reads npm-shrinkwrap.json before package-lock.json', () => {
    const dir = tempDir();
    files(dir, TYPED);
    files(dir, TYPED, { ...LOCKED, 'node_modules/@getforma/cli': { version: CLI } }, 'npm-shrinkwrap.json');
    expect(npmInstallVerb(dir)).toBe('ci');
  });

  it('one that is not JSON disagrees', () => {
    const dir = tempDir();
    files(dir, TYPED);
    write(path.join(dir, 'package-lock.json'), '{ "packages": ');
    expect(npmInstallVerb(dir)).toBe('install');
  });

  it.each([
    ['one with no entry of the app itself', '{"lockfileVersion":3,"packages":{}}'],
    ['one of lockfile version 1', '{"lockfileVersion":1,"dependencies":{}}'],
  ])('%s is not known to disagree', (_name, lock) => {
    const dir = tempDir();
    files(dir, TYPED);
    write(path.join(dir, 'package-lock.json'), lock);
    expect(npmInstallVerb(dir)).toBe('ci');
  });

  it('nor is any beside a package.json that forma cannot read', () => {
    const dir = tempDir();
    files(dir, TYPED);
    write(path.join(dir, 'package.json'), '{ "dependencies": ');
    expect(npmInstallVerb(dir)).toBe('ci');
  });
});

describe('BB-251: the printed line, run where it was printed, ends the refusal', () => {
  it('npm refuses npm ci there, and the next line of forma check works', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    renameSync(path.join(admin, 'node_modules'), path.join(admin, 'vendor'));
    // npm, from local folders only.
    const local = { npm_config_cache: tempDir(), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_install_links: 'true' };
    const npm = (line: string) => spawnSync(line, { cwd: admin, shell: true, encoding: 'utf8', env: { ...process.env, ...local } });
    const from = (...names: string[]) => Object.fromEntries(names.map((name) => [name, `file:vendor/${name}`]));
    const pkg = { name: 'admin', private: true, dependencies: from('@getforma/core') };
    write(path.join(admin, 'package.json'), JSON.stringify(pkg));
    expect(npm('npm install --package-lock-only').status).toBe(0);
    write(path.join(admin, 'package.json'), JSON.stringify({ ...pkg, devDependencies: from('@getforma/build', '@getforma/compiler', 'esbuild') }));
    expect(npm('npm ci').stderr).toContain('EUSAGE');

    const refused = JSON.parse((await forma(admin, ['check', '--json'])).out);
    expect(refused.code).toBe('CLI-003');
    const run = npm(refused.next[0]);
    expect(run.status, run.stderr).toBe(0);
    const checked = await forma(admin, ['check', '--json']);
    expect(checked.exit, checked.out).toBe(0);
  }, 60_000);
});
