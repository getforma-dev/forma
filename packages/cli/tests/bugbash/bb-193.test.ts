// BB-193 (bug bash round 7, B.1): when verify found the binary cargo reused
// built in another folder, it cleaned cargo metadata --no-deps's packages and
// the crates with an embed struct only. A path crate inside the root that is
// no workspace member (`domain = { path = "crates/domain" }`, no [workspace]
// table) kept the other checkout's build, so a crate that does not compile
// here was done: yes. Every package of the build whose Cargo.toml is inside
// the app root is cleaned now; one outside it is no other checkout's.
//
// verify full with a stub cargo on PATH (POSIX sh), as tests/bugbash/bb-060.test.ts does.

import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const EMBED = 'use rust_embed::RustEmbed;\n\n#[derive(RustEmbed)]\n#[folder = "admin/dist/"]\nstruct Assets;\n';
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

function crate(dir: string, name: string): string {
  write(path.join(dir, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\n`);
  write(path.join(dir, 'src', 'lib.rs'), 'pub fn seven() -> u32 { 7 }\n');
  return path.join(dir, 'Cargo.toml');
}

/** verify full; cargo build names the app's bin, `libs` (path crates) and `vendored` (registry crates), all reused, and its binary holds another checkout's folder until a clean. */
async function verify(root: string, libs: string[], vendored: string[] = []): Promise<string[]> {
  const other = path.join(realpathSync.native(tempDir()), 'orig', 'app');
  write(path.join(other, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n');
  const bin = tempDir();
  const log = path.join(bin, 'cargo.log');
  const exe = path.join(root, 'target', 'debug', 'app');
  const manifest = path.join(root, 'Cargo.toml');
  const id = `path+file://${root}#app@0.1.0`;
  write(path.join(bin, 'metadata.json'), JSON.stringify({ packages: [{ name: 'app', id, manifest_path: manifest, default_run: null, targets: [{ name: 'app', kind: ['bin'] }] }], workspace_default_members: [id], target_directory: path.join(root, 'target') }));
  const lines = (fresh: boolean) =>
    [
      ...libs.map((file) => JSON.stringify({ reason: 'compiler-artifact', package_id: `path+file://${path.dirname(file)}#0.1.0`, manifest_path: file, target: { kind: ['lib'], name: 'x' }, fresh: true })),
      ...vendored.map((file) => JSON.stringify({ reason: 'compiler-artifact', package_id: `registry+https://github.com/rust-lang/crates.io-index#${path.basename(path.dirname(file))}@0.1.0`, manifest_path: file, target: { kind: ['lib'], name: 'x' }, fresh: true })),
      JSON.stringify({ reason: 'compiler-artifact', package_id: id, manifest_path: manifest, target: { kind: ['bin'], name: 'app' }, executable: exe, fresh }),
      '',
    ].join('\n');
  const script = (holds: string) => `#!/bin/sh\n# src/main.rs${holds}/admin/dist/called \`Option::unwrap()\` on a \`None\` value\nexit 3\n`;
  write(path.join(bin, 'first.sh'), script(other));
  write(path.join(bin, 'rebuilt.sh'), script(root));
  write(path.join(bin, 'first.json'), lines(true));
  write(path.join(bin, 'rebuilt.json'), lines(false));
  mkdirSync(path.dirname(exe), { recursive: true });
  write(
    path.join(bin, 'cargo'),
    [
      '#!/bin/sh',
      `echo "$*" >> '${log}'`,
      `if [ "$1" = metadata ]; then cat '${path.join(bin, 'metadata.json')}'; exit 0; fi`,
      `if [ "$1" = clean ]; then touch '${path.join(bin, 'cleaned')}'; exit 0; fi`,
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
  await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env });
  return (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []).filter((c) => c.startsWith('clean'));
}

function app(): string {
  const root = realpathSync.native(makeStack(tempDir()));
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
  return root;
}

describe.skipIf(process.platform === 'win32')('BB-193: every crate of this checkout is cleaned', () => {
  it('a path crate inside the root, and the one it depends on, with no embed and no [workspace] table', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\ndomain = { path = "crates/domain" }\n');
    const domain = crate(path.join(root, 'crates', 'domain'), 'domain');
    const deep = crate(path.join(root, 'crates', 'deep'), 'deep');
    const outside = crate(path.join(realpathSync.native(tempDir()), 'shared'), 'shared');
    const cleans = await verify(root, [deep, domain, outside]);
    expect(cleans).toHaveLength(1);
    expect(cleans[0].split(' ')).toEqual(expect.arrayContaining(['app', 'domain', 'deep']));
    expect(cleans[0].split(' ')).not.toContain('shared');
  }, 60_000);

  it('target/ built in another folder (its dep-info, before cargo runs): the path crates inside the root are cleaned too', async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\ndomain = { path = "crates/domain" }\n');
    const shared = path.join(realpathSync.native(tempDir()), 'shared');
    crate(shared, 'shared');
    crate(path.join(root, 'crates', 'deep'), 'deep');
    crate(path.join(root, 'crates', 'domain'), 'domain');
    write(path.join(root, 'crates', 'domain', 'Cargo.toml'), `[package]\nname = "domain"\nversion = "0.1.0"\n\n[dependencies]\ndeep = { path = "../deep" }\nshared = { path = ${JSON.stringify(shared)} }\n`);
    // The copy's target/ still names the folder it was built in, A.
    const a = path.join(realpathSync.native(tempDir()), 'A');
    const debug = path.join(root, 'target', 'debug');
    write(path.join(debug, 'app.d'), `${path.join(a, 'target', 'debug', 'app')}: ${path.join(a, 'src', 'main.rs')}\n`);
    for (const name of ['domain', 'deep', 'shared']) {
      write(path.join(debug, 'deps', `${name}-0123456789abcdef.d`), `${path.join(a, 'target', 'debug', 'deps', `lib${name}-0123456789abcdef.rlib`)}: src/lib.rs\n`);
    }
    const cleans = await verify(root, []);
    expect(cleans).toHaveLength(1);
    expect(cleans[0].split(' ')).toEqual(expect.arrayContaining(['app', 'domain', 'deep']));
    expect(cleans[0].split(' ')).not.toContain('shared');
  }, 60_000);

  it("a registry crate in cargo vendor's vendor/ inside the root is no crate of this checkout", async () => {
    const root = app();
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nitoa = "1"\n');
    const vendored = crate(path.join(root, 'vendor', 'itoa'), 'itoa');
    const cleans = await verify(root, [], [vendored]);
    expect(cleans).toHaveLength(1);
    expect(cleans[0].split(' ')).toContain('app');
    expect(cleans[0].split(' ')).not.toContain('itoa');
  }, 60_000);
});
