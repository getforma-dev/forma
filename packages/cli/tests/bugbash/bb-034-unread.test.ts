// BB-034's class, never in silence (FORMA-400 item 5): before the cargo step,
// verify full reads the root Cargo.toml and each crate it names to know
// which dep-info files are the app's own. A crate it could not read was left
// out without a word: a member whose Cargo.toml is over the read cap or is
// not TOML, a members pattern other than a trailing /*, the crates past the
// first 64. So was a package, [[bin]] or [lib] name that cargo's name rule
// rejects. A target/ that was built in another folder was then not noticed
// for that crate, and nothing said so. Each gets an info line that names it
// and the reason.
//
// A name or a path is shown as every echo shows one (quoteArg): bare when it
// is plainly safe, else one JSON string with what cannot be seen named.
//
// cargo is a stub on PATH that writes its arguments to a log and builds nothing.

import { chmodSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { cleanPlan } from '../../src/core/cargo.js';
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

const pkg = (name: string, more = '') => `[package]\nname = "${name}"\nversion = "0.1.0"\n${more}`;

/** An app (package `app`) that builds with a stub, whose target/debug/app.d names this folder. */
function app(cargoToml: string): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
  write(path.join(root, 'Cargo.toml'), cargoToml);
  const debug = path.join(root, 'target', 'debug');
  write(path.join(debug, 'app.d'), `${path.join(debug, 'app')}: ${path.join(root, 'src', 'main.rs')}\n`);
  return root;
}

function member(root: string, rel: string, cargoToml: string): void {
  write(path.join(root, rel, 'Cargo.toml'), cargoToml);
  write(path.join(root, rel, 'src', 'lib.rs'), EMBED);
}

async function verifyFull(root: string): Promise<{ calls: string[]; info: string[]; notRead: string[] }> {
  const bin = tempDir();
  const log = path.join(bin, 'cargo.log');
  write(path.join(bin, 'cargo'), `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1" = clean ]; then exit 0; fi\necho "error: the stub cargo builds nothing" >&2\nexit 101\n`);
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter), CARGO_HOME: path.join(bin, 'cargo-home') };
  for (const key of ['FORMA_CLI_NO_EXEC', 'Path', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];
  const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
  const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { calls, info: r.data.info, notRead: r.data.info.filter((l) => /^cargo: .* not read \(/.test(l)) };
}

/** The one shape of the line: what, the reason in brackets, and what verify did not check. */
const LINE = /^cargo: .+ (was|were) not read \(.+\), so verify did not check whether (it was|they were|the crates it names were) built in another folder$/;

describe.skipIf(process.platform === 'win32')('verify full names each crate and name it could not read (BB-034 class)', () => {
  it('control: a workspace whose members are read, and a [[bin]] path that is a file: no such line', async () => {
    const root = app(pkg('app', '\n[[bin]]\nname = "tool"\npath = "src/bin/tool.rs"\n\n[workspace]\nmembers = ["crates/*", "extra"]\n\n[dependencies]\nsite-assets = { path = "crates/assets" }\n'));
    write(path.join(root, 'src', 'bin', 'tool.rs'), 'fn main() {}\n');
    member(root, 'crates/assets', pkg('site-assets'));
    member(root, 'extra', pkg('extra'));
    const r = await verifyFull(root);
    expect(r.notRead).toEqual([]);
    expect(r.calls).toEqual([BUILD]);
  }, 60_000);

  it('a member Cargo.toml over the read cap: the crate and the reason', async () => {
    const root = app(pkg('app', '\n[workspace]\nmembers = ["crates/big", "crates/ok"]\n'));
    member(root, 'crates/big', `${pkg('big')}# ${'x'.repeat(1_048_576)}\n`);
    member(root, 'crates/ok', pkg('ok'));
    const r = await verifyFull(root);
    expect(r.notRead).toEqual(['cargo: the crate in crates/big was not read (its Cargo.toml is larger than verify reads, 1 MiB), so verify did not check whether it was built in another folder']);
    expect(r.notRead[0]).toMatch(LINE);
    expect(r.calls).toEqual([BUILD]);
  }, 60_000);

  it('a member Cargo.toml that is not TOML: the crate and the reason', async () => {
    const root = app(pkg('app', '\n[workspace]\nmembers = ["crates/*"]\n'));
    member(root, 'crates/bad', '[package\nname = "bad"\n');
    member(root, 'crates/ok', pkg('ok'));
    const r = await verifyFull(root);
    expect(r.notRead).toEqual(['cargo: the crate in crates/bad was not read (its Cargo.toml is not TOML verify can read), so verify did not check whether it was built in another folder']);
  }, 60_000);

  it('a members pattern other than a trailing /*: the pattern and the reason', async () => {
    const root = app(pkg('app', '\n[workspace]\nmembers = ["crates/*-app", "libs/**", "crates/*"]\n'));
    member(root, 'crates/shop-app', pkg('shop-app'));
    const r = await verifyFull(root);
    expect(r.notRead).toEqual([
      'cargo: the workspace members pattern "crates/*-app" was not read (verify lists only a pattern that ends in /*), so verify did not check whether the crates it names were built in another folder',
      'cargo: the workspace members pattern "libs/**" was not read (verify lists only a pattern that ends in /*), so verify did not check whether the crates it names were built in another folder',
    ]);
    for (const line of r.notRead) expect(line).toMatch(LINE);
  }, 60_000);

  it('members past the first 64: how many were not read', async () => {
    const names = Array.from({ length: 70 }, (_, i) => `crates/m${String(i).padStart(2, '0')}`);
    const root = app(pkg('app', `\n[workspace]\nmembers = [${names.map((n) => `"${n}"`).join(', ')}]\n`));
    for (const rel of names) member(root, rel, pkg(path.basename(rel)));
    const r = await verifyFull(root);
    expect(r.notRead).toEqual(['cargo: 6 crate folders that Cargo.toml names were not read (verify reads the first 64), so verify did not check whether they were built in another folder']);
    expect(r.notRead[0]).toMatch(LINE);
  }, 60_000);

  it("a member's package name that cargo's name rule rejects: the crate and the name", async () => {
    const root = app(pkg('app', '\n[workspace]\nmembers = ["crates/odd"]\n'));
    member(root, 'crates/odd', pkg('bad name'));
    const r = await verifyFull(root);
    expect(r.notRead).toEqual(['cargo: the crate in crates/odd was not read (its package name "bad name" is not a name cargo takes), so verify did not check whether it was built in another folder']);
  }, 60_000);

  it("a [[bin]] name that cargo's name rule rejects, in the app crate and in a member: the target and the name", async () => {
    const root = app(pkg('app', '\n[[bin]]\nname = "../../x"\npath = "src/main.rs"\n\n[workspace]\nmembers = ["crates/tools"]\n'));
    member(root, 'crates/tools', pkg('tools', '\n[[bin]]\nname = "a b"\npath = "src/x.rs"\n\n[lib]\nname = "my.lib"\n'));
    const r = await verifyFull(root);
    expect(r.notRead).toEqual([
      'cargo: a [[bin]] target of the app crate was not read (its name ../../x is not a name cargo takes), so verify did not check whether it was built in another folder',
      'cargo: a [[bin]] target of the crate in crates/tools was not read (its name "a b" is not a name cargo takes), so verify did not check whether it was built in another folder',
      'cargo: the [lib] target of the crate in crates/tools was not read (its name my.lib is not a name cargo takes), so verify did not check whether it was built in another folder',
    ]);
    for (const line of r.notRead) expect(line).toMatch(LINE);
  }, 60_000);

  it("the app's own package name that cargo's name rule rejects is named in the line that skips the check", async () => {
    const root = app(pkg('../../x'));
    const r = await verifyFull(root);
    expect(r.info).toContain('cargo: the package name ../../x in Cargo.toml is not a name cargo takes, so verify did not check whether target/ was built in another folder');
    expect(r.calls).toEqual([BUILD]);
  }, 60_000);

  it('a name or a path with an invisible character is named, not echoed raw', async () => {
    const root = app(pkg('app', '\n[workspace]\nmembers = ["crates/a​b*x"]\n\n[[bin]]\nname = "to ol"\npath = "src/main.rs"\n'));
    const r = await verifyFull(root);
    expect(r.notRead).toHaveLength(2);
    expect(r.notRead.join('\n')).toContain('"crates/a<U+200B>b*x"');
    expect(r.notRead.join('\n')).toContain('"to<U+00A0>ol"');
    expect(r.notRead.join('\n')).toMatch(/^[\x20-\x7e\n]+$/);
  }, 60_000);

  it('many unread crates: the first five are named and the rest are counted', async () => {
    const patterns = Array.from({ length: 20 }, (_, i) => `"libs${i}/**"`);
    const root = app(pkg('app', `\n[workspace]\nmembers = [${patterns.join(', ')}]\n`));
    const r = await verifyFull(root);
    expect(r.notRead).toHaveLength(5);
    expect(r.info).toContain('cargo: 15 more crates or names were not read, so verify did not check whether they were built in another folder');
  }, 60_000);

  it('the line is there when target/ was built in another folder too, beside the clean', async () => {
    const root = app(pkg('app', '\n[workspace]\nmembers = ["crates/bad"]\n'));
    member(root, 'crates/bad', '[package\n');
    write(path.join(root, 'target', 'debug', 'app.d'), '/somewhere/else/target/debug/app: /somewhere/else/src/main.rs\n');
    const r = await verifyFull(root);
    expect(r.calls).toEqual(['clean --locked -p app', BUILD]);
    expect(r.notRead).toEqual(['cargo: the crate in crates/bad was not read (its Cargo.toml is not TOML verify can read), so verify did not check whether it was built in another folder']);
  }, 60_000);

  it('cleanPlan: the notes ride on the plan, and a plan with none has no notes key', () => {
    const root = tempDir();
    write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
    const debug = path.join(root, 'target', 'debug');
    expect(cleanPlan(root, pkg('app'), debug)).toEqual({ kind: 'here' });
    expect(cleanPlan(root, pkg('app', '\n[workspace]\nmembers = ["x/[ab]"]\n'), debug)).toEqual({
      kind: 'here',
      notes: ['the workspace members pattern "x/[ab]" was not read (verify lists only a pattern that ends in /*), so verify did not check whether the crates it names were built in another folder'],
    });
  });
});
