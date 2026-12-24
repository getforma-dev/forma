// BB-246 (3.2.4 bug hunt, round 1, D.3): with the npm packages at 3.2 and
// Cargo.lock still at 3.1, forma agents wrote "This app is on Forma 3.2.0 (the
// lockfiles pin it) ... Never change Forma versions", exit 0, while info and
// check refused the app and said to change them. agents looked at
// @getforma/core alone. It now makes the comparison that info and check make,
// before any write, and gives its next lines.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UPGRADE_GUIDE_LINE } from '../../src/core/versions.js';
import { cargoLock, type Installed, makeStack, tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';

const NEW: Installed = { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' };
const crates = (version: string) => ({ 'forma-server': version, 'forma-ir': version, 'forma-ir-derive': version });

/** forma agents (or --check) in `root`, and whether it wrote. */
async function agents(root: string, ...args: string[]) {
  const { exit, out } = await forma(root, ['agents', '--json', ...args]);
  return { exit, answer: JSON.parse(out), wrote: existsSync(path.join(root, 'AGENTS.md')) || existsSync(path.join(root, 'CLAUDE.md')) };
}

describe('BB-246: forma agents compares what info compares', () => {
  it.each<[string, Installed, string]>([
    ['the crates still at 3.1', NEW, '3.1.0'],
    ['another npm package still at 3.1', { ...NEW, build: '3.1.0' }, '3.2.0'],
    ['@getforma/core still at 3.1', { ...NEW, core: '3.1.0' }, '3.2.0'],
    ['every npm package still at 3.1', { core: '3.1.0', build: '3.1.0', compiler: '3.1.0' }, '3.2.0'],
  ])('%s: CLI-001 with the next lines of info, and nothing is written', async (_name, installed, crate) => {
    const root = makeStack(tempDir(), installed, crates(crate));
    const info = await forma(root, ['info', '--json']);
    expect(info.exit).toBe(3);
    for (const flags of [['--check'], [], ['--client', 'claude']]) {
      const r = await agents(root, ...flags);
      expect(r).toMatchObject({ exit: 3, answer: { code: 'CLI-001', next: JSON.parse(info.out).next }, wrote: false });
    }
  });

  it('the crates of the report: the lines move them, after the upgrade guide', async () => {
    const { answer } = await agents(makeStack(tempDir(), NEW, crates('3.1.0')));
    expect(answer.next).toEqual([UPGRADE_GUIDE_LINE, ...['forma-server', 'forma-ir', 'forma-ir-derive'].map((name) => `cargo update -p ${name} --precise 3.2.0`)]);
  });

  it('an install that npm left without its dev dependencies is compared by what is there', async () => {
    expect(await agents(makeStack(tempDir(), { core: '3.2.0' }, crates('3.1.0')))).toMatchObject({ exit: 3, answer: { code: 'CLI-001' }, wrote: false });
    expect(await agents(makeStack(tempDir(), { core: '3.2.0' }, crates('3.2.0')))).toMatchObject({ exit: 0, wrote: true });
  });

  it('guard: nothing installed yet (BB-056), or a Cargo.lock that cargo may not use (BB-166), is no mismatch', async () => {
    const workspace = tempDir();
    write(path.join(workspace, 'Cargo.toml'), '[workspace]\nmembers = ["apps/*"]\n');
    const member = makeStack(path.join(workspace, 'apps', 'shop'), NEW, null);
    write(path.join(member, 'Cargo.lock'), cargoLock(crates('3.1.0')));
    for (const root of [makeStack(tempDir(), {}, crates('3.1.0')), member, makeStack(tempDir(), NEW, crates('3.2.0'))]) {
      expect(await agents(root)).toMatchObject({ exit: 0, wrote: true });
      expect(await agents(root, '--check')).toMatchObject({ exit: 0, answer: { ok: true } });
    }
  });
});
