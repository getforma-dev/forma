// BB-278 with the real cargo: a checkout whose crates do not compile, its
// target/ copied from another checkout with new times, in the states that a
// build by hand leaves it in. cargo takes each stale unit for fresh; verify
// full must not. No crate has a dependency, so no network is needed.

import { spawnSync } from 'node:child_process';
import { cpSync, realpathSync, utimesSync } from 'node:fs';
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
function built(): string {
  const at = path.join(realpathSync.native(tempDir()), 'main');
  const root = makeStack(path.join(at, 'apps', 'bakery'), undefined, null);
  const crate = (dir: string, name: string, more = '') => {
    write(path.join(dir, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n${more}`);
    write(path.join(dir, 'src', 'lib.rs'), 'pub fn n() -> u32 { 1 }\n');
  };
  write(path.join(at, 'Cargo.toml'), '[workspace]\nmembers = ["apps/*", "crates/*"]\nexclude = ["apart"]\nresolver = "2"\n\n[workspace.dependencies]\nshop = { path = "crates/shop" }\n');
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
  cargo(at, ['build']);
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
});
