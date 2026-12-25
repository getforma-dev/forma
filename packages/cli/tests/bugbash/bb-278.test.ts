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
async function run(units: Record<string, 'here' | 'elsewhere'>, more: string[] = [], stop = false) {
  const workspace = realpathSync.native(tempDir());
  const root = makeStack(path.join(workspace, 'apps', 'bakery'));
  write(path.join(workspace, 'Cargo.toml'), '[workspace]\nmembers = ["apps/*", "crates/*"]\nresolver = "2"\n');
  write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build.cjs'), `const fs = require('fs'); fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});`);
  write(path.join(admin, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 'app', ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } } });\n");
  write(path.join(admin, 'src/home/app.tsx'), "import { mount } from '@getforma/core';\n");

  const debug = path.join(workspace, 'target', 'debug');
  const other = path.join(realpathSync.native(tempDir()), 'main', 'target', 'debug');
  const at = (where: 'here' | 'elsewhere') => (where === 'here' ? debug : other).replaceAll(' ', '\\ ');
  for (const [name, where] of Object.entries(units)) {
    if (name === 'app') write(path.join(debug, 'app.d'), `${at(where)}/app: src/main.rs\n`);
    write(path.join(debug, 'deps', `${name}-0123456789abcdef.d`), `${at(where)}/deps/lib${name}-0123456789abcdef.rlib: src/lib.rs\n`);
  }
  const member = (name: string, dir: string, targets: object[]) => ({ name, id: name, manifest_path: path.join(dir, 'Cargo.toml'), targets });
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
  write(path.join(bin, 'cargo'), '#!/bin/sh\necho "$*" >> "$CARGO_HOME/trace"\ncase "$1" in\n  metadata) cat "$CARGO_HOME/metadata.json" ;;\n  clean) exit ${CLEAN_EXIT:-0} ;;\n  *) echo "error: stopping at build" >&2; exit 101 ;;\nesac\n');
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter), CARGO_HOME: bin };
  for (const key of ['FORMA_CLI_NO_EXEC', 'Path', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];
  if (stop) env.CLEAN_EXIT = '1';
  const { data } = await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env });
  const calls = readFileSync(path.join(bin, 'trace'), 'utf8').split('\n');
  expect(calls.some((c) => c.startsWith('build '))).toBe(!stop);
  return { cleans: calls.filter((c) => c.startsWith('clean ')), info: (data as { info: string[] }).info.join('\n') };
}

describe.skipIf(process.platform === 'win32')('BB-278: the clean before the build covers the workspace', () => {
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

  it('an app that was built where it stands is not cleaned, whatever an old unit says', async () => {
    expect((await run({ app: 'here', shop: 'here', prices: 'here' })).cleans).toEqual([]);
    expect((await run({ app: 'here', shop: 'elsewhere' })).cleans).toEqual([]);
  }, 60_000);
});
