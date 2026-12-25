// BB-262 (3.2.6 bug hunt, C.1 and A.2): with merge markers left in
// package-lock.json, or a file that is empty or cut short, CLI-003 said npm ci.
// npm refuses that (EUSAGE), since it can read no lockfile, and running forma
// again gave the same line. A lockfile that forma read and that holds no JSON
// object disagrees with package.json: npm install, which settles it. One that
// forma did not read, or of lockfile version 1, is not known to.

import { rmSync, symlinkSync, truncateSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CARGO_LOCK_CAP } from '../../src/core/cargo.js';
import { npmInstallVerb } from '../../src/core/project.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

const LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'admin' } } }, null, 2);
const MERGED = LOCK.replace('  "packages"', '<<<<<<< HEAD\n  "packages"').concat('\n=======\n>>>>>>> a\n');

function folder(lock: string, name = 'package-lock.json'): string {
  const dir = tempDir();
  write(path.join(dir, 'package.json'), '{"name":"admin"}');
  write(path.join(dir, name), lock);
  return dir;
}

describe('BB-262: a lockfile that is not a JSON object', () => {
  it('CLI-003, in the shell and in forma mcp: npm install', async () => {
    const root = makeStack(tempDir(), {});
    write(path.join(root, 'admin', 'package-lock.json'), MERGED);
    const want = { code: 'CLI-003', next: ['cd admin && npm install'], message: expect.stringContaining('run npm install in admin/') };
    expect(JSON.parse((await forma(root, ['info', '--json'])).out)).toMatchObject(want);
    expect((await call(await connect(root), 'check')).structuredContent).toMatchObject(want);
  });

  it.each([
    ['merge markers', MERGED],
    ['an empty file', ''],
    ['a file cut short', LOCK.slice(0, 30)],
    ['a list', '[]'],
    ['null', 'null'],
  ])('%s: npm install', (_name, lock) => {
    expect(npmInstallVerb(folder(lock))).toBe('install');
    expect(npmInstallVerb(folder(lock, 'npm-shrinkwrap.json'))).toBe('install');
  });

  it('beside an npm-shrinkwrap.json, which npm reads instead: npm ci', () => {
    const dir = folder(MERGED);
    write(path.join(dir, 'npm-shrinkwrap.json'), LOCK);
    expect(npmInstallVerb(dir)).toBe('ci');
  });
});

describe('BB-262: a lockfile that is not known to disagree keeps npm ci', () => {
  it('one that forma does not read: over the cap, or a link out of the folder', () => {
    const large = folder(MERGED);
    truncateSync(path.join(large, 'package-lock.json'), CARGO_LOCK_CAP + 1);
    expect(npmInstallVerb(large)).toBe('ci');
    const link = folder(MERGED);
    rmSync(path.join(link, 'package-lock.json'));
    symlinkSync(path.join(folder(MERGED), 'package-lock.json'), path.join(link, 'package-lock.json'));
    expect(npmInstallVerb(link)).toBe('ci');
    // npm reads the shrinkwrap, whatever the other one holds.
    write(path.join(large, 'npm-shrinkwrap.json'), '');
    truncateSync(path.join(large, 'npm-shrinkwrap.json'), CARGO_LOCK_CAP + 1);
    write(path.join(large, 'package-lock.json'), MERGED);
    expect(npmInstallVerb(large)).toBe('ci');
  });

  it('one of lockfile version 1, and one with a byte order mark', () => {
    expect(npmInstallVerb(folder('{"lockfileVersion":1,"dependencies":{}}'))).toBe('ci');
    expect(npmInstallVerb(folder(`\uFEFF${LOCK}`))).toBe('ci');
  });
});
