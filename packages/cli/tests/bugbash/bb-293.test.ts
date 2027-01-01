// BB-293 (3.2.6 bug hunt, the check of the last changes, A): a crate once had a
// build.rs, and target/ was then copied to another checkout. cargo clean -p
// takes away what a build script left only while the crate has one, so each
// verify full found target/debug/build/<crate>-* of the other checkout again,
// cleaned the crate and compiled it. That folder now counts only where the
// crate has a build script, as cargo metadata says. Here with a stub cargo on
// PATH (POSIX sh); with the real one: tests/slow/bb-278.test.ts.

import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir, write } from '../fixtures.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const H = '0123456789abcdef';
/** The crates of the app, and whether each has a build script now; main compiled both with one. */
const CRATES = { greet: false, kept: true };

/** What verify full asks cargo for before the build, in an app whose target/ holds main's build scripts. `left`: of these crates main's library is there too. */
async function run({ workspace = '', answers = true, left = [] as string[] } = {}) {
  const root = realpathSync.native(stackApp(WRITES_MANIFEST()));
  const debug = path.join(root, 'target', 'debug');
  const main = path.join(realpathSync.native(tempDir()), 'main', 'target', 'debug');
  const bin = stubCargo(`echo "$*" >> '${root}/trace'
case "$*" in
  metadata*crates/*/Cargo.toml) cat "$(dirname "$(echo "$*" | sed 's/.*--manifest-path //')")/metadata.json" ;;
  metadata*) cat '${root}/metadata.json' ;;
  clean*) exit 0 ;;
  *) echo 'error: stopping at build' >&2; exit 101 ;;
esac`);
  const packages = Object.entries(CRATES).map(([name, script]) => {
    const dir = path.join(root, 'crates', name);
    write(path.join(dir, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\n`);
    write(path.join(dir, 'src', 'lib.rs'), '');
    write(path.join(debug, 'deps', `${name}-${H}.d`), `${left.includes(name) ? main : debug}/deps/lib${name}-${H}.rmeta: src/lib.rs\n`);
    const unit = `build/${name}-${H}/build_script_build-${H}`;
    write(path.join(debug, `${unit}.d`), `${main}/${unit}: build.rs\n`);
    const targets = [{ kind: ['lib'], name }, ...(script ? [{ kind: ['custom-build'], name: 'build-script-build' }] : [])];
    return { name, id: name, manifest_path: path.join(dir, 'Cargo.toml'), targets };
  });
  write(path.join(root, 'Cargo.toml'), `${workspace}[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\n${Object.keys(CRATES).map((name) => `${name} = { path = "crates/${name}" }\n`).join('')}`);
  const app = { name: 'app', id: 'app', manifest_path: path.join(root, 'Cargo.toml'), targets: [{ kind: ['bin'], name: 'app' }] };
  // Asked for a crate by its Cargo.toml, cargo names the whole workspace that the crate is in: outside one, the crate alone.
  for (const pkg of answers ? [app, ...packages] : []) {
    const all = workspace ? [app, ...packages] : [pkg];
    write(path.join(path.dirname(pkg.manifest_path), 'metadata.json'), JSON.stringify({ packages: all, workspace_root: workspace ? root : path.dirname(pkg.manifest_path) }));
  }
  await verify(root, 'full', bin);
  const calls = readFileSync(path.join(root, 'trace'), 'utf8').split('\n');
  return { cleans: calls.filter((c) => c.startsWith('clean ')), asked: calls.slice(0, calls.findIndex((c) => c.startsWith('build '))).filter((c) => c.startsWith('metadata ')).length };
}

describe.skipIf(process.platform === 'win32')('BB-293: what a build script of another checkout left', () => {
  it('counts only for a crate that has a build script now: a path dependency, and a member of the workspace', async () => {
    expect((await run()).cleans).toEqual(['clean --locked -p kept']);
    // One answer names every member.
    expect(await run({ workspace: '[workspace]\nmembers = ["crates/*"]\n\n' })).toEqual({ cleans: ['clean --locked -p kept'], asked: 1 });
  }, 60_000);

  it('a library of the other checkout beside it counts as before, and so does the folder where cargo gives no answer', async () => {
    expect((await run({ left: ['greet'] })).cleans).toEqual(['clean --locked -p greet -p kept']);
    expect((await run({ answers: false })).cleans).toEqual(['clean --locked -p greet -p kept']);
  }, 60_000);
});
