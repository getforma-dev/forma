// BB-063, from the review of PR #268: the walk that finds the inputs follows
// folder links, and it left out the build's output and target/ by the path as
// spelled. A link inside the npm folder that leads back to an ancestor
// (admin/up -> the app root, admin/src/loop -> admin) spelled the same
// folders another way, so verify stamped its own output and target/ as
// inputs, turn after turn of the loop up to the file cap, and every run whose
// build changed the output was `stale: true`. main skipped dist and target by
// name at any depth, so this was a regression.
//
// What is left out is now decided by the real path, and a folder is walked
// once: a loop ends at its first turn. A file is stamped once, under its own
// name before a link's. A link that leads out of the npm folder is still
// followed: what the build can read through it is an input.

import { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotInputs } from '../../src/commands/verify.js';
import { write } from '../fixtures.js';
import { MANIFEST, stackApp, stubCargo, verify, verifyEnv, WRITES_MANIFEST } from './r3-verify-app.js';

const POSIX = process.platform !== 'win32';

/** A cargo that does `sh` in the app root and then fails as rustc does, so the run ends at the cargo step. */
const failingCargo = (sh: string) => stubCargo(`${sh}\necho 'error: could not compile \`app\`' >&2\nexit 101`);

/** The snapshot's files, from the app root, with forward slashes. */
function keys(root: string, rust: boolean): string[] {
  const admin = path.join(root, 'admin');
  const snap = snapshotInputs(root, [path.join(admin, 'dist')], { npmDir: admin, rust, env: verifyEnv() });
  return [...snap.keys()].map((k) => path.relative(root, k).split(path.sep).join('/')).sort();
}

/** A built app: the output and cargo's target hold what a run wrote. */
function builtApp(): string {
  const root = stackApp(WRITES_MANIFEST());
  write(path.join(root, 'admin', 'dist', 'manifest.json'), MANIFEST);
  write(path.join(root, 'target', 'debug', 'app.o'), 'object');
  write(path.join(root, 'target', 'debug', 'build', 'out', 'generated.rs'), '// generated');
  return root;
}

describe.skipIf(!POSIX)('BB-063: the snapshot, with a folder link in the npm folder', () => {
  it('a link to the app root holds no file of the output or of target/, and no second turn', () => {
    const root = builtApp();
    symlinkSync(root, path.join(root, 'admin', 'up'));
    for (const rust of [false, true]) {
      const all = keys(root, rust);
      expect(all.filter((k) => /(^|\/)(dist|target)\//.test(k)), `rust ${rust}`).toEqual([]);
      expect(all.filter((k) => k.includes('up/admin/')), `rust ${rust}`).toEqual([]);
      expect(all, `rust ${rust}`).toContain('admin/src/home/app.tsx');
    }
  });

  it('a link to the npm folder itself, or to a folder or a file inside it, adds no file', () => {
    const plain = keys(builtApp(), true);
    const root = builtApp();
    symlinkSync(path.join(root, 'admin'), path.join(root, 'admin', 'src', 'loop'));
    symlinkSync(path.join(root, 'admin', 'src'), path.join(root, 'admin', 'a-first'));
    symlinkSync(path.join(root, 'admin', 'src', 'home', 'app.tsx'), path.join(root, 'admin', 'a-file.tsx'));
    expect(keys(root, true)).toEqual(plain);
  });

  it('a file is stamped once, under its own name before a link to it', () => {
    const root = builtApp();
    symlinkSync(root, path.join(root, 'admin', 'up'));
    const all = keys(root, true);
    expect(all).toContain('src/main.rs');
    expect(all).toContain('Cargo.toml');
    expect(all.filter((k) => k.endsWith('main.rs') || k.endsWith('Cargo.toml'))).toHaveLength(2);
  });

  it('links to the output, to a file in it and to target/ add no file', () => {
    const root = builtApp();
    const admin = path.join(root, 'admin');
    symlinkSync(path.join(admin, 'dist'), path.join(admin, 'public-build'));
    symlinkSync(path.join(admin, 'dist', 'manifest.json'), path.join(admin, 'last-manifest.json'));
    symlinkSync(path.join(root, 'target'), path.join(admin, 'cargo-out'));
    const all = keys(root, true);
    expect(all.filter((k) => /public-build|last-manifest|cargo-out/.test(k))).toEqual([]);
  });

  it('a root spelled through a link leaves out the same folders', () => {
    const root = builtApp();
    symlinkSync(root, path.join(root, 'admin', 'up'));
    const spelled = path.join(stackApp(WRITES_MANIFEST()), 'the-app');
    symlinkSync(root, spelled);
    expect(realpathSync(spelled)).toBe(realpathSync(root));
    const all = keys(spelled, true);
    expect(all.filter((k) => /(^|\/)(dist|target)\//.test(k))).toEqual([]);
    expect(all).toContain('admin/src/home/app.tsx');
    expect(all).toContain('src/main.rs');
  });

  it('a folder outside the npm folder, reached through a link, is an input under the link', () => {
    const root = builtApp();
    write(path.join(root, 'shared', 'copy.ts'), 'export const copy = 1;\n');
    mkdirSync(path.join(root, 'shared', 'deep'), { recursive: true });
    symlinkSync(path.join(root, 'shared'), path.join(root, 'shared', 'deep', 'again'));
    symlinkSync(path.join(root, 'shared'), path.join(root, 'admin', 'src', 'shared'));
    const all = keys(root, true);
    expect(all.filter((k) => k.endsWith('copy.ts'))).toEqual(['admin/src/shared/copy.ts']);
  });
});

describe.skipIf(!POSIX)('BB-063: verify, with a folder link in the npm folder', () => {
  it('verify build on a first build is not stale with a link to the app root', async () => {
    const root = stackApp(WRITES_MANIFEST());
    symlinkSync(root, path.join(root, 'admin', 'up'));
    const r = await verify(root, 'build');
    expect(r.data.info.filter((l) => l.startsWith('inputs changed'))).toEqual([]);
    expect(r.data.stale).toBe(false);
    expect(r.exit).toBe(0);
  }, 60_000);

  it('nor with a link to the npm folder, to the output or to a file in the output', async () => {
    const root = stackApp(WRITES_MANIFEST());
    const admin = path.join(root, 'admin');
    symlinkSync(admin, path.join(admin, 'src', 'loop'));
    symlinkSync(path.join(admin, 'dist'), path.join(admin, 'public-build'));
    symlinkSync(path.join(admin, 'dist', 'manifest.json'), path.join(admin, 'last-manifest.json'));
    const r = await verify(root, 'build');
    expect(r.data.info.filter((l) => l.startsWith('inputs changed'))).toEqual([]);
    expect(r.data.stale).toBe(false);
    expect(r.exit).toBe(0);
  }, 60_000);

  it('verify full is not stale when cargo writes into target/, and names an edited source once', async () => {
    const root = stackApp(WRITES_MANIFEST());
    symlinkSync(root, path.join(root, 'admin', 'up'));
    const quiet = await verify(root, 'full', failingCargo('mkdir -p target/debug; date > target/debug/app.o'));
    expect(quiet.data.steps.cargo).toBe('failed');
    expect(quiet.data.info.filter((l) => l.startsWith('inputs changed'))).toEqual([]);
    expect(quiet.data.stale).toBe(false);
    const r = await verify(root, 'full', failingCargo("echo '// edited' >> src/main.rs"));
    expect(r.data.stale).toBe(true);
    expect(r.data.info.filter((l) => l.startsWith('inputs changed'))).toEqual(['inputs changed while verify ran: src/main.rs']);
  }, 60_000);

  it('a file the build reads through a link out of the npm folder is still an input, by name', async () => {
    const root = stackApp(`${WRITES_MANIFEST()}fs.appendFileSync('src/shared/copy.ts', '// edited\\n');\n`);
    write(path.join(root, 'shared', 'copy.ts'), 'export const copy = 1;\n');
    symlinkSync(path.join(root, 'shared'), path.join(root, 'admin', 'src', 'shared'));
    const r = await verify(root, 'build');
    expect(r.data.stale).toBe(true);
    expect(r.data.next[0]).toContain('admin/src/shared/copy.ts');
  }, 60_000);
});
