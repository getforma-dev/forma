// BB-034, review of the round 2 fix (PR #262, should-fix 1 and 2; D65a):
//
// 1. One dep-info file in target/debug that cargo no longer rewrites (the
//    `oldbin.d` of a bin that was removed or renamed before the app was
//    copied) made EVERY later `forma verify full` run `cargo clean -p <crate>`
//    and compile the crate again, with an info line that was untrue from the
//    second run on. Only the dep-info of what the cargo step builds and the
//    clean removes may be read.
// 2. An embed struct (`#[folder = "..."]`) in a workspace member, or in a
//    path dependency, kept the other folder's absolute path: the clean named
//    the root crate only.
//
// The build is a stub script, as in bb-033.test.ts. cargo is a stub on PATH
// that writes its arguments to a log: `clean` succeeds, `build` fails, so the
// run ends at the cargo step and the log says what verify asked cargo to do.

import { chmodSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });
const BUILD = 'build --locked --message-format=json';

const BUILD_TS = `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: [] } },
  outputDir: 'dist',
});
`;

const EMBED = `use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "admin/dist/"]
struct Assets;
`;

/** An app that builds (a stub writes admin/dist/manifest.json) and whose src/main.rs embeds admin/dist. */
function app(): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
  return root;
}

/** target/debug/<name>.d as cargo writes it for an artifact built in `builtIn`. */
function depInfo(root: string, builtIn: string, name: string): void {
  write(path.join(root, 'target', 'debug', `${name}.d`), `${path.join(builtIn, 'target', 'debug', name)}: ${path.join(builtIn, 'src', 'main.rs')}\n`);
}

/** A crate folder inside the app: Cargo.toml and src/lib.rs. */
function crate(root: string, rel: string, name: string, lib: string): void {
  write(path.join(root, rel, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\n`);
  write(path.join(root, rel, 'src', 'lib.rs'), lib);
}

/** verify full with a stub cargo on PATH; `refuse` is a word in a clean's arguments the stub fails on. What cargo was asked, line by line. */
async function cargoCalls(root: string, refuse = 'no-such-argument'): Promise<{ calls: string[]; data: VerifyData }> {
  const bin = tempDir();
  const log = path.join(bin, 'cargo.log');
  write(
    path.join(bin, 'cargo'),
    `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1" = clean ]; then\n  case " $* " in *" ${refuse} "*) echo "error: package ID specification did not match any packages" >&2; exit 101;; esac\n  exit 0\nfi\necho "error: the stub cargo builds nothing" >&2\nexit 101\n`,
  );
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
  delete env.FORMA_CLI_NO_EXEC;
  delete env.Path;
  delete env.CARGO_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET_DIR;
  const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
  const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { calls, data: r.data };
}

const elsewhere = (data: VerifyData) => data.info.filter((l) => l.includes('built in another folder'));

describe.skipIf(process.platform === 'win32')('verify full reads only the dep-info cargo rewrites (BB-034, D65a)', () => {
  it('a stale dep-info of a bin that is gone names another folder, the app binary was built here: no clean, no info line', async () => {
    const root = app();
    depInfo(root, root, 'app');
    depInfo(root, '/somewhere/else', 'oldbin');
    const r = await cargoCalls(root);
    expect(r.calls).toEqual([BUILD]);
    expect(elsewhere(r.data)).toEqual([]);
  }, 60_000);

  it('the same for the dep-info of a library that is not this app\'s', async () => {
    const root = app();
    depInfo(root, root, 'app');
    depInfo(root, '/somewhere/else', 'libhelper');
    expect((await cargoCalls(root)).calls).toEqual([BUILD]);
  }, 60_000);

  it('control: the app binary was built in another folder: one clean of the app crate, then the build', async () => {
    const root = app();
    depInfo(root, '/somewhere/else', 'app');
    const r = await cargoCalls(root);
    expect(r.calls).toEqual(['clean --locked -p app', BUILD]);
    expect(elsewhere(r.data)).toHaveLength(1);
    expect(elsewhere(r.data)[0]).toContain('cargo clean -p app');
  }, 60_000);

  it('a [[bin]] with its own name is read too', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[[bin]]\nname = "server"\npath = "src/main.rs"\n');
    depInfo(root, '/somewhere/else', 'server');
    expect((await cargoCalls(root)).calls).toEqual(['clean --locked -p app', BUILD]);
  }, 60_000);
});

describe.skipIf(process.platform === 'win32')('verify full cleans the crates that hold an embed struct (BB-034, D65a)', () => {
  it('an embed struct in a workspace member: the member is cleaned with the app crate', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[workspace]\nmembers = [\n  "crates/assets",\n  "crates/plain",\n]\n');
    write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
    crate(root, 'crates/assets', 'site-assets', EMBED.replace('admin/dist/', '../../admin/dist/'));
    crate(root, 'crates/plain', 'plain', 'pub fn nothing() {}\n');
    depInfo(root, '/somewhere/else', 'app');
    const r = await cargoCalls(root);
    expect(r.calls).toEqual(['clean --locked -p app -p site-assets', BUILD]);
    expect(elsewhere(r.data)[0]).toContain('cargo clean -p app -p site-assets');
  }, 60_000);

  it('members = ["crates/*"] and an embed struct in a module file of the member', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["crates/*"]\n');
    crate(root, 'crates/assets', 'assets', 'mod embed;\n');
    write(path.join(root, 'crates', 'assets', 'src', 'embed', 'mod.rs'), EMBED);
    depInfo(root, '/somewhere/else', 'app');
    expect((await cargoCalls(root)).calls).toEqual(['clean --locked -p app -p assets', BUILD]);
  }, 60_000);

  it('an embed struct in a path dependency, no [workspace] table', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nassets = { path = "assets" }\n');
    crate(root, 'assets', 'assets', EMBED);
    depInfo(root, '/somewhere/else', 'app');
    expect((await cargoCalls(root)).calls).toEqual(['clean --locked -p app -p assets', BUILD]);
  }, 60_000);

  it("the member's own dep-info names another folder, the app binary's does not: both are cleaned", async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["crates/assets"]\n');
    crate(root, 'crates/assets', 'site-assets', EMBED);
    depInfo(root, root, 'app');
    depInfo(root, '/somewhere/else', 'libsite_assets');
    expect((await cargoCalls(root)).calls).toEqual(['clean --locked -p app -p site-assets', BUILD]);
  }, 60_000);

  it('cargo refuses the member by name: the whole target is cleaned instead', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["crates/ghost"]\n');
    crate(root, 'crates/ghost', 'ghost', EMBED);
    depInfo(root, '/somewhere/else', 'app');
    const r = await cargoCalls(root, 'ghost');
    expect(r.calls).toEqual(['clean --locked -p app -p ghost', 'clean --locked', BUILD]);
    expect(elsewhere(r.data)[0]).toContain('ran cargo clean to rebuild');
  }, 60_000);
});
