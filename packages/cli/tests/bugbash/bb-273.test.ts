// BB-273 (3.2.6 bug hunt, E.2): in an app without a lockfile, CLI-003 for an
// esbuild or a compiler that does not load said npm ci, and so did forma
// verify. npm refuses that without a lockfile, in admin/ too, and the same
// refusal came back. Every install line has npm install there, as the one for a
// package that is missing.

import { renameSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { stackApp, verify } from './r3-verify-app.js';

const LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/@getforma/core': { version: '3.2.0' } } });
const PKG = { name: 'admin', dependencies: { '@getforma/core': '=3.2.0' } };

describe('BB-273: a broken install in an app without a lockfile', () => {
  it('forma check and forma mcp: npm install, and npm ci once there is a lockfile', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'package.json'), JSON.stringify(PKG));
    renameSync(path.join(admin, 'node_modules', 'esbuild'), path.join(admin, 'node_modules', 'away'));
    const check = async (cwd: string) => JSON.parse((await forma(cwd, ['check', '--json', '--no-types'])).out);
    expect(await check(admin)).toMatchObject({ code: 'CLI-003', next: ['npm install'], message: expect.stringContaining('run npm install') });
    expect((await call(await connect(root), 'check', { noTypes: true })).structuredContent).toMatchObject({ next: ['cd admin && npm install'] });
    write(path.join(admin, 'package-lock.json'), LOCK);
    expect(await check(admin)).toMatchObject({ code: 'CLI-003', next: ['npm ci'] });
  });

  it.each([
    ['esbuild that cannot run', 'Error: The package "@esbuild/linux-x64" could not be found, and is needed by esbuild.'],
    ['a build that fails on the network', 'npm error code ENOTFOUND\\nnpm error network request to https://registry.npmjs.org failed'],
  ])('forma verify, %s: the same', async (_name, stderr) => {
    const root = stackApp(`console.error('${stderr}'); process.exitCode = 1;`);
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ ...PKG, scripts: { 'build:ssr': 'node build-fake.cjs' } }));
    expect((await verify(root, 'build')).data.next).toEqual([expect.stringMatching(/^npm install in admin\//)]);
    write(path.join(root, 'admin', 'package-lock.json'), LOCK);
    expect((await verify(root, 'build')).data.next).toEqual([expect.stringMatching(/^npm ci in admin\//)]);
  }, 60_000);
});
