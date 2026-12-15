// BB-089 (bug bash round 4, A.1): a build that was interrupted leaves
// @getforma/build's working folder beside the output folder
// (admin/.dist.forma-staging-<pid>-<hex>, admin/.dist.forma-previous-...), and
// the next build removes it. verify counted its files as inputs, so the next
// run on a healthy, unedited app was stale and exit 2.

import { rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changedInputs, snapshotInputs } from '../../src/commands/verify.js';
import { write } from '../fixtures.js';
import { stackApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const LEFT = ['.dist.forma-staging-98156-8352611e', '.dist.forma-previous-77034-7e19befe'];

describe('BB-089: what an interrupted build left beside its output is no input', () => {
  it('verify on an app where the build removes both folders is not stale', async () => {
    const root = stackApp(`${WRITES_MANIFEST()}for (const d of ${JSON.stringify(LEFT)}) fs.rmSync(d, { recursive: true, force: true });\n`);
    for (const dir of LEFT) write(path.join(root, 'admin', dir, 'sw.js'), 'x');
    const r = await verify(root, 'build');
    expect(r.data.info.filter((l) => l.startsWith('inputs changed'))).toEqual([]);
    expect(r.data.stale).toBe(false);
    expect(r.exit).toBe(0);
  });

  it('nor where build.ts does not say which folder it writes (BB-105)', async () => {
    const left = LEFT.map((dir) => dir.replace('.dist.', '.out.'));
    const root = stackApp(`const fs = require('fs');\nfor (const d of ${JSON.stringify(left)}) fs.rmSync(d, { recursive: true, force: true });\n`);
    write(path.join(root, 'admin', 'build.ts'), "import { build } from '@getforma/build';\nawait build({ ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } }, outputDir: process.env.OUT });\n");
    for (const dir of left) write(path.join(root, 'admin', dir, 'sw.js'), 'x');
    const r = await verify(root, 'build');
    expect(r.data.info.filter((l) => l.startsWith('inputs changed'))).toEqual([]);
    expect(r.data.stale).toBe(false);
  });

  it('any other name there, and the same names beside another folder, stay inputs', () => {
    const root = stackApp('');
    const admin = path.join(root, 'admin');
    const others = ['.dist.forma-notes/a.js', '.out.forma-staging-1-8352611e/a.js', '.dist.forma-staging-x/a.js', 'src/.dist.forma-staging-1-8352611e/a.js'];
    for (const file of others) write(path.join(admin, file), 'x');
    const take = () => snapshotInputs(root, [path.join(admin, 'dist')], { npmDir: admin, rust: false });
    const before = take();
    for (const file of others) rmSync(path.join(admin, file));
    expect(changedInputs(before, take())).toEqual(others.map((file) => path.join(admin, file)).sort());
  });
});
