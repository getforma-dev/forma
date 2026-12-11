// BB-061 (bug bash stage 1 round 3, T1.4): with `default-run = "server"`, a
// [[bin]] named "server" and a second bin src/bin/aaa_tool.rs, `forma verify
// full` executed aaa_tool (a seed tool, with the user's environment) and
// reported VERIFY-003 "the server exited with 0 before it listened". The pick
// was `the bin named after the crate, else the FIRST bin artifact cargo
// printed`, and default-run was never read.
//
// D68(a): the bin is chosen from cargo's own answer (cargo metadata), as
// cargo run chooses: the package's default_run; else its only bin; else the
// bin named after the package; otherwise verify runs nothing and gives
// VERIFY-002, naming the bins and telling the user to set default-run. When
// cargo metadata gives no answer the choice is the one verify had.
//
// parseCargo's seventh argument (cargo's metadata) is the fix's: it is passed
// through a loose signature so this file type-checks before it exists.

import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { parseCargo, type CargoOutcome } from '../../src/core/cargo.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

interface Pkg {
  name: string;
  id: string;
  manifest: string;
  defaultRun: string | null;
  bins: string[];
}
interface Meta {
  packages: Pkg[];
  defaultMembers: string[] | null;
}

const ROOT = path.resolve('/work/app');
const MANIFEST_TOML = path.join(ROOT, 'Cargo.toml');
const parse = parseCargo as (stdout: string, stderr: string, exitCode: number | null, root: string, crate?: string | null, signal?: NodeJS.Signals | null, meta?: Meta | null) => CargoOutcome;

const exeOf = (root: string, bin: string) => path.join(root, 'target', 'debug', bin);
const artifact = (bin: string, manifest = MANIFEST_TOML, root = ROOT) =>
  JSON.stringify({ reason: 'compiler-artifact', manifest_path: manifest, target: { kind: ['bin'], name: bin }, executable: exeOf(root, bin), fresh: false });
const pkg = (name: string, bins: string[], defaultRun: string | null = null, manifest = MANIFEST_TOML): Pkg => ({ name, id: `path+file://${path.dirname(manifest)}#${name}@0.1.0`, manifest, defaultRun, bins });
const meta = (...packages: Pkg[]): Meta => ({ packages, defaultMembers: packages.map((p) => p.id) });

describe('the bin verify runs is chosen from cargo metadata, never by position (BB-061)', () => {
  // cargo prints the tool's artifact first: src/bin/aaa_tool.rs sorts before the server.
  const both = [artifact('aaa_tool'), artifact('server')].join('\n');

  it("default-run names the server: that bin, not the first cargo printed", () => {
    const r = parse(both, '', 0, ROOT, 'mini', null, meta(pkg('mini', ['aaa_tool', 'server'], 'server')));
    expect(r.executable).toBe(exeOf(ROOT, 'server'));
    expect(r.findings).toEqual([]);
  });

  it('several bins and no default: no executable, and VERIFY-002 names the bins and default-run', () => {
    const r = parse(both, '', 0, ROOT, 'mini', null, meta(pkg('mini', ['aaa_tool', 'server'])));
    expect(r.executable).toBeNull();
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ layer: 'rust', code: 'VERIFY-002', severity: 'error' });
    expect(r.findings[0].message).toContain('aaa_tool');
    expect(r.findings[0].message).toContain('server');
    expect(r.findings[0].message).toContain('default-run');
    expect(r.environment).toBeNull();
  });

  // The second review of PR 270: a bin behind required-features is a bin of the package and no
  // binary of this build. cargo run refuses the same manifest, so running none is right; the
  // finding counts the bin targets cargo names, and must not say cargo built them.
  it('a second bin behind required-features: none is run, and the finding does not say cargo built two', () => {
    const r = parse(artifact('server'), '', 0, ROOT, 'mini', null, meta(pkg('mini', ['server', 'tool'])));
    expect(r.executable).toBeNull();
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].message).toContain('2 bin targets (server, tool)');
    expect(r.findings[0].message).toContain('default-run');
    expect(r.findings[0].message).not.toMatch(/cargo built/);
  });

  it('the only bin, whatever its name; then the bin named after the package', () => {
    expect(parse(artifact('server'), '', 0, ROOT, 'mini', null, meta(pkg('mini', ['server']))).executable).toBe(exeOf(ROOT, 'server'));
    const named = [artifact('aaa_tool'), artifact('mini')].join('\n');
    expect(parse(named, '', 0, ROOT, 'mini', null, meta(pkg('mini', ['aaa_tool', 'mini']))).executable).toBe(exeOf(ROOT, 'mini'));
    // default-run wins over the bin named after the package.
    expect(parse(named, '', 0, ROOT, 'mini', null, meta(pkg('mini', ['aaa_tool', 'mini'], 'aaa_tool'))).executable).toBe(exeOf(ROOT, 'aaa_tool'));
  });

  it("a workspace with no root package: the one default-run of the packages cargo builds there, else the only bin, else none", () => {
    const api = path.join(ROOT, 'crates', 'api', 'Cargo.toml');
    const tools = path.join(ROOT, 'crates', 'tools', 'Cargo.toml');
    const out = [artifact('seed', tools), artifact('api', api), artifact('worker', api)].join('\n');
    const chosen = parse(out, '', 0, ROOT, null, null, meta(pkg('api', ['api', 'worker'], 'api', api), pkg('tools', ['seed'], null, tools)));
    expect(chosen.executable).toBe(exeOf(ROOT, 'api'));
    const none = parse(out, '', 0, ROOT, null, null, meta(pkg('api', ['api', 'worker'], null, api), pkg('tools', ['seed'], null, tools)));
    expect(none.executable).toBeNull();
    expect(none.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
    expect(none.findings[0].message).toMatch(/api.*worker.*seed|seed.*api.*worker/);
    // A member's bin does not stand in for the root package's: with no default-members cargo names the root package alone.
    const mini = pkg('mini', []);
    const lib = parse(artifact('seed', tools), '', 0, ROOT, 'mini', null, { packages: [mini, pkg('tools', ['seed'], null, tools)], defaultMembers: [mini.id] });
    expect(lib.executable).toBeNull();
    expect(lib.findings).toEqual([]);
  });

  // The review of PR 270: [package] name = "mini" (a lib only), [workspace] members = ["server"],
  // default-members = [".", "server"]. `cargo run` runs target/debug/server, and so did verify
  // before BB-061's fix; with it the bin-less root package was the only candidate, so verify ran
  // nothing and said "cargo built no binary for the root package".
  it('a root package with no bin: the packages cargo builds there (default-members) stand in for it', () => {
    const server = path.join(ROOT, 'server', 'Cargo.toml');
    const lib = pkg('mini', []);
    const one = pkg('server', ['server'], null, server);
    const r = parse(artifact('server', server), '', 0, ROOT, 'mini', null, meta(lib, one));
    expect(r.executable).toBe(exeOf(ROOT, 'server'));
    expect(r.findings).toEqual([]);
    // Two bins among them: the one default-run, else none is run and VERIFY-002 names them.
    const out = [artifact('seed', server), artifact('server', server)].join('\n');
    expect(parse(out, '', 0, ROOT, 'mini', null, meta(lib, pkg('server', ['seed', 'server'], 'server', server))).executable).toBe(exeOf(ROOT, 'server'));
    const none = parse(out, '', 0, ROOT, 'mini', null, meta(lib, pkg('server', ['seed', 'server'], null, server)));
    expect(none.executable).toBeNull();
    expect(none.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
    expect(none.findings[0].message).toMatch(/seed.*server/);
    // No bin is taken for being named after the bin-less root package: cargo run takes none by name.
    const named = [artifact('mini', server), artifact('server', server)].join('\n');
    expect(parse(named, '', 0, ROOT, 'mini', null, meta(lib, pkg('server', ['mini', 'server'], null, server))).executable).toBeNull();
    // A cargo that does not name its default members (before 1.71): the choice is the one verify had, the only bin cargo built.
    expect(parse(artifact('server', server), '', 0, ROOT, 'mini', null, { packages: [lib, one], defaultMembers: null }).executable).toBe(exeOf(ROOT, 'server'));
    // Guard: a root package with a bin is the only candidate, whatever default-members names.
    const rooted = parse([artifact('mini'), artifact('server', server)].join('\n'), '', 0, ROOT, 'mini', null, meta(pkg('mini', ['mini']), one));
    expect(rooted.executable).toBe(exeOf(ROOT, 'mini'));
    expect(rooted.findings).toEqual([]);
  });

  it('a build that failed says its own error, not the choice', () => {
    const r = parse(both, 'error: could not compile `mini`', 101, ROOT, 'mini', null, meta(pkg('mini', ['aaa_tool', 'server'])));
    expect(r.findings.map((d) => d.message)).toEqual(['error: could not compile `mini`']);
  });

  it('guard: with no answer from cargo metadata the choice is the one verify had', () => {
    expect(parse(both, '', 0, ROOT, 'mini', null, null).executable).toBe(exeOf(ROOT, 'aaa_tool'));
    expect(parse([artifact('aaa_tool'), artifact('mini')].join('\n'), '', 0, ROOT, 'mini').executable).toBe(exeOf(ROOT, 'mini'));
  });
});

// ── verify full, with a stub cargo ──────────────────────────────────────────

const BUILD_TS = `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: [] } },
  outputDir: 'dist',
});
`;

/** verify full in an app whose cargo is a stub: two bins, the tool printed first; each "binary" records that it ran. */
async function run(defaultRun: string | null): Promise<{ data: VerifyData; exit: number; ran: string[]; calls: string[] }> {
  const root = realpathSync.native(makeStack(tempDir()));
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} }))});\n`);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
  const manifest = path.join(root, 'Cargo.toml');
  const bin = tempDir();
  const log = path.join(bin, 'cargo.log');
  mkdirSync(path.join(root, 'target', 'debug'), { recursive: true });
  for (const name of ['aaa_tool', 'server']) {
    write(exeOf(root, name), `#!/bin/sh\necho ${name} >> '${path.join(root, 'ran.txt')}'\nexit 0\n`);
    chmodSync(exeOf(root, name), 0o755);
  }
  write(path.join(bin, 'metadata.json'), JSON.stringify({ packages: [{ name: 'app', id: 'path+file:///app#0.1.0', manifest_path: manifest, default_run: defaultRun, targets: ['aaa_tool', 'server'].map((name) => ({ name, kind: ['bin'] })) }], workspace_default_members: ['path+file:///app#0.1.0'] }));
  write(path.join(bin, 'build.json'), `${artifact('aaa_tool', manifest, root)}\n${artifact('server', manifest, root)}\n`);
  write(path.join(bin, 'cargo'), `#!/bin/sh\necho "$1" >> '${log}'\nif [ "$1" = metadata ]; then cat '${path.join(bin, 'metadata.json')}'; exit 0; fi\ncat '${path.join(bin, 'build.json')}'\nexit 0\n`);
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
  for (const key of ['FORMA_CLI_NO_EXEC', 'Path', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];
  const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env })) as { exit: number; data: VerifyData };
  const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
  return { data: r.data, exit: r.exit, ran: read(path.join(root, 'ran.txt')), calls: read(log) };
}

describe.skipIf(process.platform === 'win32')('verify full runs the bin cargo would run (BB-061)', () => {
  it('default-run = "server": the server is started, the tool is not', async () => {
    const r = await run('server');
    expect(r.ran).toEqual(['server']);
  }, 60_000);

  it('two bins and no default: nothing is run, VERIFY-002 and a next line that names default-run', async () => {
    const r = await run(null);
    expect(r.ran).toEqual([]);
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-002']);
    expect(r.data.diagnostics[0].message).toContain('aaa_tool');
    expect(r.data.steps.cargo).toBe('failed');
    expect(r.data.next.join('\n')).toContain('default-run');
    expect(r.exit).toBe(2);
    expect(r.calls).toEqual(['build', 'metadata']);
  }, 60_000);
});
