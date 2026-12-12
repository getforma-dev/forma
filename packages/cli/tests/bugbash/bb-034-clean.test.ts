// BB-034, re-review of the round 2 fix (PR #262, blocking 1): a `cargo clean`
// that fails is read, as a failed `cargo build` is.
//
// A target/ that was built in another folder is cleaned before the cargo step
// (`cargo clean --locked -p <crate> ...`). With no Cargo.lock, or one that is
// out of date, cargo refuses that clean in the words it refuses the build
// with; main (a50181fe) answered such an app CLI-011, exit 3, "cargo build
// once, then re-run". The fix of BB-034 made it VERIFY-002, exit 2, with a
// next line that does not help, and with a member crate it removed the whole
// target/ first. The clean's stderr is read with the cargo step's own rules
// (CLI-011, CLI-010, CLI-014), and the whole target is cleaned only when
// cargo says a package name matched nothing.
//
// cargo is a stub on PATH that writes its arguments to a log. Its messages
// are cargo 1.93.1's own, taken from `cargo clean --locked -p app` in an app
// with no Cargo.lock, with a stale one, and with a name it does not know.

import { chmodSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { CODES } from '../../src/core/codes.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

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

const EMBED = `use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "admin/dist/"]
struct Assets;
`;

const HELP = 'help: to generate the lock file without accessing the network, remove the --locked flag and use --offline instead.';
/** What cargo 1.93.1 prints for each refusal, the app's path as `/work/app`. */
const SAYS = {
  noLock: `error: cannot create the lock file /work/app/Cargo.lock because --locked was passed to prevent this\n${HELP}`,
  staleLock: `error: cannot update the lock file /work/app/Cargo.lock because --locked was passed to prevent this\n${HELP}`,
  network: 'error: failed to download from `https://index.crates.io/config.json`\n\nCaused by:\n  [6] Could not resolve host: index.crates.io',
  other: 'error: failed to parse manifest at `/work/app/Cargo.toml`',
} as const;

/** An app whose target/debug/app.d names another folder; `member` adds a workspace member that holds an embed. */
function app(member: boolean): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), `${EMBED}\nfn main() {}\n`);
  if (member) {
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[workspace]\nmembers = ["crates/assets"]\n');
    write(path.join(root, 'crates', 'assets', 'Cargo.toml'), '[package]\nname = "site-assets"\nversion = "0.1.0"\n');
    write(path.join(root, 'crates', 'assets', 'src', 'lib.rs'), EMBED);
  }
  write(path.join(root, 'target', 'debug', 'app.d'), '/somewhere/else/target/debug/app: /somewhere/else/src/main.rs\n');
  return root;
}

interface Ran {
  calls: string[];
  exit: number;
  data: VerifyData;
  /** Whether target/debug/app.d is still there. */
  kept: boolean;
}

/**
 * verify full with a stub cargo: a clean that names a package (`-p`) does
 * `onClean` (a shell line), a clean of everything removes target/, and a
 * build fails with `says`, as real cargo does for the same lock.
 */
async function run(root: string, says: string, onClean = `cat '$MSG' >&2; exit 101`): Promise<Ran> {
  const bin = tempDir();
  const log = path.join(bin, 'cargo.log');
  const msg = path.join(bin, 'says.txt');
  write(msg, `${says}\n`);
  write(
    path.join(bin, 'cargo'),
    `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1" = clean ]; then\n  case " $* " in *" -p "*) ${onClean.replace('$MSG', msg)};; esac\n  rm -rf target\n  exit 0\nfi\ncat '${msg}' >&2\nexit 101\n`,
  );
  chmodSync(path.join(bin, 'cargo'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
  delete env.FORMA_CLI_NO_EXEC;
  delete env.Path;
  delete env.CARGO_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET;
  const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
  const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
  return { calls, exit: r.exit, data: r.data, kept: existsSync(path.join(root, 'target', 'debug', 'app.d')) };
}

const codes = (r: Ran) => r.data.diagnostics.map((d) => d.code);

describe.skipIf(process.platform === 'win32')('verify full reads a cargo clean that failed (BB-034, re-review of #262)', () => {
  for (const member of [false, true]) {
    const clean = member ? 'clean --locked -p app -p site-assets' : 'clean --locked -p app';
    const withMember = member ? ', and a member crate that holds an embed' : '';

    it(`no Cargo.lock${withMember}: CLI-011, exit 3 and its next line, as on main; target/ is left alone`, async () => {
      const r = await run(app(member), SAYS.noLock);
      expect(codes(r)).toEqual(['CLI-011']);
      expect(r.data.diagnostics[0].message).toContain('Cargo.lock is missing, and verify builds with --locked');
      expect(r.exit).toBe(3);
      expect(r.data.next).toEqual([CODES['CLI-011'].next]);
      expect(r.data.steps.cargo).toBe('failed');
      expect(r.calls).toEqual([clean]);
      expect(r.kept).toBe(true);
    }, 60_000);

    it(`a stale Cargo.lock${withMember}: CLI-011, exit 3 and its next line; no clean of everything`, async () => {
      const r = await run(app(member), SAYS.staleLock);
      expect(codes(r)).toEqual(['CLI-011']);
      expect(r.data.diagnostics[0].message).toContain('cannot update the lock file');
      expect(r.exit).toBe(3);
      expect(r.data.next).toEqual([CODES['CLI-011'].next]);
      expect(r.calls).toEqual([clean]);
      expect(r.calls).not.toContain('clean --locked');
      expect(r.kept).toBe(true);
    }, 60_000);
  }

  it('the clean needs the network and has none: CLI-010, exit 3 and its next line', async () => {
    const r = await run(app(true), SAYS.network);
    expect(codes(r)).toEqual(['CLI-010']);
    expect(r.exit).toBe(3);
    expect(r.data.next).toEqual([CODES['CLI-010'].next]);
    expect(r.calls).toEqual(['clean --locked -p app -p site-assets']);
    expect(r.kept).toBe(true);
  }, 60_000);

  it('the clean is stopped by a signal verify did not send: CLI-014, exit 3 and its next line', async () => {
    const r = await run(app(false), SAYS.other, 'kill -9 $$');
    expect(codes(r)).toEqual(['CLI-014']);
    expect(r.data.diagnostics[0].message).toContain('cargo clean was stopped by SIGKILL');
    expect(r.exit).toBe(3);
    expect(r.data.next).toEqual([CODES['CLI-014'].next]);
    expect(r.calls).toEqual(['clean --locked -p app']);
  }, 60_000);

  it('any other failure of the clean stays VERIFY-002 (exit 2), and with a member crate it is no reason to clean everything', async () => {
    const r = await run(app(true), SAYS.other);
    expect(codes(r)).toEqual(['VERIFY-002']);
    expect(r.data.diagnostics[0].message).toContain('cargo clean -p app -p site-assets failed');
    expect(r.exit).toBe(2);
    expect(r.calls).toEqual(['clean --locked -p app -p site-assets']);
    expect(r.kept).toBe(true);
  }, 60_000);

  // FORMA-400 item 4 (BB-034): the VERIFY-002 of a failed clean said only
  // that the clean failed, and its next line was 'cargo clean in the app
  // root, ...', which fails the same way. The message carries cargo's own
  // first error line, and the next line is to fix what cargo reports.
  it("a clean that fails for another reason: the message carries cargo's first error line, and the next line is not another cargo clean", async () => {
    for (const member of [false, true]) {
      const r = await run(app(member), `warning: unused manifest key: package.foo\n${SAYS.other}\n\nCaused by:\n  TOML parse error at line 3, column 1`);
      expect(codes(r)).toEqual(['VERIFY-002']);
      const message = r.data.diagnostics[0].message;
      expect(message).toContain(`cargo clean -p app${member ? ' -p site-assets' : ''} failed`);
      // cargo's line as the renderer shows it: a path outside the app is named by its file only (D66(d)).
      expect(message).toContain(`cargo clean -p app${member ? ' -p site-assets' : ''} failed (error: failed to parse manifest at \`<outside-root>/Cargo.toml\`)`);
      expect(message).not.toContain('unused manifest key');
      expect(message).toContain('target/ was built in another folder (else)');
      expect(r.exit).toBe(2);
      expect(r.data.next).toEqual(['Fix the error cargo reports, then run forma verify full again']);
      expect(r.data.next.join('\n')).not.toMatch(/cargo clean/);
      expect(r.kept).toBe(true);
    }
  }, 60_000);

  it("the clean of the whole target fails for another reason: cargo's line for that clean, the same next line", async () => {
    // -p names a package cargo does not know, so everything is cleaned; that clean fails too.
    const root = app(true);
    const bin = tempDir();
    const log = path.join(bin, 'cargo.log');
    write(
      path.join(bin, 'cargo'),
      `#!/bin/sh\necho "$*" >> '${log}'\ncase " $* " in *" -p "*) echo 'error: package ID specification \`site-assets\` did not match any packages' >&2; exit 101;; esac\necho 'error: could not remove build directory' >&2\nexit 101\n`,
    );
    chmodSync(path.join(bin, 'cargo'), 0o755);
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
    for (const key of ['FORMA_CLI_NO_EXEC', 'Path', 'CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR', 'CARGO_BUILD_TARGET']) delete env[key];
    const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
    expect(readFileSync(log, 'utf8').split('\n').filter(Boolean)).toEqual(['clean --locked -p app -p site-assets', 'clean --locked']);
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-002']);
    expect(r.data.diagnostics[0].message).toContain('cargo clean failed (error: could not remove build directory)');
    expect(r.data.diagnostics[0].message).not.toContain('did not match any packages');
    expect(r.data.next).toEqual(['Fix the error cargo reports, then run forma verify full again']);
    expect(r.exit).toBe(2);
  }, 60_000);

  it('a clean that fails and says nothing: no empty quotation, the same next line', async () => {
    const r = await run(app(false), SAYS.other, 'exit 101');
    expect(codes(r)).toEqual(['VERIFY-002']);
    expect(r.data.diagnostics[0].message).toContain('cargo clean -p app failed');
    expect(r.data.diagnostics[0].message).not.toMatch(/\(\)|\(cargo clean failed\)/);
    expect(r.data.next).toEqual(['Fix the error cargo reports, then run forma verify full again']);
  }, 60_000);

  it('control: cargo says a package name matched nothing: the whole target is cleaned, then the build runs', async () => {
    const r = await run(app(true), SAYS.noLock, 'echo "error: package ID specification \\`site-assets\\` did not match any packages" >&2; exit 101');
    expect(r.calls).toEqual(['clean --locked -p app -p site-assets', 'clean --locked', 'build --locked --message-format=json']);
    expect(r.kept).toBe(false);
  }, 60_000);
});
