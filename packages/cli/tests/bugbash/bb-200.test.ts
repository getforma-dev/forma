// BB-200 (bug bash round 8, D.1): a 3.2 app (package-lock.json at 3.2.0) with a
// 3.1.0 install left in its node_modules was told to upgrade the app to Forma
// 3.2 and given an npm i line that rewrites its committed ranges. The fault is
// the install: the next line is npm ci in that folder. An app whose own
// declarations are below 3.2 keeps the upgrade guide line.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { findProject } from '../../src/core/project.js';
import { readVersions, UPGRADE_GUIDE_LINE } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

const OLD = { core: '3.1.0', build: '3.1.0', compiler: '3.1.0' };

/** A package-lock.json (lockfile 3) that gives every Forma package at `version`. */
function lock(npmDir: string, version: string): void {
  const packages: Record<string, unknown> = { '': { name: 'admin', dependencies: { '@getforma/core': '^3.2.0' } } };
  for (const name of ['core', 'build', 'compiler']) packages[`node_modules/@getforma/${name}`] = { version };
  write(path.join(npmDir, 'package-lock.json'), JSON.stringify({ name: 'admin', lockfileVersion: 3, requires: true, packages }));
}

const read = (root: string) => readVersions(findProject(root), '3.2.1');

describe('BB-200: a stale install is not an old app', () => {
  it('a stack app whose package-lock.json gives 3.2: npm ci in admin/, and no upgrade line', () => {
    const root = makeStack(tempDir(), OLD);
    lock(path.join(root, 'admin'), '3.2.0');
    const report = read(root);
    expect(report.match).toBe(false);
    expect(report.next).toEqual(['npm ci']);
    expect(report.message).toContain('admin/');
  });

  it('a TypeScript-only app: npm ci in its own folder', () => {
    const root = makeTsOnly(tempDir(), { core: '3.1.0', build: '3.1.0' });
    lock(root, '3.2.0');
    expect(read(root).next).toEqual(['npm ci']);
  });

  it('guard: an app whose package-lock.json gives 3.1 keeps the upgrade guide line', () => {
    const root = makeStack(tempDir(), OLD, null);
    lock(path.join(root, 'admin'), '3.1.0');
    expect(read(root).next[0]).toBe(UPGRADE_GUIDE_LINE);
  });

  it.each(['^3.2.0', '~3.2.0', '=3.2.0'])('an installed minor below the declared range %s, without a lock, needs npm install', (range) => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.2.0', compiler: '3.2.0' }, null);
    write(path.join(root, 'admin/package.json'), JSON.stringify({ dependencies: { '@getforma/core': range } }));
    expect(read(root).next).toEqual(['npm install']);
    expect(read(root).message).toContain('package.json');
    let refusal: unknown;
    try { syncAgents(root, { cliVersion: '3.2.1', check: true, skill: false }); } catch (err) { refusal = err; }
    expect(refusal).toMatchObject({ code: 'CLI-001', next: ['npm install'] });
  });

  it.each([
    ['3.1.0', '3.2.0', false],
    ['3.2.1', '3.2.0', false],
    ['>=3.2.1 <3.3', '3.2.0', false],
    ['~3.2.0', '3.2.1', true],
    ['3.1.x || 3.2.1', '3.2.0', false],
    ['npm:@getforma/core@3.2.0', '3.2.0', true],
    ['^3.2.0', '3.2.0-rc.2', false],
    ['^3.2.0-rc.1', '3.2.0', true],
    ['~3.2.0-rc.1', '3.2.1', true],
    ['>3.2.0-rc.1 <3.3', '3.2.0-rc.10', true],
    ['>3.2.0-rc.10 <3.3', '3.2.0-rc.2', false],
    ['^3.2.0-rc.1', '3.2.1-rc.2', false],
    ['<=3.2.0-rc.1', '3.2.0', false],
    ['3.1.0 - 3.2.0-rc.2', '3.2.0-rc.1', true],
    ['3.1.0 - 3.2.0-rc.2', '3.2.0', false],
  ])('compares live declaration %s to exact shrinkwrap version %s before promising npm ci', (declared, locked, compatible) => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.2.0', compiler: '3.2.0' }, null);
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': declared } }));
    lock(admin, '3.2.1');
    write(path.join(admin, 'npm-shrinkwrap.json'), JSON.stringify({ lockfileVersion: 3, packages: {
      '': { dependencies: { '@getforma/core': '3.2.0' } },
      'node_modules/@getforma/core': { version: locked },
    } }));
    expect(read(root).next.includes('npm ci')).toBe(compatible);
    let refusal: unknown;
    try { syncAgents(root, { cliVersion: '3.2.1', check: true, skill: false }); } catch (err) { refusal = err; }
    expect(refusal).toBeInstanceOf(CliRefusal);
    expect((refusal as CliRefusal).next.includes('npm ci')).toBe(compatible);
  });

  it.each([
    [{ dependencies: '3.2.0', devDependencies: '3.1.0' }, false],
    [{ dependencies: '3.1.0', devDependencies: '3.2.0' }, true],
    [{ optionalDependencies: '3.2.0', devDependencies: '3.1.0' }, false],
    [{ dependencies: '3.2.0', optionalDependencies: '3.1.0' }, false],
  ] as const)('uses npm’s effective range when core is declared in multiple fields: %j', (groups, canRepair) => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.2.0', compiler: '3.2.0' }, null);
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'package.json'), JSON.stringify(Object.fromEntries(
      Object.entries(groups).map(([group, version]) => [group, { '@getforma/core': version }]),
    )));
    expect(read(root).next.includes('npm install')).toBe(canRepair);
    lock(admin, '3.2.0');
    expect(read(root).next.includes('npm ci')).toBe(canRepair);
  });

  it.each([true, false])('a local CLI tarball with a numbered path agrees with the lock: %s', (same) => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.2.0', compiler: '3.2.0' }, null);
    const admin = path.join(root, 'admin');
    const saved = 'file:../forma416-review/cli-3.2.1.tgz';
    const live = same ? saved : 'file:../forma417-review/cli-3.2.1.tgz';
    const dependencies = { '@getforma/core': '~3.2.0' };
    write(path.join(admin, 'package.json'), JSON.stringify({ dependencies, devDependencies: { '@getforma/cli': live } }));
    write(path.join(admin, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: {
      '': { dependencies, devDependencies: { '@getforma/cli': saved } },
      'node_modules/@getforma/core': { version: '3.2.0' },
      'node_modules/@getforma/cli': { version: '3.2.1', resolved: saved },
    } }));
    expect(read(root).next.includes('npm ci')).toBe(same);
    let refusal: unknown;
    try { syncAgents(root, { cliVersion: '3.2.1', check: true, skill: false }); } catch (err) { refusal = err; }
    expect((refusal as CliRefusal).next.includes('npm ci')).toBe(same);
  });

  it('checks the live declarations of the other direct dependencies when only core is stale', () => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.2.0', compiler: '3.2.0' }, null);
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'package.json'), JSON.stringify({
      dependencies: { '@getforma/core': '3.2.0' }, devDependencies: { '@getforma/build': '3.2.1' },
    }));
    lock(admin, '3.2.0');
    expect(read(root).next).not.toContain('npm ci');
  });

  it('does not call an install stale when the range allows its current minor', () => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.2.0', compiler: '3.2.0' }, null);
    write(path.join(root, 'admin/package.json'), JSON.stringify({ dependencies: { '@getforma/core': '^3.1.0' } }));
    expect(read(root).next).toContain(UPGRADE_GUIDE_LINE);
  });

  it('two stale packages: the message says are, not is', () => {
    const root = makeStack(tempDir(), OLD);
    lock(path.join(root, 'admin'), '3.2.0');
    expect(read(root).message).toContain(' are older');
  });

  it('forma agents on the same app agrees: npm ci in admin/, and no upgrade line', () => {
    const root = makeStack(tempDir(), OLD);
    lock(path.join(root, 'admin'), '3.2.0');
    let refusal: unknown = null;
    try {
      syncAgents(root, { cliVersion: '3.2.1', check: true, skill: false });
    } catch (err) {
      refusal = err;
    }
    expect(refusal).toBeInstanceOf(CliRefusal);
    expect((refusal as CliRefusal).code).toBe('CLI-001');
    expect((refusal as CliRefusal).next).toEqual(['npm ci']);
  });

  it('guard: forma agents on an app whose package-lock.json gives 3.1 keeps the upgrade guide line', () => {
    const root = makeStack(tempDir(), OLD);
    lock(path.join(root, 'admin'), '3.1.0');
    let refusal: unknown = null;
    try {
      syncAgents(root, { cliVersion: '3.2.1', check: true, skill: false });
    } catch (err) {
      refusal = err;
    }
    expect((refusal as CliRefusal).next[0]).toBe(UPGRADE_GUIDE_LINE);
  });
});
