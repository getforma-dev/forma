import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { makeStack, tempDir, write } from '../fixtures.js';

const bin = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

function run(cwd: string, command: string, env: NodeJS.ProcessEnv = {}) {
  return spawnSync(command, {
    cwd, encoding: 'utf8', shell: true,
    env: { ...process.env, npm_config_cache: tempDir(), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', ...env },
  });
}

it.each([
  { locked: true, linked: false, omit: undefined },
  { locked: true, linked: false, omit: 'environment' },
  { locked: false, linked: false, omit: 'config' },
  { locked: false, linked: false, omit: undefined },
  { locked: false, linked: true, omit: undefined },
])('repairs a partial CLI from a separate Stack root npm project, lock = $locked, linked = $linked, omit = $omit', ({ locked, linked, omit }) => {
  const base = tempDir();
  const root = path.join(base, 'backend');
  const admin = path.join(root, 'admin');
  const owner = linked ? path.join(base, 'Collection desk') : admin;
  mkdirSync(owner, { recursive: true });
  if (linked) {
    mkdirSync(root);
    symlinkSync(owner, admin, process.platform === 'win32' ? 'junction' : 'dir');
  }
  const source = path.join(owner, 'vendor');
  write(path.join(source, 'package.json'), JSON.stringify({ name: '@getforma/cli', version: '3.2.1', type: 'module', files: ['bin', 'dist'] }));
  mkdirSync(path.join(source, 'bin'));
  copyFileSync(bin, path.join(source, 'bin', 'forma.js'));
  write(path.join(source, 'dist', 'cli.js'), "export const run = () => { console.log('restored'); return 0; };\n");
  const packed = run(source, 'npm pack --silent');
  expect(packed.status, packed.stderr).toBe(0);
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'frontend', devDependencies: { '@getforma/cli': 'file:vendor/' + packed.stdout!.trim() } }));
  write(path.join(root, 'package.json'), '{"name":"independent-desk","version":"1.0.0"}');
  expect(run(root, 'npm install').status).toBe(0);
  if (omit === 'config') write(path.join(owner, '.npmrc'), 'omit=dev\n');
  const env: NodeJS.ProcessEnv = omit === 'environment' ? { NODE_ENV: 'production' } : {};
  expect(run(owner, 'npm install --include=dev', env).status).toBe(0);
  const rootLock = readFileSync(path.join(root, 'package-lock.json'));
  const cli = path.join(admin, 'node_modules', '@getforma', 'cli');
  const binary = path.join(cli, 'bin', 'forma.js');
  const check = () => spawnSync(process.execPath, [binary, 'info', '--json'], { cwd: root, encoding: 'utf8' });
  expect(check().stdout.trim()).toBe('restored');
  rmSync(path.join(cli, 'dist', 'cli.js'));
  if (!locked) rmSync(path.join(admin, 'package-lock.json'));
  const refused = check();
  expect(refused.status).toBe(3);
  const response = JSON.parse(refused.stdout);
  expect(response.code).toBe('CLI-003');
  const human = spawnSync(process.execPath, [binary, 'info'], { cwd: root, encoding: 'utf8' });
  expect(human.stderr.split('\n').filter(line => line.startsWith('next: '))).toEqual(response.next.map((step: string) => 'next: ' + step));
  for (const next of response.next) {
    // Each step is pasted independently in the calling shell, including
    // Windows PowerShell 5.1, which does not parse the && operator.
    expect(next).not.toContain('&&');
    const repair = process.platform === 'win32'
      ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', next + '; exit $LASTEXITCODE'], {
          cwd: root, encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true', ...env },
        })
      : run(root, next, env);
    expect(repair.status, repair.stderr).toBe(0);
  }
  expect(readFileSync(path.join(root, 'package-lock.json'))).toEqual(rootLock);
  expect(check().stdout.trim()).toBe('restored');
}, 60_000);

it('repairs a workspace-owned nested installation without losing its private workspace dependency', () => {
  const root = tempDir();
  const member = path.join(root, 'apps', 'studio');
  write(path.join(root, 'package.json'), JSON.stringify({ name: 'club', private: true, workspaces: ['apps/*', 'packages/*'] }));
  write(path.join(root, '.npmrc'), 'install-strategy=nested\n');
  write(path.join(root, 'packages', 'score', 'package.json'), JSON.stringify({ name: '@club/score', version: '1.0.0', private: true }));
  const source = path.join(member, 'vendor');
  write(path.join(source, 'package.json'), JSON.stringify({ name: '@getforma/cli', version: '3.2.1', type: 'module', files: ['bin', 'dist'] }));
  mkdirSync(path.join(source, 'bin'));
  copyFileSync(bin, path.join(source, 'bin', 'forma.js'));
  write(path.join(source, 'dist', 'cli.js'), "export const run = () => { console.log('restored'); return 0; };\n");
  const pack = run(source, 'npm pack --silent');
  expect(pack.status, pack.stderr).toBe(0);
  write(path.join(member, 'package.json'), JSON.stringify({
    name: 'studio', private: true, dependencies: { '@club/score': '1.0.0', '@getforma/cli': 'file:vendor/' + pack.stdout!.trim() },
  }));
  const install = run(root, 'npm install');
  expect(install.status, install.stderr).toBe(0);
  const cli = path.join(member, 'node_modules', '@getforma', 'cli');
  const check = () => spawnSync(process.execPath, [path.join(cli, 'bin', 'forma.js'), '--json'], { cwd: member, encoding: 'utf8' });
  expect(check().stdout.trim()).toBe('restored');
  rmSync(path.join(cli, 'dist', 'cli.js'));
  const refusal = check();
  expect(refusal.status).toBe(3);
  const repair = run(member, JSON.parse(refusal.stdout).next[0]);
  expect(repair.status, repair.stderr).toBe(0);
  expect(check().stdout.trim()).toBe('restored');
}, 60_000);

it.skipIf(process.platform === 'win32')('runs the npm bin with --preserve-symlinks-main and reports a missing dist through it', () => {
  const root = tempDir();
  write(path.join(root, 'package.json'), '{"name":"desk","private":true}');
  const modules = path.join(root, 'node_modules');
  const pkg = path.join(modules, '@getforma', 'cli');
  write(path.join(pkg, 'package.json'), '{"name":"@getforma/cli","type":"module"}');
  mkdirSync(path.join(pkg, 'bin'));
  copyFileSync(bin, path.join(pkg, 'bin', 'forma.js'));
  write(path.join(pkg, 'dist', 'cli.js'), "export const run = async args => { console.log(args.join(' ')); return 2; };\n");
  mkdirSync(path.join(modules, '.bin'));
  const link = path.join(modules, '.bin', 'forma');
  symlinkSync('../@getforma/cli/bin/forma.js', link);
  const invoke = () => spawnSync(process.execPath, ['--preserve-symlinks-main', link, 'verify', 'full', '--json'], { cwd: root, encoding: 'utf8' });
  expect(invoke()).toMatchObject({ status: 2, stdout: 'verify full --json\n', stderr: '' });
  rmSync(path.join(pkg, 'dist', 'cli.js'));
  const missing = invoke();
  expect(missing).toMatchObject({ status: 3, stderr: '' });
  expect(JSON.parse(missing.stdout)).toMatchObject({ code: 'CLI-003', next: [
    'npm --prefix . install --package-lock-only --package-lock=true --include=dev',
    'npm --prefix . ci --include=dev',
  ] });
});

it('formats a late check-worker refusal from the original shell directory', () => {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  const pkg = path.join(admin, 'node_modules', '@getforma', 'cli');
  const checkout = path.resolve(path.dirname(bin), '..');
  write(path.join(admin, 'package-lock.json'), '{"lockfileVersion":3}');
  mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  copyFileSync(bin, path.join(pkg, 'bin', 'forma.js'));
  copyFileSync(path.join(checkout, 'package.json'), path.join(pkg, 'package.json'));
  cpSync(path.join(checkout, 'dist'), path.join(pkg, 'dist'), { recursive: true });
  symlinkSync(path.join(checkout, 'node_modules'), path.join(pkg, 'node_modules'), 'junction');
  rmSync(path.join(pkg, 'dist', 'types-worker.js'));
  const notes = path.join(root, 'src');
  mkdirSync(notes);
  for (const [cwd, folder] of [[root, 'admin'], [notes, '../admin'], [admin, '.']]) {
    const check = spawnSync(process.execPath, [path.join(pkg, 'bin', 'forma.js'), 'check', '--json'], { cwd, encoding: 'utf8' });
    expect(check.status, check.stdout + check.stderr).toBe(3);
    const refusal = JSON.parse(check.stdout);
    expect(refusal.code).toBe('CLI-003');
    expect(refusal.next).toHaveLength(1);
    const prefix = folder === '.' ? '.' : `"${folder}"`;
    expect(refusal.next[0]).toContain(`npm --prefix ${prefix} ci`);
  }
}, 60_000);

it('restores the installed member version when a stale workspace lock records a different CLI at the same path', () => {
  const root = tempDir();
  const member = path.join(root, 'apps', 'desk');
  write(path.join(root, 'package.json'), JSON.stringify({ name: 'village', private: true, workspaces: ['apps/*'] }));
  write(path.join(root, '.npmrc'), 'install-strategy=nested\n');
  const branch = tempDir();
  const env = { npm_config_cache: tempDir() };
  for (const [version, project] of [['3.2.2', member], ['3.2.1', branch]]) {
    const src = path.join(project, 'vendor');
    write(path.join(src, 'package.json'), JSON.stringify({ name: '@getforma/cli', version, type: 'module', files: ['bin', 'dist'] }));
    mkdirSync(path.join(src, 'bin'), { recursive: true });
    copyFileSync(bin, path.join(src, 'bin', 'forma.js'));
    write(path.join(src, 'dist', 'cli.js'), `export const run = () => { console.log('${version}'); return 0; };\n`);
    const packed = run(src, 'npm pack --silent', env);
    expect(packed.status, packed.stderr).toBe(0);
    copyFileSync(path.join(src, packed.stdout!.trim()), path.join(src, 'cli.tgz'));
    write(path.join(project, 'package.json'), JSON.stringify({ name: 'desk', private: true, devDependencies: { '@getforma/cli': 'file:vendor/cli.tgz' } }));
    const install = run(project === member ? root : branch, 'npm install', env);
    expect(install.status, install.stderr).toBe(0);
  }
  for (const file of ['package-lock.json', 'vendor/cli.tgz']) copyFileSync(path.join(branch, file), path.join(member, file));
  const isolate = run(member, 'npm --prefix . ci', env);
  expect(isolate.status, isolate.stderr).toBe(0);
  const rel = 'node_modules/@getforma/cli';
  const cli = path.join(member, rel);
  expect(JSON.parse(readFileSync(path.join(root, 'node_modules/.package-lock.json'), 'utf8')).packages['apps/desk/' + rel].version).toBe('3.2.2');
  expect(JSON.parse(readFileSync(path.join(member, 'package-lock.json'), 'utf8')).packages[rel].version).toBe('3.2.1');
  rmSync(path.join(member, 'node_modules', '.package-lock.json'));
  rmSync(path.join(cli, 'dist', 'cli.js'));
  const launch = () => spawnSync(process.execPath, [path.join(cli, 'bin', 'forma.js'), '--json'], { cwd: member, encoding: 'utf8' });
  const broken = launch();
  expect(broken.status).toBe(3);
  for (const next of JSON.parse(broken.stdout).next) {
    const repair = run(member, next, env);
    expect(repair.status, repair.stderr).toBe(0);
  }
  expect(launch().stdout.trim()).toBe('3.2.1');

  // Both versions are still recorded. If the partial package no longer
  // identifies its version or installation, do not pick one for the caller.
  rmSync(path.join(member, 'node_modules', '.package-lock.json'));
  rmSync(path.join(cli, 'dist', 'cli.js'));
  write(path.join(cli, 'package.json'), '{"name":"@getforma/cli","type":"module"}');
  const ambiguous = launch();
  expect(ambiguous.status).toBe(3);
  expect(JSON.parse(ambiguous.stdout)).toMatchObject({ code: 'CLI-003', next: [expect.stringContaining('intended lockfile')] });
}, 60_000);
