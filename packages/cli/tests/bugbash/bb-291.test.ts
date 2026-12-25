// BB-291 (3.2.6 bug hunt, round 2, C.2): another git worktree inside the app, as
// Claude Code makes them in .claude/worktrees/<name>, made verify stale when a
// file there changed, also one that cargo wrote into its target/. No step of the
// run reads them: they are another checkout's.

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changedInputs, snapshotInputs } from '../../src/core/inputs.js';
import { write } from '../fixtures.js';
import { stackApp, tsOnlyApp, WRITES_MANIFEST } from './r3-verify-app.js';

const TAG = 'Signature: 8a477f597d28d172789f06886806bc55\n# This file is a cache directory tag created by cargo.\n';

/** What counts as changed when each of the files is written between two snapshots. */
function changed(root: string, files: string[], npmDir = path.join(root, 'admin'), rust = true): string[] {
  const snap = () => snapshotInputs(root, [], { npmDir, rust, env: {} });
  const before = snap();
  for (const file of files) write(path.join(root, ...file.split('/')), `// edit ${file}\n`);
  return changedInputs(before, snap()).map((file) => path.relative(root, file).split(path.sep).join('/'));
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
const TREE = '.claude/worktrees/fix';

function withWorktree(root: string): string {
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  git(root, 'worktree', 'add', '-q', TREE, '-b', 'fix');
  return root;
}

describe('BB-291: what is another checkout\'s is no input', () => {
  it('a worktree inside the app: its sources and its target/ are left out, the app\'s own are not', () => {
    const root = withWorktree(stackApp(WRITES_MANIFEST()));
    expect(changed(root, [`${TREE}/src/main.rs`, `${TREE}/target/debug/build/x/out/made.rs`, 'src/main.rs'])).toEqual(['src/main.rs']);
  });

  it('a worktree inside a TypeScript-only app, whose root is its npm folder', () => {
    const root = withWorktree(tsOnlyApp(WRITES_MANIFEST()));
    expect(changed(root, [`${TREE}/src/home/app.tsx`, 'src/home/app.tsx'], root, false)).toEqual(['src/home/app.tsx']);
  });

  it('an app that is a worktree itself is an app as any other', () => {
    const tree = path.join(withWorktree(stackApp(WRITES_MANIFEST())), ...TREE.split('/'));
    expect(changed(tree, ['src/main.rs'])).toEqual(['src/main.rs']);
  });

  it('a cargo target folder of another name; a folder with another tag is none', () => {
    const root = stackApp(WRITES_MANIFEST());
    write(path.join(root, 'tools/out/CACHEDIR.TAG'), TAG);
    write(path.join(root, 'crates/CACHEDIR.TAG'), 'mine\n');
    expect(changed(root, ['tools/out/debug/made.rs', 'crates/a/src/lib.rs'])).toEqual(['crates/a/src/lib.rs']);
  });

  it('a submodule still counts', () => {
    const root = stackApp(WRITES_MANIFEST());
    write(path.join(root, 'vendor/one/.git'), 'gitdir: ../../.git/modules/vendor/one\n');
    expect(changed(root, ['vendor/one/src/lib.rs'])).toEqual(['vendor/one/src/lib.rs']);
  });

  it('a file in a worktree that cargo\'s dep-info names still counts', () => {
    const root = withWorktree(stackApp(WRITES_MANIFEST()));
    const file = path.join(root, ...TREE.split('/'), 'src/main.rs');
    write(path.join(root, 'target/debug/app.d'), `${path.join(root, 'target/debug/app')}: ${file.replace(/ /g, '\\ ')}\n`);
    expect(changed(root, [`${TREE}/src/main.rs`])).toEqual([`${TREE}/src/main.rs`]);
  });
});
