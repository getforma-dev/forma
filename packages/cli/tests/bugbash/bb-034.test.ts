// BB-034, the fast half (the fix commit's tests; the regression itself is
// tests/slow/bb-034.test.ts, which builds a real app): what verify reads to
// know that a target/ was built in another folder, and that the answer is
// "nothing to say" wherever it cannot be told.

import { mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { builtElsewhere, cargoDebugDir, crateArtifacts, depInfoTarget, embedCrates } from '../../src/core/cargo.js';
import { makeStack, tempDir, write } from '../fixtures.js';

/** A root with target/debug/app.d as cargo writes it for a binary built in `builtIn`. */
function built(root: string, builtIn: string, name = 'app'): string {
  const debug = path.join(root, 'target', 'debug');
  const esc = (p: string) => p.replace(/ /g, '\\ ');
  write(path.join(debug, `${name}.d`), `${esc(path.join(builtIn, 'target', 'debug', name))}: ${esc(path.join(builtIn, 'src', 'main.rs'))} ${esc(path.join(builtIn, 'admin', 'dist', 'manifest.json'))}\n`);
  return debug;
}

describe('a cargo dep-info file names the artifact it is for (BB-034)', () => {
  it('the path before the first ": ", with "\\ " for a space; null for anything else', () => {
    expect(depInfoTarget('/a/app/target/debug/app: /a/app/src/main.rs\n')).toBe('/a/app/target/debug/app');
    expect(depInfoTarget('/a/my\\ app/target/debug/app: /a/my\\ app/src/main.rs')).toBe('/a/my app/target/debug/app');
    expect(depInfoTarget('C:\\work\\app\\target\\debug\\app.exe: C:\\work\\app\\src\\main.rs\r\n')).toBe('C:\\work\\app\\target\\debug\\app.exe');
    expect(depInfoTarget('/a/app/target/debug/app:')).toBe('/a/app/target/debug/app');
    expect(depInfoTarget('')).toBeNull();
    expect(depInfoTarget('no colon here')).toBeNull();
  });
});

// POSIX spellings below ('/somewhere/else', '\\ ' beside '/'); the Windows form of a dep-info line is covered above.
describe.skipIf(process.platform === 'win32')('builtElsewhere: a target/debug that came from another folder (BB-034)', () => {
  it('a dep-info that names this folder: null', () => {
    const root = tempDir();
    expect(builtElsewhere(built(root, root), ['app'])).toBeNull();
  });

  it('a dep-info that names another folder that still exists (a copy): that folder', () => {
    const original = tempDir();
    built(original, original);
    const copy = tempDir();
    expect(builtElsewhere(built(copy, original), ['app'])).toBe(path.join(original, 'target', 'debug'));
  });

  it('a dep-info that names a folder that is gone (the app was moved): that folder', () => {
    const parent = tempDir();
    const before = path.join(parent, 'app');
    mkdirSync(before);
    built(before, before);
    const after = path.join(parent, 'moved');
    renameSync(before, after);
    expect(builtElsewhere(path.join(after, 'target', 'debug'), ['app'])).toBe(path.join(before, 'target', 'debug'));
  });

  it('a folder with a space in its name, built in place: null', () => {
    const root = path.join(tempDir(), 'my app');
    mkdirSync(root);
    expect(builtElsewhere(built(root, root), ['app'])).toBeNull();
  });

  it('only the named artifacts are read: a foreign dep-info of anything else says nothing (review of #262)', () => {
    const root = tempDir();
    built(root, root, 'app');
    const debug = built(root, '/somewhere/else', 'libhelper');
    built(root, '/somewhere/else', 'oldbin');
    expect(builtElsewhere(debug, ['app'])).toBeNull();
    expect(builtElsewhere(debug, [])).toBeNull();
    expect(builtElsewhere(debug, ['app', 'libhelper'])).toBe('/somewhere/else/target/debug');
  });

  it('nothing to say, never a guess: no target/, no dep-info, relative paths (build.dep-info-basedir), other text', () => {
    const root = tempDir();
    expect(builtElsewhere(path.join(root, 'target', 'debug'), ['app'])).toBeNull();
    write(path.join(root, 'target', 'debug', 'app'), 'binary');
    expect(builtElsewhere(path.join(root, 'target', 'debug'), ['app'])).toBeNull();
    write(path.join(root, 'target', 'debug', 'app.d'), 'target/debug/app: src/main.rs\n');
    expect(builtElsewhere(path.join(root, 'target', 'debug'), ['app'])).toBeNull();
    write(path.join(root, 'target', 'debug', 'app.d'), 'not a dep-info file');
    expect(builtElsewhere(path.join(root, 'target', 'debug'), ['app'])).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')('the dep-info a crate owns, and the crates that hold an embed struct (BB-034, D65a)', () => {
  const pkg = (name: string, more = '') => `[package]\nname = "${name}"\nversion = "0.1.0"\n${more}`;
  const EMBED = '#[derive(RustEmbed)]\n#[folder = "admin/dist/"]\nstruct Assets;\n';

  it('crateArtifacts: the bin of src/main.rs, each [[bin]], the lib; none for a file that is not there', () => {
    const root = tempDir();
    expect(crateArtifacts(root, pkg('my-app'))).toEqual([]);
    write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
    expect(crateArtifacts(root, pkg('my-app'))).toEqual(['my-app']);
    write(path.join(root, 'src', 'lib.rs'), '');
    expect(crateArtifacts(root, pkg('my-app'))).toEqual(['my-app', 'libmy_app']);
    expect(crateArtifacts(root, pkg('my-app', '\n[lib]\nname = "core_lib"\n\n[[bin]]\nname = "server"\npath = "src/main.rs"\n\n[[bin]]\nname = "tool"\npath = "src/tool.rs"\n'))).toEqual(['server', 'tool', 'libcore_lib']);
    write(path.join(root, 'src', 'bin', 'seed.rs'), 'fn main() {}\n');
    write(path.join(root, 'src', 'bin', 'worker', 'main.rs'), 'fn main() {}\n');
    // CRLF line ends, as an editor on Windows saves them.
    expect(crateArtifacts(root, pkg('my-app', '\n[[bin]]\nname = "server"\npath = "src/main.rs"\n').replace(/\n/g, '\r\n')).sort()).toEqual(['libmy_app', 'seed', 'server', 'worker']);
    // The bin a [[bin]] renamed, or autobins = false, is not a target any more: its old dep-info is never rewritten.
    expect(crateArtifacts(root, pkg('my-app', 'autobins = false\nautolib = false\n'))).toEqual([]);
    expect(crateArtifacts(root, 'no package here')).toEqual([]);
  });

  it('embedCrates: members and path dependencies inside the root that hold #[folder = ...]; never the root, a crate outside it, or one without an embed', () => {
    const parent = tempDir();
    const root = path.join(parent, 'app');
    const crate = (dir: string, name: string, lib: string) => {
      write(path.join(dir, 'Cargo.toml'), pkg(name));
      write(path.join(dir, 'src', 'lib.rs'), lib);
    };
    crate(path.join(root, 'crates', 'assets'), 'site-assets', EMBED);
    crate(path.join(root, 'crates', 'plain'), 'plain', '// #[folder = "admin/dist/"]\npub fn f() {}\n');
    crate(path.join(root, 'vendor', 'ui'), 'ui', 'mod deep;\n');
    write(path.join(root, 'vendor', 'ui', 'src', 'deep', 'mod.rs'), EMBED);
    crate(path.join(parent, 'outside'), 'outside', EMBED);
    write(path.join(root, 'src', 'main.rs'), `${EMBED}fn main() {}\n`);
    const toml = pkg('app', '\n[workspace]\nmembers = [\n  ".",\n  "crates/*",\n  "../outside",\n  "missing",\n]\n\n[dependencies]\nui = { path = "vendor/ui" }\nsite-assets = { path = "crates/assets" }\n\n[[bin]]\nname = "app"\npath = "src/main.rs"\n');
    expect(embedCrates(root, toml)).toEqual([
      { name: 'site-assets', dir: path.join(root, 'crates', 'assets'), artifacts: ['libsite_assets'] },
      { name: 'ui', dir: path.join(root, 'vendor', 'ui'), artifacts: ['libui'] },
    ]);
    expect(embedCrates(root, pkg('app'))).toEqual([]);
    expect(embedCrates(path.join(parent, 'gone'), toml)).toEqual([]);
  });
});

describe.skipIf(process.platform === 'win32')('the debug folder verify looks in (BB-034)', () => {
  it("the app's own target/debug, or the one the environment names (cargo configs: bb-034-names.test.ts)", () => {
    const root = makeStack(tempDir());
    const home = { CARGO_HOME: path.join(root, 'no-cargo-home') };
    expect(cargoDebugDir(root, home)).toEqual({ dir: path.join(root, 'target', 'debug') });
    expect(cargoDebugDir(root, { ...home, CARGO_TARGET_DIR: '/shared/target' })).toEqual({ dir: '/shared/target/debug' });
    expect(cargoDebugDir(root, { ...home, CARGO_TARGET_DIR: 'rel' })).toEqual({ dir: path.join(root, 'rel', 'debug') });
    expect(cargoDebugDir(root, { ...home, CARGO_BUILD_TARGET_DIR: '/b' })).toEqual({ dir: '/b/debug' });
  });
});
