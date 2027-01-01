// BB-278 (3.2.6 round 1, B.2): with a target/ copied from another checkout,
// verify full cleaned the app's own crates before the build and left a
// workspace member outside the app root as the other checkout built it: done:
// yes of a crate that does not compile here. The clean before the build covers
// every package of the workspace whose units name another folder, as the clean
// after it does. verify full with a stub cargo on PATH (POSIX sh).

import { chmodSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });

/** The clean commands and the info of verify full in <workspace>/apps/bakery; each unit is said to be built in this folder or in another checkout. */
async function run(units: Record<string, 'here' | 'elsewhere'>, more: string[] = [], stop = false, artifacts?: { shared: boolean; files: Record<string, string>; infos?: Record<string, 'here' | 'elsewhere'>; reuses?: string }) {
  const workspace = realpathSync.native(tempDir());
  const root = makeStack(path.join(workspace, 'apps', 'bakery'));
  write(path.join(workspace, 'Cargo.toml'), '[workspace]\nmembers = ["apps/*", "crates/*"]\nexclude = ["apart"]\nresolver = "2"\n');
  write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build.cjs'), `const fs = require('fs'); fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});`);
  write(path.join(admin, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 'app', ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } } });\n");
  write(path.join(admin, 'src/home/app.tsx'), "import { mount } from '@getforma/core';\n");

  // The app's own library has a name of its own; one path dependency is a crate that the workspace excludes.
  write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[lib]\nname = "app_core"\n\n[dependencies]\napart = { path = "../../apart" }\n');
  write(path.join(root, 'src', 'lib.rs'), 'pub fn core() {}\n');
  write(path.join(workspace, 'apart', 'Cargo.toml'), '[package]\nname = "apart"\nversion = "0.1.0"\n');
  write(path.join(workspace, 'apart', 'src', 'lib.rs'), 'pub fn apart() {}\n');

  const target = artifacts?.shared ? path.join(realpathSync.native(tempDir()), 'shared') : path.join(workspace, 'target');
  const debug = path.join(target, 'debug');
  const other = path.join(realpathSync.native(tempDir()), 'main', 'target', 'debug');
  const at = (where: 'here' | 'elsewhere') => (where === 'here' ? debug : other).replaceAll(' ', '\\ ');
  for (const [name, where] of Object.entries(units)) {
    if (name === 'app') write(path.join(debug, 'app.d'), `${at(where)}/app: src/main.rs\n`);
    if (name === 'app') units['app-unit'] ??= where;
  }
  for (const [unit, where] of Object.entries(units)) {
    const [, kind, name] = /^(lib:|build:|)(.+?)(?:-unit)?$/.exec(unit)!;
    if (kind === 'build:') {
      const script = `build/${name}-0123456789abcdef/build_script_build-0123456789abcdef`;
      write(path.join(debug, `${script}.d`), `${at(where)}/${script}: build.rs\n`);
    } else if (unit !== 'app') write(path.join(debug, 'deps', `${name}-0123456789abcdef.d`), `${at(where)}/deps/lib${name}-0123456789abcdef.rlib: src/lib.rs\n`);
  }
  const member = (name: string, dir: string, targets: object[]) => ({ name, id: name, manifest_path: path.join(dir, 'Cargo.toml'), targets: [...targets, { kind: ['custom-build'], name: 'build-script-build' }] });
  const crate = (name: string, lib = name) => {
    const dir = path.join(workspace, 'crates', name);
    write(path.join(dir, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\n`);
    return member(name, dir, [{ kind: ['lib'], name: lib }]);
  };
  const bin = tempDir();
  write(path.join(bin, 'metadata.json'), JSON.stringify({
    packages: [member('app', root, [{ kind: ['bin'], name: 'app' }]), crate('shop'), crate('price-list', 'prices'), crate('fresh'), ...more.map((name) => crate(name))],
    workspace_root: workspace,
    target_directory: path.join(workspace, 'target'),
  }));
  write(path.join(bin, 'cargo'), '#!/bin/sh\necho "$*" >> "$CARGO_HOME/trace"\ncase "$1" in\n  metadata) cat "$CARGO_HOME/metadata.json" ;;\n  clean) exit ${CLEAN_EXIT:-0} ;;\n  build) if [ -n "$STUB_BUILDS" ] && ! grep -q "^clean" "$CARGO_HOME/trace"; then cat "$CARGO_HOME/build.json"; exit 0; fi; echo "error: stopping at build" >&2; exit 101 ;;\n  *) echo "error: stopping at build" >&2; exit 101 ;;\nesac\n');
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter), CARGO_HOME: bin };
  for (const key of ['FORMA_CLI_NO_EXEC', 'Path', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];
  // What the compiler wrote: `<here>` is this workspace, `<main>` another checkout of it that is there.
  const main = path.join(realpathSync.native(tempDir()), 'main');
  write(path.join(main, 'crates', 'shop', 'Cargo.toml'), '[package]\nname = "shop"\n');
  for (const [file, text] of Object.entries(artifacts?.files ?? {})) write(path.join(debug, file), `\0rust\0H${text.replaceAll('<here>', workspace).replaceAll('<main>', main)}\0`);
  if (artifacts?.shared) env.CARGO_TARGET_DIR = target;
  for (const [unit, where] of Object.entries(artifacts?.infos ?? {})) write(path.join(debug, `${unit}.d`), `${at(where)}/${unit}.d: src/lib.rs\n`);
  // A build that compiles nothing and names shop's library as reused, until cargo clean ran.
  if (artifacts?.reuses) {
    const artifact = (name: string, dir: string, kind: string, file: string) => JSON.stringify({ reason: 'compiler-artifact', package_id: `path+file://${dir}#${name}@0.1.0`, manifest_path: path.join(dir, 'Cargo.toml'), target: { kind: [kind], name }, filenames: [file], executable: kind === 'bin' ? file : null, fresh: kind !== 'bin' });
    write(path.join(bin, 'build.json'), `${artifact('shop', path.join(workspace, 'crates', 'shop'), 'lib', path.join(debug, artifacts.reuses))}\n${artifact('app', root, 'bin', path.join(debug, 'app'))}\n`);
    write(path.join(debug, 'app'), '#!/bin/sh\nexit 3\n');
    chmodSync(path.join(debug, 'app'), 0o755);
    env.STUB_BUILDS = '1';
  }
  if (stop) env.CLEAN_EXIT = '1';
  const { data } = await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env });
  const calls = readFileSync(path.join(bin, 'trace'), 'utf8').split('\n');
  expect(calls.some((c) => c.startsWith('build '))).toBe(!stop);
  return { cleans: calls.filter((c) => c.startsWith('clean ')), info: (data as { info: string[] }).info.join('\n') };
}

describe.skipIf(process.platform === 'win32')('BB-278: the clean before the build covers the workspace, whatever was built here since the copy', () => {
  it('members outside the app root whose units name another folder, by package or library name, and no other', async () => {
    const { cleans, info } = await run({ app: 'elsewhere', shop: 'elsewhere', prices: 'elsewhere', fresh: 'here' });
    expect(cleans).toEqual(['clean --locked -p app -p shop -p price-list']);
    expect(info).toContain('cargo clean -p app -p shop -p price-list');
  }, 60_000);

  it('more than 64 of them: groups that name every one, and an info line that says how many', async () => {
    const more = Array.from({ length: 140 }, (_, i) => `crate${i}`);
    const units = { app: 'elsewhere', ...Object.fromEntries(more.map((name) => [name, 'elsewhere'])) } as const;
    const { cleans, info } = await run(units, more);
    const groups = cleans.map((c) => c.split(' ').filter((arg) => !/^(clean|-p|--locked)$/.test(arg)));
    expect(groups.map((g) => g.length).every((n) => n > 0 && n <= 64)).toBe(true);
    expect(groups.flat().sort()).toEqual(['app', ...more].sort());
    // The app's own unit is what says that target/ came from elsewhere: a run that stops between two groups must leave it.
    expect(groups.at(-1)).toContain('app');
    const line = info.split('\n').find((l) => l.includes('cargo clean'))!;
    expect(line).toContain('141');
    expect(line.length).toBeLessThan(400);
    // A group that fails ends it there.
    expect((await run(units, more, true)).cleans).toHaveLength(1);
  }, 60_000);

  // Every state of a target/ whose dep-info can say where a unit was built, and what verify cleans in it. `lib:`, `build:`
  // and a plain name are the app's own library, a build script and a crate. With real cargo: tests/slow/bb-278.test.ts.
  // Copied with the times it had leaves no such trace: cargo itself rebuilds what a later checkout wrote.
  it.each<[string, Parameters<typeof run>[0], string[]]>([
    ['fresh: nothing is built', {}, []],
    ['built where it stands', { app: 'here', shop: 'here', prices: 'here' }, []],
    ['copied, or the app was moved', { app: 'elsewhere', shop: 'elsewhere', prices: 'elsewhere' }, ['app', 'shop', 'price-list']],
    ['copied, then the app crate built here', { app: 'here', shop: 'elsewhere', prices: 'elsewhere' }, ['shop', 'price-list']],
    ['copied, then built here with nothing to compile', { app: 'here', 'app-unit': 'elsewhere', shop: 'here' }, ['app']],
    ["copied, then only the app's main.rs built here: its library is left", { app: 'here', 'lib:app_core': 'elsewhere' }, ['app']],
    ["copied, then the app's crate built here: its build script is left", { app: 'here', 'build:app': 'elsewhere' }, ['app']],
    ["a member's build script is left", { app: 'here', shop: 'here', 'build:shop': 'elsewhere' }, ['shop']],
    ['a path crate that the workspace excludes', { app: 'here', apart: 'elsewhere' }, ['apart']],
    ["a crate of the registry under another folder's name is cargo's own to judge", { app: 'here', serde: 'elsewhere', price_list: 'elsewhere' }, []],
    ['a build script and the crates built here', { app: 'here', shop: 'here', prices: 'here', 'build:shop': 'here' }, []],
  ])('%s', async (_what, units, cleaned) => {
    const { cleans, info } = await run(units);
    expect(cleans).toEqual(cleaned.length ? [`clean --locked ${cleaned.map((name) => `-p ${name}`).join(' ')}`] : []);
    if (cleaned.length) expect(info).toContain('built in another folder (main)');
    else expect(info).not.toContain('built in another folder');
  }, 60_000);

  // Where checkouts share a CARGO_TARGET_DIR every dep-info names the shared folder: the unit itself says whose it is.
  const H = '0123456789abcdef';
  const SHOP = `deps/libshop-${H}.rmeta`;
  const ALL_HERE = { app: 'here', shop: 'here' } as const;
  it.each<[string, boolean, Record<string, string>, string[], string?, Record<string, 'here'>?]>([
    ['shared, each unit from here', true, { [SHOP]: '<here>/crates/shop/src/lib.rs', [`deps/app-${H}`]: '<here>/apps/bakery/admin/dist/' }, []],
    ['shared, a member that the other checkout built', true, { [SHOP]: '<main>/crates/shop/src/lib.rs' }, ['shop'], 'built in another folder (main)'],
    ['shared, by a checkout that is gone', true, { [SHOP]: '/gone/crates/shop/src/lib.rs' }, ['shop'], 'do not say which checkout'],
    ['shared, paths remapped', true, { [SHOP]: '/b/shop/src/lib.rs' }, ['shop'], 'do not say which checkout'],
    ['shared, a proc macro of the other checkout', true, { [`deps/libshop-${H}.dylib`]: '<main>/crates/shop/src/lib.rs' }, ['shop'], '(main)'],
    ['shared, an app binary that holds only the path of a crate it links', true, { [`deps/app-${H}`]: '<here>/crates/shop/src/lib.rs' }, ['app'], 'do not say which checkout'],
    ['shared, a build script, which holds no path', true, { [SHOP]: '<here>/crates/shop/src/lib.rs', [`build/shop-${H}/build_script_build-${H}`]: 'main' }, ['shop'], 'do not say which checkout', { 'build:shop': 'here' }],
    ["shared, a crate of the registry", true, { [`deps/libserde-${H}.rmeta`]: '/registry/serde/src/lib.rs' }, []],
    ['its own folder, which another checkout built into', false, { [SHOP]: '<main>/crates/shop/src/lib.rs' }, ['shop'], '(main)'],
    ['its own folder, paths remapped, a build script', false, { [SHOP]: '/b/shop/src/lib.rs', [`build/shop-${H}/build_script_build-${H}`]: 'main', [`deps/app-${H}`]: 'main' }, []],
  ])('%s', async (_what, shared, files, cleaned, says, more) => {
    const { cleans, info } = await run({ ...ALL_HERE, ...more }, [], false, { shared, files });
    expect(cleans).toEqual(cleaned.length ? [`clean --locked ${cleaned.map((name) => `-p ${name}`).join(' ')}`] : []);
    if (says) expect(info).toContain(says);
  }, 60_000);

  // cargo keeps its units in build/<package>/<hash>/out since a release after 1.97, and may move them again.
  const OUT = (pkg: string) => `build/${pkg}/${H}/out`;
  it.each<[string, Parameters<typeof run>[3] & object, string[]]>([
    ["the newer layout, copied and rebuilt in part", { shared: false, files: {}, infos: { [`${OUT('shop')}/shop-${H}`]: 'elsewhere', [`${OUT('price-list')}/prices-${H}`]: 'here' } }, ['shop']],
    ["the newer layout, a build script and the app's bin", { shared: false, files: {}, infos: { [`${OUT('shop')}/build_script_build`]: 'elsewhere', [`${OUT('app')}/app`]: 'elsewhere' } }, ['app', 'shop']],
    ['the newer layout, built here', { shared: false, files: {}, infos: { [`${OUT('shop')}/shop-${H}`]: 'here', [`${OUT('app')}/app`]: 'here' } }, []],
    ['the newer layout, shared', { shared: true, files: { [`${OUT('shop')}/libshop-${H}.rmeta`]: '<main>/crates/shop/src/lib.rs' }, infos: { [`${OUT('shop')}/shop-${H}`]: 'here' } }, ['shop']],
    ['a layout not known: a unit cargo reuses that does not say', { shared: false, files: { 'units/shop.rlib': 'x' }, reuses: 'units/shop.rlib' }, ['shop']],
    ['a layout not known: a unit cargo reuses that names another checkout', { shared: false, files: { 'units/shop.rlib': '<main>/crates/shop/src/lib.rs' }, reuses: 'units/shop.rlib' }, ['shop']],
    ['a layout not known: a unit cargo reuses that is from here', { shared: false, files: { 'units/shop.rlib': '<here>/crates/shop/src/lib.rs' }, reuses: 'units/shop.rlib' }, []],
  ])('%s', async (_what, artifacts, cleaned) => {
    const { cleans } = await run({}, [], false, artifacts);
    expect(cleans).toEqual(cleaned.length ? [`clean --locked ${cleaned.map((name) => `-p ${name}`).join(' ')}`] : []);
  }, 60_000);
});
