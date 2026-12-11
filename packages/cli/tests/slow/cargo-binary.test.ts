// BB-060 (bug bash stage 1 round 3, T1.1, T1.2, T1.3), slow suite: BB-034
// still reproduced three ways. The built-elsewhere check read cargo's dep-info
// file, which is not what the binary embeds: a plain `cargo build` in a copy
// rewrites it and leaves the binary alone; `build.dep-info-basedir` makes it
// relative; a CARGO_TARGET_DIR shared by two same-named apps holds one
// dep-info for both. In each case `forma verify full` said done: yes while the
// binary it started read ANOTHER folder's admin/dist.
//
// The binary is the evidence (D68a): a debug build of rust-embed holds the
// absolute path of each #[folder], so the tests read the binary's bytes.
// A build with rust-embed's debug-embed feature holds no such path, and must
// stay done: yes with no clean on its second run (its crate is compiled again
// on every run: the files it compiles in are the build's output).
//
// One scaffold and one cold build. The cases run in order and share it. Needs
// the npm registry and cargo. POSIX only: the copy is `cp -Rp`.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';

const POSIX = process.platform !== 'win32';
const keep = process.env.FORMA_CLI_SLOW_WORK;
const work = keep ? path.join(path.resolve(keep), 'cargo-binary') : mkdtempSync(path.join(tmpdir(), 'forma-cli-cargo-binary-'));
let app = '';

function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4' };
  // The app's own target/ unless a case names another, and the real commands.
  delete env.CARGO_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET_DIR;
  delete env.FORMA_CLI_NO_EXEC;
  return env;
}

function npm(args: string[], cwd: string): void {
  const e = {
    ...process.env,
    GIT_AUTHOR_NAME: 'forma-cli-test',
    GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
    GIT_COMMITTER_NAME: 'forma-cli-test',
    GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
  };
  const cli = process.env.npm_execpath;
  const r =
    cli && /\.[cm]?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, ...args], { cwd, env: e, encoding: 'utf8', timeout: 300_000 })
      : spawnSync('npm', args, { cwd, env: e, encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
}

async function verifyFull(root: string, more: NodeJS.ProcessEnv = {}): Promise<{ exit: number; data: VerifyData }> {
  return verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env: { ...baseEnv(), ...more } });
}

/** `cp -Rp`: the copy keeps its file times, as cp -a, rsync -a and Finder Duplicate do. */
function copyOf(from: string, name: string): string {
  const to = path.join(work, name);
  mkdirSync(path.dirname(to), { recursive: true });
  const cp = spawnSync('cp', ['-Rp', from, to], { encoding: 'utf8' });
  if (cp.status !== 0) throw new Error(`cp -Rp failed: ${cp.stderr}`);
  return realpathSync.native(to);
}

/** A plain `cargo build` in `root`, as the README of an app says to run it. */
function cargoBuild(root: string): string {
  const r = spawnSync('cargo', ['build', '--locked'], { cwd: root, env: baseEnv(), encoding: 'utf8', timeout: 900_000 });
  if (r.status !== 0) throw new Error(`cargo build failed in ${root}: ${r.stderr}`);
  return r.stderr;
}

/**
 * Writes the crates a Cargo.toml newly names into Cargo.lock, so that --locked
 * builds. `cargo update --workspace --offline` adds them and changes nothing
 * else, from the registry index the first build left. (`cargo metadata` with
 * dependencies would do it too, and downloads every package of the lock for
 * every platform: a clean machine holds only what the host's build needed,
 * and --offline then fails on the first Windows-only crate.)
 */
function lockNewCrates(root: string): void {
  const r = spawnSync('cargo', ['update', '--workspace', '--offline'], { cwd: root, env: baseEnv(), encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) throw new Error(`cargo update --workspace --offline failed in ${root}: ${r.error ?? ''}\n${r.stderr}`);
}

/** Whether the binary's bytes hold the admin/dist of the app in `root`: the folder a debug build of rust-embed reads. */
function reads(binary: string, root: string): boolean {
  return readFileSync(binary).includes(Buffer.from(path.join(realpathSync.native(root), 'admin', 'dist')));
}

const binaryOf = (root: string) => path.join(root, 'target', 'debug', 'app');
const codes = (data: VerifyData) => data.diagnostics.map((d) => d.code);
const elsewhere = (data: VerifyData) => data.info.filter((l) => l.includes('built in another folder'));

beforeAll(async () => {
  if (!POSIX) return;
  mkdirSync(work, { recursive: true });
  for (const name of ['app', 'copy', 'copy3', 'embed', 'b', 'bins', 'ws', 'shared']) rmSync(path.join(work, name), { recursive: true, force: true });
  npm(['exec', '--yes', '--', '@getforma/create-app@3.2.0', 'app', '--template', 'minimal'], work);
  npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], path.join(work, 'app', 'admin'));
  app = realpathSync.native(path.join(work, 'app'));
  // The one cold build.
  const first = await verifyFull(app);
  if (!first.data.done) throw new Error(`the scaffolded app did not verify: ${JSON.stringify(first.data.diagnostics)}`);
}, 1_800_000);

afterAll(() => {
  if (!keep) rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!POSIX)('verify full reads the binary it is about to run for the folder it embeds (BB-060)', () => {
  it('T1.2: a copy with target/, then a plain cargo build in the copy: rebuilt here, one line', async () => {
    const copy = copyOf(app, 'copy');
    // cargo rewrites the copy's dep-info and leaves the binary alone.
    cargoBuild(copy);
    expect(reads(binaryOf(copy), app)).toBe(true);
    expect(reads(binaryOf(copy), copy)).toBe(false);

    const r = await verifyFull(copy);
    expect(elsewhere(r.data)).toHaveLength(1);
    expect(reads(binaryOf(copy), copy)).toBe(true);
    expect(codes(r.data)).toEqual([]);
    expect(r.data.done).toBe(true);

    // Rebuilt here: the next run finds this folder's path and does not clean again.
    const again = await verifyFull(copy);
    expect(elsewhere(again.data)).toEqual([]);
    expect(again.data.done).toBe(true);
  }, 1_800_000);

  it('guard: rust-embed with debug-embed holds no folder path: done, no VERIFY-002, no clean on the second run', async () => {
    const embed = copyOf(app, 'embed');
    const toml = path.join(embed, 'Cargo.toml');
    const edited = readFileSync(toml, 'utf8').replace(/^rust-embed = "8"$/m, 'rust-embed = { version = "8", features = ["debug-embed"] }');
    expect(edited).toContain('debug-embed');
    writeFileSync(toml, edited);

    const first = await verifyFull(embed);
    expect(codes(first.data)).toEqual([]);
    expect(first.data.done).toBe(true);
    // The files are compiled in: the binary names neither folder.
    expect(reads(binaryOf(embed), embed)).toBe(false);
    expect(reads(binaryOf(embed), app)).toBe(false);

    const second = await verifyFull(embed);
    expect(codes(second.data)).toEqual([]);
    expect(second.data.done).toBe(true);
    expect(elsewhere(second.data)).toEqual([]);
  }, 1_800_000);

  it('T1.3: build.dep-info-basedir, then a copy with target/: rebuilt here, one line', async () => {
    mkdirSync(path.join(app, '.cargo'), { recursive: true });
    writeFileSync(path.join(app, '.cargo', 'config.toml'), '[build]\ndep-info-basedir = "."\n');
    cargoBuild(app);
    // cargo wrote the dep-info with paths relative to the app.
    expect(path.isAbsolute(readFileSync(`${binaryOf(app)}.d`, 'utf8').split(':')[0])).toBe(false);
    expect(reads(binaryOf(app), app)).toBe(true);

    const copy3 = copyOf(app, 'copy3');
    const r = await verifyFull(copy3);
    expect(elsewhere(r.data)).toHaveLength(1);
    expect(reads(binaryOf(copy3), copy3)).toBe(true);
    expect(codes(r.data)).toEqual([]);
    expect(r.data.done).toBe(true);
  }, 1_800_000);

  it('T1.1: two same-named apps under one CARGO_TARGET_DIR: the second is rebuilt, and reads its own dist', async () => {
    const shared = { CARGO_TARGET_DIR: path.join(app, 'target') };
    const a = await verifyFull(app, shared);
    expect(a.data.done).toBe(true);
    expect(reads(binaryOf(app), app)).toBe(true);

    // The same app in another folder, with no target/ of its own.
    const b = copyOf(app, path.join('b', 'app'));
    rmSync(path.join(b, 'target'), { recursive: true, force: true });
    const r = await verifyFull(b, shared);
    expect(elsewhere(r.data)).toHaveLength(1);
    // The shared binary is b's now.
    expect(reads(binaryOf(app), b)).toBe(true);
    expect(codes(r.data)).toEqual([]);
    expect(r.data.done).toBe(true);
  }, 1_800_000);
});

// The review of PR 270: the app as the root package and one member from the
// same template, so two crates of one build hold #[folder = "admin/dist/"].
// The binary holds the app's own path and does not link the member; the
// member's folder was looked for, the app's path was read as another
// checkout's, and verify cleaned, rebuilt and gave VERIFY-002 on every run.
describe.skipIf(!POSIX)('a crate of this build is never another checkout (BB-060)', () => {
  it('two crates of one workspace with the same #[folder] text: done on every run, and nothing is cleaned once built here', async () => {
    const ws = copyOf(app, 'ws');
    const toml = path.join(ws, 'Cargo.toml');
    const own = readFileSync(toml, 'utf8');
    mkdirSync(path.join(ws, 'demo'));
    const cp = spawnSync('cp', ['-Rp', path.join(ws, 'src'), path.join(ws, 'demo', 'src')], { encoding: 'utf8' });
    expect(cp.status).toBe(0);
    expect(readFileSync(path.join(ws, 'demo', 'src', 'main.rs'), 'utf8')).toContain('#[folder = "admin/dist/"]');
    writeFileSync(path.join(ws, 'demo', 'Cargo.toml'), own.replace(/^name = "app"$/m, 'name = "demo"').replace(/^\[workspace\]$/m, ''));
    writeFileSync(toml, /^\[workspace\]$/m.test(own) ? own.replace(/^\[workspace\]$/m, '[workspace]\nmembers = ["demo"]') : `${own}\n[workspace]\nmembers = ["demo"]\n`);
    // Cargo.lock names the new member.
    lockNewCrates(ws);
    expect(readFileSync(path.join(ws, 'Cargo.lock'), 'utf8')).toContain('name = "demo"');

    // The copy's binary was built in the app's folder: the first run rebuilds it here, once.
    const first = await verifyFull(ws);
    expect(codes(first.data)).toEqual([]);
    expect(first.data.done).toBe(true);
    expect(reads(binaryOf(ws), ws)).toBe(true);

    for (let n = 0; n < 2; n++) {
      const r = await verifyFull(ws);
      expect(elsewhere(r.data), `run ${n}`).toEqual([]);
      expect(codes(r.data), `run ${n}`).toEqual([]);
      expect(r.data.done, `run ${n}`).toBe(true);
      expect(r.exit, `run ${n}`).toBe(0);
    }
  }, 1_800_000);

  // The second review of PR 270: the same workspace, and the app links a crate OUTSIDE its root
  // that holds the same #[folder] text. cargo metadata --no-deps does not name that crate; the
  // binary holds its path beside the app's, the unlinked member's folder was looked for, and the
  // linked crate's path was read as another checkout's: a clean, a rebuild and VERIFY-002 on every
  // run that reused the binary.
  it('a linked crate outside the app root with the same #[folder] text: done on every run, and nothing is cleaned', async () => {
    const ws = realpathSync.native(path.join(work, 'ws'));
    const shared = path.join(work, 'shared');
    mkdirSync(path.join(shared, 'src'), { recursive: true });
    mkdirSync(path.join(shared, 'admin', 'dist'), { recursive: true });
    writeFileSync(path.join(shared, 'admin', 'dist', 'hello.txt'), 'hello\n');
    writeFileSync(path.join(shared, 'Cargo.toml'), '[package]\nname = "shared"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nrust-embed = "8"\n');
    writeFileSync(path.join(shared, 'src', 'lib.rs'), 'use rust_embed::Embed;\n\n#[derive(Embed)]\n#[folder = "admin/dist/"]\nstruct Shared;\n\npub fn files() -> usize {\n    Shared::iter().count()\n}\n');
    const toml = path.join(ws, 'Cargo.toml');
    const linked = readFileSync(toml, 'utf8').replace(/^\[dependencies\]$/m, '[dependencies]\nshared = { path = "../shared" }');
    expect(linked).toContain('shared = { path = "../shared" }');
    writeFileSync(toml, linked);
    const main = path.join(ws, 'src', 'main.rs');
    const called = readFileSync(main, 'utf8').replace(/^(async fn main\(\) \{)$/m, '$1\n    std::hint::black_box(shared::files());');
    expect(called).toContain('shared::files()');
    writeFileSync(main, called);
    lockNewCrates(ws);

    // Run 0 compiles the app again (it was edited); the later runs reuse the binary, and read it.
    for (let n = 0; n < 3; n++) {
      const r = await verifyFull(ws);
      expect(elsewhere(r.data), `run ${n}`).toEqual([]);
      expect(codes(r.data), `run ${n}`).toEqual([]);
      expect(r.data.done, `run ${n}`).toBe(true);
      expect(r.exit, `run ${n}`).toBe(0);
      // The binary holds both folders: the app's and the linked crate's.
      expect(reads(binaryOf(ws), ws), `run ${n}`).toBe(true);
      expect(reads(binaryOf(ws), shared), `run ${n}`).toBe(true);
    }
  }, 1_800_000);
});

// BB-061 (T1.4): with default-run = "server", a [[bin]] named "server" and a
// second bin src/bin/aaa_tool.rs, verify executed the tool, which cargo prints
// first, and reported VERIFY-003. cargo run starts the server.
describe.skipIf(!POSIX)('verify full runs the bin cargo run would run (BB-061)', () => {
  it('default-run names the server beside a tool in src/bin: the server runs, the tool does not', async () => {
    const bins = copyOf(app, 'bins');
    const toml = path.join(bins, 'Cargo.toml');
    const edited = `${readFileSync(toml, 'utf8').replace(/^name = "app"$/m, 'name = "app"\ndefault-run = "server"')}\n[[bin]]\nname = "server"\npath = "src/main.rs"\n`;
    expect(edited).toContain('default-run = "server"');
    writeFileSync(toml, edited);
    mkdirSync(path.join(bins, 'src', 'bin'), { recursive: true });
    writeFileSync(path.join(bins, 'src', 'bin', 'aaa_tool.rs'), 'fn main() {\n    std::fs::write("target/tool-ran.txt", "the tool ran\\n").ok();\n    println!("aaa_tool: seeding");\n}\n');

    const r = await verifyFull(bins);
    expect(existsSync(path.join(bins, 'target', 'tool-ran.txt'))).toBe(false);
    expect(codes(r.data)).toEqual([]);
    expect(r.data.done).toBe(true);
    expect(r.exit).toBe(0);
  }, 1_800_000);
});
