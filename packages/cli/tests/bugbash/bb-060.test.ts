// BB-060 (bug bash stage 1 round 3, T1.1, T1.2, T1.3): the built-elsewhere
// check read cargo's dep-info file, not the folder the binary reads, so a
// binary cargo calls fresh could read ANOTHER folder's admin/dist under
// done: yes. D68(a): the binary is the evidence. After cargo build, verify
// reads the bytes of the binary it is about to run for the path of each
// #[folder] of its crates:
//   1. this folder's path: fine, nothing is said;
//   2. the same folder of another checkout of the crate: `cargo clean -p` on
//      the workspace's packages, one more build, one more read, and
//      VERIFY-002 naming both folders if it still holds the other one;
//   3. no such path (rust-embed's debug-embed, a release-style build):
//      nothing is said, and nothing is cleaned.
// Only a binary cargo calls fresh is read. A failed clean keeps the answers
// it had (D66g).
//
// The first part reads bytes made here. The second runs verify full with a
// stub cargo on PATH that logs its arguments; its "binary" is a shell script
// that holds the path as text, as a real debug binary holds it among its
// string constants. The slow suite (tests/slow/cargo-binary.test.ts) does the
// same with real cargo.

import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { CODES } from '../../src/core/codes.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

interface FolderAt {
  crateDir: string;
  folder: string;
  file: string;
  line: number;
}
type Evidence = { kind: 'here' } | { kind: 'none' } | { kind: 'elsewhere'; here: string; other: string; otherCrate: string; file: string; line: number };
interface Options {
  platform?: NodeJS.Platform;
  isCrate?: (dir: string) => boolean;
  realpath?: (dir: string) => string;
  /** The crate folders of this build that are not among the folders passed (a package with no #[folder] found). */
  own?: readonly string[];
}
interface CargoBinary {
  embedEvidence(bytes: Buffer, folders: readonly FolderAt[], options?: Options): Evidence;
  embedFoldersOf(crateDirs: readonly string[]): FolderAt[];
}
// The module the fix adds: loaded by name, so this file type-checks before it exists.
const MODULE = fileURLToPath(new URL('../../src/core/cargo-binary.ts', import.meta.url));
const load = async (): Promise<CargoBinary> => (await import(/* @vite-ignore */ MODULE)) as CargoBinary;

const EMBED = `use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "admin/dist/"]
struct Assets;
`;

/** Bytes as a debug binary holds its string constants: end to end, with no mark between them. */
const binary = (...strings: string[]) => Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 1, 0]), Buffer.from(`src/main.rs${strings.join('called `Option::unwrap()` on a `None` value')}`), Buffer.from([0, 0, 0])]);

describe('the bytes of the binary say where it was built (BB-060)', () => {
  // The paths here are literals of the platform each case names, so `file` is not joined with the host's separator.
  const at = (crateDir: string, folder = 'admin/dist/'): FolderAt => ({ crateDir, folder, file: `${crateDir}/src/main.rs`, line: 4 });
  const posix: Options = { platform: 'linux', realpath: (d) => d };

  it("holds this folder's path: here", async () => {
    const { embedEvidence } = await load();
    const none = () => false;
    expect(embedEvidence(binary('/work/copy/app/admin/dist/'), [at('/work/copy/app')], { ...posix, isCrate: none })).toEqual({ kind: 'here' });
    // An earlier rust-embed compiled in the real path of the folder.
    const real = (d: string) => (d === '/work/copy/app/admin/dist' ? '/mnt/disk/dist' : d);
    expect(embedEvidence(binary('/mnt/disk/dist'), [at('/work/copy/app')], { platform: 'linux', realpath: real, isCrate: none })).toEqual({ kind: 'here' });
    // "./admin/dist" is joined as written.
    expect(embedEvidence(binary('/work/copy/app/./admin/dist'), [at('/work/copy/app', './admin/dist')], { ...posix, isCrate: none })).toEqual({ kind: 'here' });
  });

  it("holds the same folder of another checkout of the crate: elsewhere, both folders named", async () => {
    const { embedEvidence } = await load();
    const isCrate = (d: string) => d === '/work/orig/app';
    expect(embedEvidence(binary('/work/orig/app/admin/dist/'), [at('/work/copy/app')], { ...posix, isCrate })).toEqual({
      kind: 'elsewhere',
      here: '/work/copy/app/admin/dist',
      other: '/work/orig/app/admin/dist',
      otherCrate: '/work/orig/app',
      file: '/work/copy/app/src/main.rs',
      line: 4,
    });
    // One folder of two is another checkout's: the binary is not this folder's.
    const two = [at('/work/copy/app', 'templates'), at('/work/copy/app')];
    expect(embedEvidence(binary('/work/copy/app/templates', '/work/orig/app/admin/dist/'), two, { ...posix, isCrate }).kind).toBe('elsewhere');
  });

  // The review of PR 270: a workspace's members a and b, both from the template, hold the same
  // #[folder] text. The binary of a holds a's path and does not link b; b's folder was looked for,
  // a's path ends in the same text and a is a crate, so the binary was "another checkout's" and
  // verify cleaned, rebuilt and failed with VERIFY-002 on every run.
  it("two crates of one build with the same #[folder] text: the path of one is this checkout's, never another's", async () => {
    const { embedEvidence } = await load();
    const a = at('/ws/apps/a');
    const b = at('/ws/apps/b');
    // Every one of these holds a Cargo.toml: only being a crate of this build keeps a folder out.
    const crates = ['/ws', '/ws/apps/a', '/ws/apps/b', '/ws/crates/ui', '/ws/server', '/ws/server/..', '/orig/apps/a'];
    const options: Options = { ...posix, isCrate: (d) => crates.includes(d) };
    const mine = binary('/ws/apps/a/admin/dist/');
    expect(embedEvidence(mine, [a, b], options)).toEqual({ kind: 'here' });
    expect(embedEvidence(mine, [b, a], options)).toEqual({ kind: 'here' });
    expect(embedEvidence(mine, [a], options)).toEqual({ kind: 'here' });
    // A crate of this build whose #[folder] was not found (a bin with its own path) is no other checkout either.
    expect(embedEvidence(binary('/ws/crates/ui/admin/dist/'), [b], { ...options, own: ['/ws/crates/ui'] })).toEqual({ kind: 'none' });
    // "../admin/dist" of a member: the path the binary holds is this checkout's own, though
    // "/ws/server/.." (the workspace root) holds a Cargo.toml and is the crate of no #[folder].
    const up = at('/ws/server', '../admin/dist/');
    const upper = binary('/ws/server/../admin/dist/');
    expect(embedEvidence(upper, [up, b], options)).toEqual({ kind: 'here' });
    expect(embedEvidence(upper, [b, up], options)).toEqual({ kind: 'here' });
    // Guard: the same folder of another checkout is still another checkout's, whichever crate is read first.
    const theirs = binary('/orig/apps/a/admin/dist/');
    for (const folders of [[a, b], [b, a]]) {
      expect(embedEvidence(theirs, folders, options)).toMatchObject({ kind: 'elsewhere', other: '/orig/apps/a/admin/dist', otherCrate: '/orig/apps/a' });
    }
    // Guard: one crate's folder is here and another crate's is another checkout's: not this folder's binary.
    const mixed = binary('/ws/apps/a/admin/dist/', '/orig/crates/ui/static');
    const ui = at('/ws/crates/ui', 'static');
    expect(embedEvidence(mixed, [a, ui], { ...posix, isCrate: (d) => d === '/orig/crates/ui' || crates.includes(d) }).kind).toBe('elsewhere');
  });

  it('holds no such path, or only one that looks alike: none, never elsewhere', async () => {
    const { embedEvidence } = await load();
    const isCrate = (d: string) => d === '/work/orig/app';
    // rust-embed's debug-embed feature and a release-style build compile the files in.
    expect(embedEvidence(binary('GET /static', 'index.html'), [at('/work/copy/app')], { ...posix, isCrate })).toEqual({ kind: 'none' });
    // A route, an embedded file's text, a folder that names no crate on this machine.
    expect(embedEvidence(binary('/admin/dist/app.js', '/srv/www/admin/dist/'), [at('/work/copy/app')], { ...posix, isCrate })).toEqual({ kind: 'none' });
    // No #[folder] at all.
    expect(embedEvidence(binary('/work/orig/app/admin/dist/'), [], { ...posix, isCrate })).toEqual({ kind: 'none' });
  });

  it('Windows: the verbatim prefix, the separators and the case of a path are not a difference', async () => {
    const { embedEvidence } = await load();
    const win = { platform: 'win32' as const, realpath: (d: string) => d };
    const here = [at('C:\\Users\\me\\app')];
    // rust-embed joins the crate folder and the attribute's text; canonicalize adds \\?\.
    expect(embedEvidence(binary('C:\\Users\\me\\app\\admin/dist/'), here, { ...win, isCrate: () => false })).toEqual({ kind: 'here' });
    expect(embedEvidence(binary('\\\\?\\c:\\users\\ME\\app\\admin\\dist'), here, { ...win, isCrate: () => false })).toEqual({ kind: 'here' });
    expect(embedEvidence(binary('\\\\?\\C:\\Users\\me\\app\\admin\\dist'), [at('\\\\?\\C:\\Users\\me\\app')], { ...win, isCrate: () => false })).toEqual({ kind: 'here' });
    const r = embedEvidence(binary('D:\\old\\app\\admin/dist/'), here, { ...win, isCrate: (d) => d.toLowerCase() === 'd:\\old\\app' });
    expect(r).toMatchObject({ kind: 'elsewhere', other: 'D:\\old\\app\\admin/dist', otherCrate: 'D:\\old\\app' });
    expect(embedEvidence(binary('D:\\old\\app\\admin/dist/'), here, { ...win, isCrate: () => false })).toEqual({ kind: 'none' });
  });

  it('finds the #[folder] attributes of each crate, relative ones only', async () => {
    const { embedFoldersOf } = await load();
    const root = realpathSync.native(tempDir());
    write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
    write(path.join(root, 'src', 'web', 'assets.rs'), '#[derive(RustEmbed)]\n#[folder = "/abs/static"]\nstruct A;\n#[derive(RustEmbed)]\n#[folder = "$OUT/x"]\nstruct B;\n#[derive(RustEmbed)]\n#[folder = "templates"]\nstruct C;\n');
    write(path.join(root, 'crates', 'ui', 'src', 'lib.rs'), EMBED.replace('admin/dist/', 'static'));
    const found = embedFoldersOf([root, path.join(root, 'crates', 'ui'), path.join(root, 'gone')]);
    expect(found.map((f) => [path.relative(root, f.crateDir), f.folder, path.relative(root, f.file), f.line]).sort()).toEqual([
      ['', 'admin/dist/', path.join('src', 'main.rs'), 4],
      ['', 'templates', path.join('src', 'web', 'assets.rs'), 8],
      [path.join('crates', 'ui'), 'static', path.join('crates', 'ui', 'src', 'lib.rs'), 4],
    ]);
  });
});

// ── verify full, with a stub cargo ──────────────────────────────────────────

const CLI = ownVersion();
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });
const BUILD_TS = `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: [] } },
  outputDir: 'dist',
});
`;
const BUILD = 'build --locked --message-format=json';
const METADATA = 'metadata --no-deps --format-version 1 --locked --offline';

/** A built app (its frontend build is a stub too), and another checkout of it. */
function apps(member = false): { root: string; other: string } {
  const root = realpathSync.native(makeStack(tempDir()));
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
  if (member) {
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["crates/assets"]\n');
    write(path.join(root, 'crates', 'assets', 'Cargo.toml'), '[package]\nname = "site-assets"\nversion = "0.1.0"\n');
    write(path.join(root, 'crates', 'assets', 'src', 'lib.rs'), 'pub fn nothing() {}\n');
  }
  const other = path.join(realpathSync.native(tempDir()), 'orig', 'app');
  write(path.join(other, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n');
  return { root, other };
}

interface Stub {
  /** The folder whose admin/dist the binary of the first build holds; null for a binary that holds no such path. */
  first: string | null;
  /** The same for the binary a build after `cargo clean` leaves; default: this app's. */
  rebuilt?: string | null;
  /** Whether cargo calls the first build's binary fresh (default) or compiled it in this run. */
  fresh?: boolean;
  /** What `cargo clean` does (a shell line); default: succeeds. */
  onClean?: string;
  /** What `cargo metadata` does (a shell line); default: prints the app's packages. */
  onMetadata?: string;
  member?: boolean;
}

interface Ran {
  calls: string[];
  exit: number;
  data: VerifyData;
  /** Whether verify started the binary. */
  started: boolean;
}

/** The "binary": a script that holds the embed path as text and, when verify starts it, says so and exits. */
const script = (root: string, holds: string | null) =>
  `#!/bin/sh\n# src/main.rs${holds === null ? '' : `${holds}/admin/dist/`}called \`Option::unwrap()\` on a \`None\` value\necho started > '${path.join(root, 'started.txt')}'\nexit 3\n`;

async function run(root: string, stub: Stub): Promise<Ran> {
  const bin = tempDir();
  const log = path.join(bin, 'cargo.log');
  const exe = path.join(root, 'target', 'debug', 'app');
  const manifest = path.join(root, 'Cargo.toml');
  const pkg = (name: string, file: string, bins: string[]) => ({ name, id: `path+file://${path.dirname(file)}#${name}@0.1.0`, manifest_path: file, default_run: null, targets: bins.map((b) => ({ name: b, kind: ['bin'] })) });
  const packages = [pkg('app', manifest, ['app']), ...(stub.member ? [pkg('site-assets', path.join(root, 'crates', 'assets', 'Cargo.toml'), [])] : [])];
  write(path.join(bin, 'metadata.json'), JSON.stringify({ packages, workspace_default_members: [packages[0].id], target_directory: path.join(root, 'target') }));
  const artifact = (fresh: boolean) => JSON.stringify({ reason: 'compiler-artifact', package_id: packages[0].id, manifest_path: manifest, target: { kind: ['bin'], name: 'app' }, executable: exe, fresh });
  write(path.join(bin, 'first.sh'), script(root, stub.first));
  write(path.join(bin, 'rebuilt.sh'), script(root, stub.rebuilt === undefined ? root : stub.rebuilt));
  write(path.join(bin, 'first.json'), `${artifact(stub.fresh ?? true)}\n`);
  write(path.join(bin, 'rebuilt.json'), `${artifact(false)}\n`);
  mkdirSync(path.dirname(exe), { recursive: true });
  write(
    path.join(bin, 'cargo'),
    [
      '#!/bin/sh',
      `echo "$*" >> '${log}'`,
      `if [ "$1" = metadata ]; then ${stub.onMetadata ?? `cat '${path.join(bin, 'metadata.json')}'; exit 0`}; fi`,
      `if [ "$1" = clean ]; then ${stub.onClean ?? `touch '${path.join(bin, 'cleaned')}'; exit 0`}; fi`,
      // A build after a clean compiles the binary again, here.
      `which=first; [ -e '${path.join(bin, 'cleaned')}' ] && which=rebuilt`,
      `cp '${bin}'/$which.sh '${exe}' && chmod 755 '${exe}'`,
      `cat '${bin}'/$which.json`,
      'exit 0',
      '',
    ].join('\n'),
  );
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
  for (const key of ['FORMA_CLI_NO_EXEC', 'Path', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];
  const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
  const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { calls, exit: r.exit, data: r.data, started: existsSync(path.join(root, 'started.txt')) };
}

const codes = (r: Ran) => r.data.diagnostics.map((d) => d.code);
const cleans = (r: Ran) => r.calls.filter((c) => c.startsWith('clean'));
const elsewhere = (r: Ran) => r.data.info.filter((l) => l.includes('built in another folder'));

describe.skipIf(process.platform === 'win32')('verify full reads the binary cargo calls fresh (BB-060)', () => {
  it("another checkout's folder: cargo clean -p, one more build, and the binary that runs is this folder's", async () => {
    const { root, other } = apps();
    const r = await run(root, { first: other });
    expect(r.calls).toEqual([BUILD, METADATA, 'clean --locked -p app', BUILD]);
    expect(elsewhere(r)).toHaveLength(1);
    expect(elsewhere(r)[0]).toContain('ran cargo clean -p app to rebuild it here');
    expect(codes(r)).not.toContain('VERIFY-002');
    expect(r.data.steps.cargo).toBe('ok');
    expect(r.started).toBe(true);
    expect(readFileSync(path.join(root, 'target', 'debug', 'app'), 'utf8')).toContain(`${root}/admin/dist/`);
  }, 60_000);

  it('every package of the workspace is cleaned', async () => {
    const { root, other } = apps(true);
    const r = await run(root, { first: other, member: true });
    expect(r.calls).toEqual([BUILD, METADATA, 'clean --locked -p app -p site-assets', BUILD]);
    expect(elsewhere(r)).toHaveLength(1);
  }, 60_000);

  it("two crates of the workspace with the same #[folder] text, and the binary holds this app's path: no clean, no VERIFY-002, it runs", async () => {
    const { root } = apps(true);
    write(path.join(root, 'crates', 'assets', 'src', 'lib.rs'), EMBED);
    for (let n = 0; n < 2; n++) {
      const r = await run(root, { first: root, member: true });
      expect(r.calls, `run ${n}`).toEqual([BUILD, METADATA]);
      expect(elsewhere(r), `run ${n}`).toEqual([]);
      expect(codes(r), `run ${n}`).not.toContain('VERIFY-002');
      expect(r.data.steps.cargo, `run ${n}`).toBe('ok');
      expect(r.started, `run ${n}`).toBe(true);
    }
  }, 60_000);

  it('still the other folder after the rebuild: VERIFY-002 names both folders, and the binary is not run', async () => {
    const { root, other } = apps();
    const r = await run(root, { first: other, rebuilt: other });
    expect(r.calls).toEqual([BUILD, METADATA, 'clean --locked -p app', BUILD]);
    expect(codes(r)).toEqual(['VERIFY-002']);
    const finding = r.data.diagnostics[0];
    // The other folder by its full path (the renderer shows macOS's /private/var as /var), this one from the app root.
    expect(finding.message).toContain(`${other.replace(/^\/private(?=\/)/, '')}/admin/dist`);
    expect(finding.message).toContain("not this app's admin/dist");
    expect(finding.file).toBe('src/main.rs');
    expect(finding.line).toBe(4);
    expect(r.data.steps.cargo).toBe('failed');
    expect(r.data.done).toBe(false);
    expect(r.exit).toBe(2);
    expect(r.started).toBe(false);
  }, 60_000);

  it('a failed clean keeps its answers: CLI-011 for the lock file, and no second build', async () => {
    const { root, other } = apps();
    const says = 'error: cannot create the lock file /work/app/Cargo.lock because --locked was passed to prevent this';
    const r = await run(root, { first: other, onClean: `echo '${says}' >&2; exit 101` });
    expect(r.calls).toEqual([BUILD, METADATA, 'clean --locked -p app']);
    expect(codes(r)).toEqual(['CLI-011']);
    expect(r.exit).toBe(3);
    expect(r.data.next).toEqual([CODES['CLI-011'].next]);
    expect(r.data.steps.cargo).toBe('failed');
    expect(r.started).toBe(false);
  }, 60_000);

  it('cargo metadata fails: the crates are read as the check before the build reads them', async () => {
    const { root, other } = apps();
    const r = await run(root, { first: other, onMetadata: 'echo "error: failed to parse manifest" >&2; exit 101' });
    expect(r.calls).toEqual([BUILD, METADATA, 'clean --locked -p app', BUILD]);
    expect(elsewhere(r)).toHaveLength(1);
  }, 60_000);

  // Guards: these pass before the fix and must keep passing.
  it('guard: a binary that holds no folder path (debug-embed) is run as it is: no clean, no VERIFY-002', async () => {
    const { root } = apps();
    const r = await run(root, { first: null });
    expect(cleans(r)).toEqual([]);
    expect(elsewhere(r)).toEqual([]);
    expect(codes(r)).not.toContain('VERIFY-002');
    expect(r.data.steps.cargo).toBe('ok');
    expect(r.started).toBe(true);
  }, 60_000);

  it("guard: this folder's path, and a path that names no crate: no clean", async () => {
    for (const first of ['here', '/srv/www']) {
      const { root } = apps();
      const r = await run(root, { first: first === 'here' ? root : first });
      expect(cleans(r), first).toEqual([]);
      expect(elsewhere(r), first).toEqual([]);
      expect(r.data.steps.cargo, first).toBe('ok');
      expect(r.started, first).toBe(true);
    }
  }, 60_000);

  it('guard: a binary cargo compiled in this run was built here: it is not read', async () => {
    const { root, other } = apps();
    const r = await run(root, { first: other, fresh: false });
    expect(cleans(r)).toEqual([]);
    expect(elsewhere(r)).toEqual([]);
    expect(r.data.steps.cargo).toBe('ok');
  }, 60_000);
});
