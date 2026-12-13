import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { tempDir, write } from '../fixtures.js';

const bin = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

function run(cwd: string, command: string) {
  return spawnSync(command, {
    cwd, encoding: 'utf8', shell: true,
    env: { ...process.env, npm_config_cache: tempDir(), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false' },
  });
}

it.each([
  { locked: true, linked: false },
  { locked: false, linked: false },
  { locked: false, linked: true },
])('repairs a partial CLI from a separate Stack root npm project, lock = $locked, linked = $linked', ({ locked, linked }) => {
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
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'frontend', dependencies: { '@getforma/cli': 'file:vendor/' + packed.stdout!.trim() } }));
  write(path.join(root, 'package.json'), '{"name":"independent-desk","version":"1.0.0"}');
  expect(run(root, 'npm install').status).toBe(0);
  expect(run(owner, 'npm install').status).toBe(0);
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
  for (const next of response.next) {
    const repair = run(root, next);
    expect(repair.status, repair.stderr).toBe(0);
  }
  expect(readFileSync(path.join(root, 'package-lock.json'))).toEqual(rootLock);
  expect(check().stdout.trim()).toBe('restored');
}, 60_000);
