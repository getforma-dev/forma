// BB-034, its class after the re-review of PR #262 (should-fix 1 to 3 and the
// nits): what verify reads to know which dep-info files are the app's own,
// and where cargo writes them.
//
// a. A [[bin]] whose `path` is a file cargo would find on its own
//    (src/bin/foo.rs) takes that file: there is no bin `foo`, so an old
//    foo.d is never rewritten and must not be read.
// b. The names are read from the Cargo.toml shapes cargo itself reads:
//    literal strings, a comment after a table header, indented headers, an
//    inline `bin = [{ ... }]`, a virtual workspace root.
// c. Names that still cannot be read: the check is skipped with an info
//    line, never passed over in silence.
// d. The check looks where cargo builds: a cargo config's build.target-dir
//    or build.target, CARGO_TARGET_DIR, CARGO_BUILD_TARGET.
// Nits: only a name cargo would accept goes into a path, and the member
// crates' src/ folders are walked only after a dep-info named another folder.
//
// The stub cargo is that of bb-034-stale.test.ts: `clean` succeeds, `build`
// fails, and the log says what verify asked of cargo.

import { chmodSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import * as cargo from '../../src/core/cargo.js';
import { crateArtifacts, crateName, embedCrates } from '../../src/core/cargo.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });
const BUILD = 'build --locked --message-format=json';
const CLEAN_APP = 'clean --locked -p app';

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

/** An app that builds (a stub writes admin/dist/manifest.json) and whose src/main.rs embeds admin/dist; in `parent` when given. */
function app(parent = tempDir()): string {
  const root = makeStack(parent);
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
  return root;
}

const ELSEWHERE = '/somewhere/else';

/**
 * `<debug>/<name>.d` as cargo writes it for an artifact built in `builtIn`;
 * `debug` is target/debug of the root unless given. Built in the root itself,
 * the artifact it names is in `debug`.
 */
function depInfo(root: string, builtIn: string, name: string, debug = path.join(root, 'target', 'debug')): void {
  const artifact = builtIn === root ? path.join(debug, name) : path.join(builtIn, 'target', 'debug', name);
  write(path.join(debug, `${name}.d`), `${artifact}: ${path.join(builtIn, 'src', 'main.rs')}\n`);
}

/** verify full with the stub cargo on PATH and an empty CARGO_HOME; `extra` is added to the environment. */
async function cargoCalls(root: string, extra: NodeJS.ProcessEnv = {}): Promise<{ calls: string[]; data: VerifyData }> {
  const bin = tempDir();
  const log = path.join(bin, 'cargo.log');
  write(path.join(bin, 'cargo'), `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1" = clean ]; then exit 0; fi\necho "error: the stub cargo builds nothing" >&2\nexit 101\n`);
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter), CARGO_HOME: path.join(bin, 'cargo-home') };
  delete env.FORMA_CLI_NO_EXEC;
  delete env.Path;
  delete env.CARGO_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET;
  Object.assign(env, extra);
  const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
  const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { calls, data: r.data };
}

/** The info lines that say the built-elsewhere check was not made. */
const unchecked = (data: VerifyData) => data.info.filter((l) => l.includes('did not check whether target/ was built in another folder'));

const pkg = (name: string, more = '') => `[package]\nname = "${name}"\nversion = "0.1.0"\n${more}`;

describe.skipIf(process.platform === 'win32')('a. a [[bin]] that names a file cargo would find takes that file (BB-034)', () => {
  it('crateArtifacts: path = "src/bin/foo.rs", name = "bar": bar and the package\'s own bin, never foo', () => {
    const root = tempDir();
    write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
    write(path.join(root, 'src', 'bin', 'foo.rs'), 'fn main() {}\n');
    write(path.join(root, 'src', 'bin', 'tool', 'main.rs'), 'fn main() {}\n');
    expect(crateArtifacts(root, pkg('app', '\n[[bin]]\nname = "bar"\npath = "src/bin/foo.rs"\n')).sort()).toEqual(['app', 'bar', 'tool']);
    expect(crateArtifacts(root, pkg('app', '\n[[bin]]\nname = "bar"\npath = "./src/bin/tool/main.rs"\n')).sort()).toEqual(['app', 'bar', 'foo']);
    // A [[bin]] with the name of a found one and no path is that one, once.
    expect(crateArtifacts(root, pkg('app', '\n[[bin]]\nname = "foo"\n')).sort()).toEqual(['app', 'foo', 'tool']);
  });

  it('verify full: app.d and bar.d name this folder, an old foo.d names another: no clean', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), pkg('app', '\n[[bin]]\nname = "bar"\npath = "src/bin/foo.rs"\n'));
    write(path.join(root, 'src', 'bin', 'foo.rs'), 'fn main() {}\n');
    depInfo(root, root, 'app');
    depInfo(root, root, 'bar');
    depInfo(root, ELSEWHERE, 'foo');
    expect((await cargoCalls(root)).calls).toEqual([BUILD]);
  }, 60_000);
});

describe.skipIf(process.platform === 'win32')('b. the names are read from the shapes cargo reads (BB-034)', () => {
  it('crateName: a literal string, a comment after the header, indented headers, a dotted key; a text block is not a table', () => {
    expect(crateName("[package]\nname = 'app'\nversion = '0.1.0'\n")).toBe('app');
    expect(crateName('[package] # the app\nname = "app" # its name\n')).toBe('app');
    expect(crateName('  [package]\n  name = "app"\n\t[dependencies]\n\tname = "x"\n')).toBe('app');
    expect(crateName('[ package ]\nname="app"\n')).toBe('app');
    expect(crateName('package.name = "app"\n')).toBe('app');
    expect(crateName('[package]\ndescription = """\n[dependencies]\nname = "wrong"\n"""\nname = "app"\n')).toBe('app');
    expect(crateName('[package]\r\nname = "app"\r\n')).toBe('app');
    // Not a package name, or not TOML: null.
    expect(crateName('[package]\nname.workspace = true\n')).toBeNull();
    expect(crateName('[package\nname = "app"\n')).toBeNull();
    expect(crateName('[package]\nname = "app\n')).toBeNull();
  });

  it('crateArtifacts: a [[bin]] name in either quote style, under an indented header, and bin = [{ ... }] inline', () => {
    const root = tempDir();
    write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
    expect(crateArtifacts(root, pkg('app', "\n[[bin]]\nname = 'server'\npath = 'src/main.rs'\n"))).toEqual(['server']);
    expect(crateArtifacts(root, pkg('app', '\n  [[bin]] # the server\n  name = "server"\n  path = "src/main.rs"\n'))).toEqual(['server']);
    expect(crateArtifacts(root, `bin = [{ name = "server", path = "src/main.rs" }, { name = 'tool', path = 'src/tool.rs' }]\n${pkg('app')}`)).toEqual(['server', 'tool']);
    expect(crateArtifacts(root, `bin = [\n  { name = "server", path = "src/main.rs" }, # one\n]\n${pkg('app')}`)).toEqual(['server']);
    expect(crateArtifacts(root, `${pkg('app')}\n[lib]\nname = 'core_lib'\npath = 'src/core.rs'\n`).sort()).toEqual(['app', 'libcore_lib']);
  });

  for (const [what, toml] of [
    ["name = 'app' (a literal string)", "[package]\nname = 'app'\nversion = '0.1.0'\n"],
    ['[package] # comment', '[package] # the app\nname = "app"\nversion = "0.1.0"\n'],
    ['an indented [package]', '    [package]\n    name = "app"\n    version = "0.1.0"\n'],
  ] as const) {
    it(`verify full, ${what}: app.d names another folder: the app crate is cleaned`, async () => {
      const root = app();
      write(path.join(root, 'Cargo.toml'), toml);
      depInfo(root, ELSEWHERE, 'app');
      const r = await cargoCalls(root);
      expect(r.calls).toEqual([CLEAN_APP, BUILD]);
      expect(unchecked(r.data)).toEqual([]);
    }, 60_000);
  }

  it("verify full, [[bin]] name = 'server' and an inline bin = [{ ... }]: server.d names another folder: cleaned", async () => {
    for (const toml of [pkg('app', "\n[[bin]]\nname = 'server'\npath = 'src/main.rs'\n"), `bin = [{ name = "server", path = "src/main.rs" }]\n${pkg('app')}`]) {
      const root = app();
      write(path.join(root, 'Cargo.toml'), toml);
      depInfo(root, ELSEWHERE, 'server');
      expect((await cargoCalls(root)).calls).toEqual([CLEAN_APP, BUILD]);
    }
  }, 120_000);

  it('verify full, a virtual workspace root (no [package]): the member that holds the embed is read and cleaned', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), "[workspace]\nresolver = '2'\nmembers = ['crates/app', \"crates/plain\"]\n");
    write(path.join(root, 'src', 'main.rs'), '');
    write(path.join(root, 'crates', 'app', 'Cargo.toml'), "[package]\nname = 'app'\nversion = '0.1.0'\n");
    write(path.join(root, 'crates', 'app', 'src', 'main.rs'), `${EMBED.replace('admin/dist/', '../../admin/dist/')}\nfn main() {}\n`);
    write(path.join(root, 'crates', 'plain', 'Cargo.toml'), pkg('plain'));
    write(path.join(root, 'crates', 'plain', 'src', 'lib.rs'), 'pub fn nothing() {}\n');
    depInfo(root, ELSEWHERE, 'app');
    const r = await cargoCalls(root);
    expect(r.calls).toEqual([CLEAN_APP, BUILD]);
    expect(unchecked(r.data)).toEqual([]);
    // Built here: nothing to clean, and nothing to say.
    depInfo(root, root, 'app');
    depInfo(root, ELSEWHERE, 'libplain');
    const again = await cargoCalls(root);
    expect(again.calls).toEqual([BUILD]);
    expect(unchecked(again.data)).toEqual([]);
  }, 120_000);

  it('embedCrates: members and path dependencies written as literal strings', () => {
    const root = tempDir();
    write(path.join(root, 'crates', 'assets', 'Cargo.toml'), "[package]\nname = 'site-assets'\n");
    write(path.join(root, 'crates', 'assets', 'src', 'lib.rs'), EMBED);
    write(path.join(root, 'vendor', 'ui', 'Cargo.toml'), '[package] # ui\nname = "ui"\n');
    write(path.join(root, 'vendor', 'ui', 'src', 'lib.rs'), EMBED);
    const toml = `${pkg('app')}\n[workspace]\nmembers = [\n  'crates/assets', # the assets\n]\n\n[dependencies]\nui = { path = 'vendor/ui' }\n`;
    expect(embedCrates(root, toml).map((c) => c.name)).toEqual(['site-assets', 'ui']);
  });
});

describe("the TOML reader behind the names (BB-034, the fix commit's tests)", () => {
  it('strings, keys, arrays and tables as TOML writes them; any other scalar is null', () => {
    const doc = cargo.readToml(
      [
        '\uFEFFtop = "a\\tb\\u00e9\\"c" # comment',
        "lit = 'C:\\dir\\x' ",
        'multi = """',
        'one \\',
        '    two""""',
        "raw = '''",
        "it's'''",
        'n = 1_000',
        'on = true',
        'when = 1979-05-27 07:32:00',
        '"quoted key".\'and this\' = [1, "two", [ # nested',
        '  { a.b = false, },',
        ']]',
        "[target.'cfg(unix)'.dependencies] # header comment",
        'libc = { version = "0.2", path = "vendor/libc" }',
        '[[bin]]',
        'name = "one"',
        '[bin.extra]',
        'k = "v"',
        '[[bin]]',
        'name = "two"',
      ].join('\r\n'),
    );
    expect(JSON.parse(JSON.stringify(doc))).toEqual({
      top: 'a\tb\u00e9"c',
      lit: 'C:\\dir\\x',
      multi: 'one two"',
      raw: "it's",
      n: null,
      on: true,
      when: null,
      'quoted key': { 'and this': [null, 'two', [{ a: { b: false } }]] },
      target: { 'cfg(unix)': { dependencies: { libc: { version: '0.2', path: 'vendor/libc' } } } },
      bin: [{ name: 'one', extra: { k: 'v' } }, { name: 'two' }],
    });
  });

  it('what is not TOML is null, never a guess and never a throw', () => {
    for (const bad of ['[package', 'name', 'name = ', 'name = "x" y', 'a = "x\ny"', "a = 'x", 'a = "\\q"', 'a = 1\na = 2', 'a = [1, 2', 'a = { b = 1', '[a]]', 'a.b = 1\na.b.c = 2', `a = ${'['.repeat(100)}`, 'a = "\\ud800"']) {
      expect(cargo.readToml(bad), JSON.stringify(bad.slice(0, 20))).toBeNull();
    }
    // A key named after something of Object's is a key like any other.
    const doc = cargo.readToml('[__proto__]\npolluted = true\n[package]\nconstructor = "x"\nname = "app"\n');
    expect(doc?.package).toMatchObject({ name: 'app' });
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('a large or hostile Cargo.toml is read in one pass', () => {
    const started = Date.now();
    const manyBins = `[package]\nname = "app"\n${'[[bin]]\nname = "b"\npath = "src/b.rs"\n'.repeat(100_000)}`;
    expect(crateArtifacts(tempDir(), manyBins)).toEqual(['b']);
    const oneLine = `[package]\nname = "app"\nkeywords = [${"'k',".repeat(250_000)}]\n`;
    expect(crateName(oneLine)).toBe('app');
    expect(crateName(`[package]\nname = "app"\ndescription = "${'\\n'.repeat(400_000)}"\n`)).toBe('app');
    expect(crateName(`[package]\nname = "app"\nx = ${'['.repeat(1_000_000)}`)).toBeNull();
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe.skipIf(process.platform === 'win32')('c. names that cannot be read: the check is skipped with an info line (BB-034)', () => {
  for (const [what, toml] of [
    ['a Cargo.toml that is not TOML', '[package\nname = "app"\n'],
    ['a package name that is no string', '[package]\nname = { workspace = true }\nversion = "0.1.0"\n'],
    ['neither [package] nor [workspace]', '[dependencies]\nserde = "1"\n'],
    ['a virtual workspace whose members cannot be listed', '[workspace]\nmembers = ["crates/**"]\n'],
    ['a package name cargo would refuse', '[package]\nname = "../../x"\nversion = "0.1.0"\n'],
  ] as const) {
    it(`${what}: one info line, and the build still runs`, async () => {
      const root = app();
      write(path.join(root, 'Cargo.toml'), toml);
      depInfo(root, ELSEWHERE, 'app');
      const r = await cargoCalls(root);
      expect(r.calls).toEqual([BUILD]);
      expect(unchecked(r.data)).toHaveLength(1);
      expect(unchecked(r.data)[0]).toMatch(/^cargo: .*Cargo\.toml.*, so verify did not check whether target\/ was built in another folder$/);
    }, 60_000);
  }
});

describe.skipIf(process.platform === 'win32')('d. the check looks where cargo builds (BB-034)', () => {
  it('build.target-dir in .cargo/config.toml of the app: its debug folder is read, a leftover target/debug is not', async () => {
    const root = app();
    write(path.join(root, '.cargo', 'config.toml'), '[build]\ntarget-dir = "out"\n');
    depInfo(root, ELSEWHERE, 'app');
    depInfo(root, root, 'app', path.join(root, 'out', 'debug'));
    expect((await cargoCalls(root)).calls).toEqual([BUILD]);
    depInfo(root, ELSEWHERE, 'app', path.join(root, 'out', 'debug'));
    expect((await cargoCalls(root)).calls).toEqual([CLEAN_APP, BUILD]);
  }, 120_000);

  it('build.target in the .cargo/config (no extension) of a parent folder: target/<triple>/debug is read', async () => {
    const parent = tempDir();
    const root = app(path.join(parent, 'work', 'app'));
    write(path.join(parent, '.cargo', 'config'), "[build] # cross\ntarget = 'x86_64-unknown-linux-musl'\n");
    depInfo(root, ELSEWHERE, 'app');
    depInfo(root, root, 'app', path.join(root, 'target', 'x86_64-unknown-linux-musl', 'debug'));
    expect((await cargoCalls(root)).calls).toEqual([BUILD]);
    depInfo(root, ELSEWHERE, 'app', path.join(root, 'target', 'x86_64-unknown-linux-musl', 'debug'));
    expect((await cargoCalls(root)).calls).toEqual([CLEAN_APP, BUILD]);
  }, 120_000);

  it('CARGO_BUILD_TARGET and CARGO_TARGET_DIR: <target dir>/<triple>/debug is read', async () => {
    const root = app();
    const shared = tempDir();
    const env = { CARGO_BUILD_TARGET: 'aarch64-unknown-linux-gnu', CARGO_TARGET_DIR: shared };
    depInfo(root, ELSEWHERE, 'app');
    depInfo(root, ELSEWHERE, 'app', path.join(shared, 'debug'));
    expect((await cargoCalls(root, env)).calls).toEqual([BUILD]);
    depInfo(root, ELSEWHERE, 'app', path.join(shared, 'aarch64-unknown-linux-gnu', 'debug'));
    expect((await cargoCalls(root, env)).calls).toEqual([CLEAN_APP, BUILD]);
  }, 120_000);

  it('cargoDebugDir: the environment before a config, the nearest config before a parent, a relative target-dir from the folder that holds .cargo', () => {
    const parent = tempDir();
    const root = path.join(parent, 'work', 'app');
    write(path.join(root, 'Cargo.toml'), pkg('app'));
    const home = { CARGO_HOME: path.join(parent, 'no-cargo-home') };
    const dir = (env: NodeJS.ProcessEnv = {}) => cargo.cargoDebugDir(root, { ...home, ...env });
    expect(dir()).toEqual({ dir: path.join(root, 'target', 'debug') });
    write(path.join(parent, '.cargo', 'config.toml'), '[build]\ntarget-dir = "shared"\ntarget = ["wasm32-wasip1"]\n');
    expect(dir()).toEqual({ dir: path.join(parent, 'shared', 'wasm32-wasip1', 'debug') });
    write(path.join(root, '.cargo', 'config.toml'), 'build.target-dir = "/abs/out"\n');
    expect(dir()).toEqual({ dir: path.join('/abs/out', 'wasm32-wasip1', 'debug') });
    expect(dir({ CARGO_TARGET_DIR: 'rel', CARGO_BUILD_TARGET: 'specs/my-board.json' })).toEqual({ dir: path.join(root, 'rel', 'my-board', 'debug') });
    expect(dir({ CARGO_BUILD_TARGET_DIR: '/b' })).toEqual({ dir: path.join('/b', 'wasm32-wasip1', 'debug') });
    // A config in CARGO_HOME is the last one read.
    write(path.join(parent, 'home', 'config.toml'), '[build]\ntarget = "riscv64gc-unknown-none-elf"\ntarget-dir = "/never"\n');
    write(path.join(parent, '.cargo', 'config.toml'), '# nothing\n');
    expect(cargo.cargoDebugDir(root, { CARGO_HOME: path.join(parent, 'home') })).toEqual({ dir: path.join('/abs/out', 'riscv64gc-unknown-none-elf', 'debug') });
  });

  for (const [what, config] of [
    ['a cargo config that builds for two targets', '[build]\ntarget = ["x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu"]\n'],
    ['a cargo config that is not TOML', '[build\ntarget-dir = "out"\n'],
    ['a build.target-dir that is no string', '[build]\ntarget-dir = 3\n'],
  ] as const) {
    it(`${what}: the folder cannot be worked out: one info line, and the build still runs`, async () => {
      const root = app();
      write(path.join(root, '.cargo', 'config.toml'), config);
      depInfo(root, ELSEWHERE, 'app');
      const r = await cargoCalls(root);
      expect(r.calls).toEqual([BUILD]);
      expect(unchecked(r.data)).toHaveLength(1);
      expect(unchecked(r.data)[0]).toMatch(/^cargo: .*\.cargo\/config\.toml.*, so verify did not check whether target\/ was built in another folder$/);
    }, 60_000);
  }
});

describe.skipIf(process.platform === 'win32')('nits: names in paths, and the order of the reads (BB-034)', () => {
  it('a [[bin]] name cargo would refuse never reaches a path: the file it points at outside target/debug is not read', async () => {
    const root = tempDir();
    write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
    expect(crateArtifacts(root, pkg('app', '\n[[bin]]\nname = "../../outside"\npath = "src/x.rs"\n\n[[bin]]\nname = "a/b"\npath = "src/y.rs"\n\n[[bin]]\nname = "ok_1-b"\npath = "src/z.rs"\n\n[lib]\nname = "../lib"\n')).sort()).toEqual(['app', 'ok_1-b']);
    const built = app();
    write(path.join(built, 'Cargo.toml'), pkg('app', '\n[[bin]]\nname = "../../outside"\npath = "src/x.rs"\n'));
    depInfo(built, built, 'app');
    // target/debug/../../outside.d
    write(path.join(built, 'outside.d'), `${ELSEWHERE}/target/debug/outside: ${ELSEWHERE}/src/x.rs\n`);
    expect((await cargoCalls(built)).calls).toEqual([BUILD]);
  }, 60_000);

  it('cleanPlan: no src/ of a member crate is walked until a dep-info names another folder', () => {
    const root = tempDir();
    const toml = pkg('app', '\n[workspace]\nmembers = ["crates/assets"]\n');
    write(path.join(root, 'Cargo.toml'), toml);
    write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
    write(path.join(root, 'crates', 'assets', 'Cargo.toml'), pkg('site-assets'));
    write(path.join(root, 'crates', 'assets', 'src', 'lib.rs'), EMBED);
    const debug = path.join(root, 'target', 'debug');
    const walked: string[] = [];
    const holds = (dir: string) => {
      walked.push(path.relative(root, dir));
      return true;
    };
    depInfo(root, root, 'app');
    depInfo(root, root, 'libsite_assets');
    expect(cargo.cleanPlan(root, toml, debug, holds)).toEqual({ kind: 'here' });
    expect(walked).toEqual([]);
    depInfo(root, ELSEWHERE, 'libsite_assets');
    expect(cargo.cleanPlan(root, toml, debug, holds)).toEqual({ kind: 'elsewhere', crates: ['app', 'site-assets'], from: path.join(ELSEWHERE, 'target', 'debug') });
    expect(walked).toEqual([path.join('crates', 'assets')]);
  });
});
