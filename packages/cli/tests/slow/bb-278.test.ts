// BB-278 with the real cargo: a checkout whose crates do not compile, its
// target/ copied from another checkout with new times, in the states that a
// build by hand leaves it in. cargo takes each stale unit for fresh; verify
// full must not. No crate has a dependency, so no network is needed.

import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, realpathSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const BROKEN = 'pub fn n() -> u32 { "x" }\n';
const env: NodeJS.ProcessEnv = { ...process.env, CARGO_NET_OFFLINE: 'true' };
for (const key of ['FORMA_CLI_NO_EXEC', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];

function cargo(cwd: string, args: string[], runEnv = env): string {
  const r = spawnSync('cargo', args, { cwd, env: runEnv, encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  return r.stderr;
}

/** A workspace that is built: the app (a library, a build script and a bin), a member, and a path crate that it excludes. */
function built(profile = '', runEnv = env): string {
  const at = path.join(realpathSync.native(tempDir()), 'main');
  const root = makeStack(path.join(at, 'apps', 'bakery'), undefined, null);
  const crate = (dir: string, name: string, more = '') => {
    write(path.join(dir, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n${more}`);
    write(path.join(dir, 'src', 'lib.rs'), 'pub fn n() -> u32 { 1 }\n');
  };
  write(path.join(at, 'Cargo.toml'), '[workspace]\nmembers = ["apps/*", "crates/*"]\nexclude = ["apart"]\nresolver = "2"\n\n[workspace.dependencies]\nshop = { path = "crates/shop" }\n' + profile);
  crate(root, 'bakery', '\n[dependencies]\nshop = { workspace = true }\napart = { path = "../../apart" }\n');
  crate(path.join(at, 'crates', 'shop'), 'shop');
  crate(path.join(at, 'apart'), 'apart');
  write(path.join(root, 'src', 'main.rs'), 'fn main() { println!("{}", bakery::n() + shop::n() + apart::n()); }\n');
  write(path.join(root, 'build.rs'), 'fn main() {}\n');
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build.cjs'), `const fs = require('fs'); fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/manifest.json', ${JSON.stringify(JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} }))});`);
  write(path.join(admin, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 'app', ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } } });\n");
  write(path.join(admin, 'src/home/app.tsx'), "import { mount } from '@getforma/core';\n");
  cargo(at, ['build'], runEnv);
  return at;
}

/** A copy of `main` in which `rel` does not compile, older than the target/ that is then copied to it. */
function feature(main: string, rel: string | null): string {
  const at = path.join(realpathSync.native(tempDir()), 'feature');
  cpSync(main, at, { recursive: true, filter: (file) => path.relative(main, file) !== 'target' });
  const old = new Date(Date.now() - 60_000);
  if (rel !== null) {
    write(path.join(at, rel), rel.endsWith('build.rs') ? 'fn main() { let _: u32 = "x"; }\n' : BROKEN);
  }
  for (const file of ['apps/bakery/build.rs', 'apps/bakery/src/lib.rs', 'apps/bakery/src/main.rs', 'crates/shop/src/lib.rs', 'apart/src/lib.rs']) utimesSync(path.join(at, file), old, old);
  const r = spawnSync('cp', ['-R', path.join(main, 'target'), path.join(at, 'target')]);
  expect(r.status).toBe(0);
  return at;
}

async function verify(at: string, runEnv = env) {
  const { data } = await verifyCommand.run({ level: 'full' }, { cwd: path.join(at, 'apps', 'bakery'), cliVersion: ownVersion(), env: runEnv });
  const { info, diagnostics } = data as { info: string[]; diagnostics: Array<{ code: string; message: string }> };
  return { clean: info.filter((l) => l.includes('cargo clean')), rust: diagnostics.filter((d) => d.code === 'VERIFY-002').map((d) => d.message) };
}

describe.skipIf(process.platform === 'win32')('BB-278: no stale crate of another checkout passes, with the real cargo', () => {
  // With a build script, cargo builds the app's library again whenever a file of the app changes.
  it.each<[string, string, boolean?]>([
    ['crates/shop/src/lib.rs', 'shop'],
    ['apart/src/lib.rs', 'apart'],
    ['apps/bakery/src/lib.rs', 'bakery', false],
    ['apps/bakery/build.rs', 'bakery'],
  ])('%s does not compile: right after the copy, and after main.rs was built here', async (rel, name, after = true) => {
    const main = built();
    for (const byHand of after ? [false, true] : [false]) {
      const at = feature(main, rel);
      if (byHand) {
        const now = new Date();
        utimesSync(path.join(at, 'apps/bakery/src/main.rs'), now, now);
        // cargo is content: the state is one that it does not see.
        cargo(at, ['build', '--locked']);
      }
      const r = await verify(at);
      expect(r.clean).toEqual([expect.stringContaining(`-p ${name}`)]);
      expect(r.rust.join('\n')).toContain('E0308');
    }
  }, 240_000);

  it('built where it stands: no clean; a good copy: one clean, and none in the next run', async () => {
    const main = built();
    expect(await verify(main)).toEqual({ clean: [], rust: [] });
    const at = feature(main, null);
    expect(await verify(at)).toEqual({ clean: [expect.stringContaining('-p shop')], rust: [] });
    expect(await verify(at)).toEqual({ clean: [], rust: [] });
  }, 240_000);

  // BB-293: cargo clean -p leaves target/debug/build/<crate>-* of a crate that has no build script now, so each run found main's again.
  it('crates that main compiled with a build.rs, which is deleted: one clean, and none in the next run', async () => {
    const main = built();
    const gone = ['crates/shop/build.rs', 'apart/build.rs'];
    for (const file of gone) write(path.join(main, file), 'fn main() {}\n');
    cargo(main, ['build']);
    const shared = { ...env, CARGO_TARGET_DIR: path.join(realpathSync.native(tempDir()), 'shared') };
    cargo(main, ['build'], shared);
    for (const file of gone) rmSync(path.join(main, file));
    expect(await verify(main)).toEqual({ clean: [], rust: [] });
    for (const runEnv of [env, shared]) {
      const at = feature(main, null);
      rmSync(path.join(at, 'apps/bakery/build.rs'));
      expect(await verify(at, runEnv)).toEqual({ clean: [expect.stringContaining('-p shop')], rust: [] });
      const next = await verify(at, runEnv);
      expect(next.rust).toEqual([]);
      if (runEnv === env) expect(next.clean).toEqual([]);
      // In a folder that checkouts share, a program that does not say where it was built is built again each time: this app's, on Linux.
      else expect(next.clean.join('\n')).not.toMatch(/-p (?:shop|apart)\b/);
    }
    // Beside what main's build script left, main's library is found as before.
    for (const [rel, name] of [['crates/shop/src/lib.rs', 'shop'], ['apart/src/lib.rs', 'apart']]) {
      const at = feature(main, rel);
      const now = new Date();
      utimesSync(path.join(at, 'apps/bakery/src/main.rs'), now, now);
      cargo(at, ['build', '--locked']);
      const r = await verify(at);
      expect(r.clean).toEqual([expect.stringContaining(`-p ${name}`)]);
      expect(r.rust.join('\n')).toContain('E0308');
    }
  }, 300_000);

  it('two worktrees that build in turns into one CARGO_TARGET_DIR', async () => {
    const main = built();
    const at = feature(main, 'crates/shop/src/lib.rs');
    const shared = { ...env, CARGO_TARGET_DIR: path.join(realpathSync.native(tempDir()), 'shared') };
    cargo(main, ['build'], shared);
    // Here cargo builds the app and takes main's shop, which this worktree's does not compile to.
    const now = new Date();
    utimesSync(path.join(at, 'apps/bakery/src/main.rs'), now, now);
    cargo(at, ['build', '--locked'], shared);
    const broken = await verify(at, shared);
    expect(broken.clean).toEqual([expect.stringContaining('-p shop')]);
    expect(broken.rust.join('\n')).toContain('E0308');
    // Mended: done here, then in main, each with its own crates; a second run in turn does not clean shop again.
    write(path.join(at, 'crates/shop/src/lib.rs'), 'pub fn n() -> u32 { 2 }\n');
    for (const checkout of [at, main, at]) {
      expect((await verify(checkout, shared)).rust).toEqual([]);
      const run = spawnSync(path.join(shared.CARGO_TARGET_DIR, 'debug', 'bakery'), { encoding: 'utf8' });
      expect(run.stdout).toBe(checkout === at ? '4\n' : '3\n');
      const again = await verify(checkout, shared);
      expect(again.clean.join('\n')).not.toContain('shop');
    }
  }, 300_000);

  // Each of these can take the path of the sources out of what cargo writes. RUSTUP_TOOLCHAIN runs all of this file with
  // another cargo: since 1.98 or later it keeps its units in build/<package>/<hash>/out, not in deps/.
  it.each<[string, string, NodeJS.ProcessEnv]>([
    ['CARGO_INCREMENTAL=0', '', { CARGO_INCREMENTAL: '0', CARGO_TERM_COLOR: 'always' }],
    ['incremental = false', '\n[profile.dev]\nincremental = false\n', {}],
    ['debug = false', '\n[profile.dev]\ndebug = false\n', {}],
    ['strip = true', '\n[profile.dev]\nstrip = true\n', {}],
    ['debug = false, strip = true, no incremental', '\n[profile.dev]\ndebug = false\nstrip = true\nincremental = false\n', {}],
    ['remapped paths', '', { RUSTFLAGS: '' }],
  ])('%s: a stale member is found after a copy and in a shared target folder', async (what, profile, more) => {
    if (what === 'remapped paths') more = { RUSTFLAGS: `--remap-path-prefix=${realpathSync.native(tmpdir())}=/x` };
    const own = { ...env, ...more };
    const main = built(profile, own);
    const now = new Date();
    const copy = feature(main, 'crates/shop/src/lib.rs');
    utimesSync(path.join(copy, 'apps/bakery/src/main.rs'), now, now);
    cargo(copy, ['build', '--locked'], own);
    expect((await verify(copy, own)).rust.join('\n')).toContain('E0308');
    // Built where it stands: nothing to clean.
    expect(await verify(main, own)).toEqual({ clean: [], rust: [] });

    const shared = { ...own, CARGO_TARGET_DIR: path.join(realpathSync.native(tempDir()), 'shared') };
    cargo(main, ['build'], shared);
    const at = feature(main, 'crates/shop/src/lib.rs');
    utimesSync(path.join(at, 'apps/bakery/src/main.rs'), now, now);
    cargo(at, ['build', '--locked'], shared);
    expect((await verify(at, shared)).rust.join('\n')).toContain('E0308');
  }, 300_000);

  it('a build for a named target: its build script and its crates', async () => {
    const triple = /host: (\S+)/.exec(spawnSync('rustc', ['-vV'], { env, encoding: 'utf8' }).stdout)![1];
    const own = { ...env, CARGO_BUILD_TARGET: triple };
    const main = built('', own);
    for (const rel of ['crates/shop/src/lib.rs', 'apps/bakery/build.rs']) {
      const at = feature(main, rel);
      const now = new Date();
      utimesSync(path.join(at, 'apps/bakery/src/main.rs'), now, now);
      cargo(at, ['build', '--locked'], own);
      expect((await verify(at, own)).rust.join('\n')).toContain('E0308');
    }
  }, 300_000);

  it('a build folder of its own (build.build-dir), which verify does not look in: cargo names what it reuses', async () => {
    const main = built();
    const at = feature(main, 'crates/shop/src/lib.rs');
    // No copied unit in target/ gives it away before the build.
    rmSync(path.join(at, 'target'), { recursive: true });
    const own = { ...env, CARGO_BUILD_BUILD_DIR: path.join(realpathSync.native(tempDir()), 'units') };
    cargo(main, ['build'], own);
    const now = new Date();
    utimesSync(path.join(at, 'apps/bakery/src/main.rs'), now, now);
    cargo(at, ['build', '--locked'], own);
    expect((await verify(at, own)).rust.join('\n')).toContain('E0308');
  }, 300_000);

  it('code that is right, and a member of another checkout that lacks what it calls: done, not a build that failed', async () => {
    const main = built();
    const own = { ...env, CARGO_BUILD_BUILD_DIR: path.join(realpathSync.native(tempDir()), 'units') };
    const at = feature(main, null);
    rmSync(path.join(at, 'target'), { recursive: true });
    write(path.join(at, 'crates/shop/src/lib.rs'), 'pub fn n() -> u32 { extra() }\npub fn extra() -> u32 { 5 }\n');
    const old = new Date(Date.now() - 60_000);
    utimesSync(path.join(at, 'crates/shop/src/lib.rs'), old, old);
    cargo(main, ['build'], own);
    write(path.join(at, 'apps/bakery/src/main.rs'), 'fn main() { println!("{}", bakery::n() + shop::extra() + apart::n()); }\n');
    // cargo itself takes main's shop here, which has no extra().
    expect(spawnSync('cargo', ['build', '--locked'], { cwd: at, env: own, encoding: 'utf8' }).stderr).toContain('E0425');
    const r = await verify(at, own);
    expect(r.rust).toEqual([]);
    expect(r.clean).toEqual([expect.stringContaining('-p shop')]);
    // An error of its own is still reported.
    write(path.join(at, 'apps/bakery/src/main.rs'), 'fn main() { shop::nowhere(); }\n');
    expect((await verify(at, own)).rust.join('\n')).toContain('E0425');
  }, 300_000);

  it('another checkout that builds while cargo waits for the lock: its crate is not taken for the one looked at before', async () => {
    const main = built();
    const at = feature(main, null);
    const shared = { ...env, CARGO_TARGET_DIR: path.join(realpathSync.native(tempDir()), 'shared') };
    expect((await verify(at, shared)).rust).toEqual([]);
    write(path.join(at, 'crates/shop/src/lib.rs'), BROKEN);
    // The first cargo build of verify finds the lock held: main compiles its newer shop first.
    const bin = realpathSync.native(tempDir());
    const real = spawnSync('sh', ['-c', 'command -v cargo'], { env, encoding: 'utf8' }).stdout.trim();
    write(path.join(bin, 'cargo'), `#!/bin/sh\nif [ "$1" = build ] && [ ! -e '${bin}/once' ]; then\n  touch '${bin}/once'\n  sleep 1\n  touch '${main}/crates/shop/src/lib.rs'\n  (cd '${main}' && '${real}' build) >/dev/null 2>&1\nfi\nexec '${real}' "$@"\n`);
    chmodSync(path.join(bin, 'cargo'), 0o755);
    const r = await verify(at, { ...shared, PATH: `${bin}${path.delimiter}${process.env.PATH}` });
    expect(existsSync(path.join(bin, 'once'))).toBe(true);
    expect(r.rust.join('\n')).toContain('E0308');
  }, 300_000);
});
