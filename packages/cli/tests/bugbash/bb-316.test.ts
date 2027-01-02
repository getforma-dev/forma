// BB-316 (3.2.8 bug hunt, round 1, A.5): yarn dlx @getforma/cli new, with yarn 4,
// ended in "internal error: create-app exited with status 1: }". yarn runs the
// packages out of zip files there (Plug'n'Play), and create-app copies its
// starter with fs.cpSync, which cannot read in one (ENOTDIR). forma new now
// refuses before anything runs, with the reason and the line that works. Tried
// with yarn 4.19; its other commands work through yarn dlx.

import { cpSync, readdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newSeams } from '../../src/commands/new.js';
import { tempDir } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { CLI } from './r3-verify-app.js';

const real = newSeams.bin;
const ZIP = '/tmp/xfs-1/dlx-2/.yarn/cache/@getforma-create-app-npm-3.2.0-a0e0b4e73d-389cae1d40.zip/node_modules/@getforma/create-app/dist/index.js';
/** As yarn's runtime has it, in a process that it starts. */
const pnp = (version: string) => Object.defineProperty(process.versions, 'pnp', { value: version, configurable: true, enumerable: true });

afterEach(() => {
  newSeams.bin = real;
  Reflect.deleteProperty(process.versions, 'pnp');
  vi.restoreAllMocks();
});

describe("BB-316: forma new where yarn's Plug'n'Play runs it", () => {
  it.each([
    ['as it was typed', [], ''],
    ['with the client', ['--agents', 'claude'], ' --agents claude'],
  ])('refuses before create-app starts, with the npx line %s', async (_name, more, rest) => {
    pnp('3');
    newSeams.bin = () => ZIP;
    const spawned = vi.spyOn(newSeams, 'spawn');
    const cwd = tempDir();
    const { exit, out } = await forma(cwd, ['new', 'shop', '--template', 'minimal', ...more, '--json']);
    expect(exit).toBe(3);
    expect(JSON.parse(out)).toMatchObject({
      code: 'CLI-003',
      message: "forma new cannot run through yarn's Plug'n'Play: yarn keeps the starter in a zip file, and create-app cannot copy it from there",
      next: [`npx -y @getforma/cli@${CLI} new shop --template minimal${rest}`],
    });
    expect(spawned).not.toHaveBeenCalled();
    expect(readdirSync(cwd)).toEqual([]);
  });

  it("control: under yarn's runtime with create-app in a folder (yarn unplug), and in a folder that is only named so, it runs", async () => {
    const inFolder = path.join(tempDir(), 'kept.zip', 'create-app');
    const installed = path.resolve(real(), '..', '..');
    cpSync(installed, inFolder, { recursive: true });
    symlinkSync(path.resolve(installed, '..', '..'), path.join(inFolder, 'node_modules'), 'junction');
    for (const [runtime, bin] of [[true, real()], [false, path.join(inFolder, 'dist', 'index.js')]] as const) {
      if (runtime) pnp('3');
      else Reflect.deleteProperty(process.versions, 'pnp');
      newSeams.bin = () => bin;
      const cwd = tempDir();
      expect(await forma(cwd, ['new', 'shop', '--template', 'minimal'])).toMatchObject({ exit: 0, err: '' });
      expect(readdirSync(cwd)).toEqual(['shop']);
    }
  });
});
