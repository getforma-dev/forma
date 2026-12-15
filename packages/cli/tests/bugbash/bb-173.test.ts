import { chmodSync } from 'node:fs';
// BB-173 (bug bash round 6, D.5): a Rust older than the app needs stopped
// cargo before it compiled, and verify said VERIFY-002 "The Rust build
// failed", exit 2, "Fix the error the message names": to weaken a correct
// Cargo.toml. It is CLI-003, exit 3, as a toolchain that is not installed is.

import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { parseCargo, parseCleanFailure } from '../../src/core/cargo.js';
import { tempDir, write } from '../fixtures.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const manifest = (...causes: string[]) => `error: failed to parse manifest at \`/x/Cargo.toml\`\n\n${causes.map((c) => `Caused by:\n  ${c}\n`).join('\n')}`;

// cargo's own words, as cargo 1.71.0 and 1.85.0 print them.
const TOO_OLD: ReadonlyArray<[what: string, stderr: string, said: string]> = [
  ['rustc', 'error: rustc 1.85.0 is not supported by the following package:\n  app@0.1.0 requires rustc 1.95\n\n', 'app@0.1.0 requires rustc 1.95'],
  ['rustc, of several', 'error: rustc 1.85.0 is not supported by the following packages:\n  a@0.1.0 requires rustc 1.95\n  b@0.1.0 requires rustc 1.93\n', 'a@0.1.0 requires rustc 1.95'],
  ["rustc, in an older cargo's words", 'error: package `app v0.1.0 (/x)` cannot be built because it requires rustc 1.80 or newer, while the currently active rustc version is 1.71.0\n\n', 'requires rustc 1.80 or newer'],
  ['the resolver', manifest('`resolver` setting `3` is not valid, valid options are "1" or "2"'), '`resolver` setting `3` is not valid'],
  ['the lock file', 'error: failed to parse lock file at: /x/Cargo.lock\n\nCaused by:\n  lock file version `4` was found, but this version of Cargo does not understand this lock file, perhaps Cargo needs to be updated?\n', 'lock file version `4`'],
  ['the edition', manifest('failed to parse the `edition` key', 'this version of Cargo is older than the `2024` edition, and only supports `2015`, `2018`, and `2021` editions.'), 'older than the `2024` edition'],
  // cargo says "failed to download" of it, which is no error of the network.
  ["a crate's edition", `error: failed to download \`x v1.0.0\`\n\nCaused by:\n  unable to get packages from source\n\nCaused by:\n  failed to parse manifest at \`/r/x-1.0.0/Cargo.toml\`\n\nCaused by:\n  feature \`edition2024\` is required\n\n  The package requires the Cargo feature called \`edition2024\`, but that feature is not stabilized in this version of Cargo (1.71.0).\n`, 'feature `edition2024` is required'],
];

describe('BB-173: a Rust older than the app needs is the environment', () => {
  for (const [what, stderr, said] of TOO_OLD) {
    it(`${what}: CLI-003 with cargo's words, next rustup update stable`, () => {
      for (const environment of [parseCargo('', stderr, 101, tempDir()).environment, parseCleanFailure(stderr, tempDir()).environment]) {
        expect(environment).toMatchObject({ code: 'CLI-003', next: 'rustup update stable' });
        expect(environment!.message).toMatch(/^this Rust is older than the app asks for: /);
        expect(environment!.message).toContain(said);
      }
      expect(parseCargo('', stderr, 101, tempDir()).findings).toEqual([]);
    });
  }

  const app = (files: Record<string, string>): string => {
    const root = tempDir();
    for (const [name, text] of Object.entries(files)) write(path.join(root, name), text);
    return root;
  };
  const environment = (root: string) => parseCargo('', TOO_OLD[3][1], 101, root).environment!;

  it("names Cargo.toml's rust-version when it has one", () => {
    for (const toml of ['[package]\nname = "app"\nrust-version = "1.85"\n', '[package]\nname = "app"\nrust-version.workspace = true\n[workspace.package]\nrust-version = "1.85"\n']) {
      expect(environment(app({ 'Cargo.toml': toml })).message).toMatch(/^this Rust is older than the app asks for \(rust-version 1\.85 in Cargo\.toml\): /);
    }
    expect(environment(app({ 'Cargo.toml': '[package]\nname = "app"\nrust-version = 1.85\n' })).message).toMatch(/^this Rust is older than the app asks for: /);
  });

  it('a rust-toolchain file that pins a version: raise its channel', () => {
    for (const [name, text] of [
      ['rust-toolchain.toml', '[toolchain]\nchannel = "1.71.0"\ncomponents = ["clippy"]\n'],
      ['rust-toolchain', '1.71.0\n'],
      ['rust-toolchain', '[toolchain]\nchannel = "1.71.0"\n'],
    ]) {
      expect(environment(app({ [name]: text })).next).toBe(`Raise the channel in ${name} (it pins 1.71.0), then run forma verify full again`);
    }
  });

  it('a rust-toolchain file above the app: rustup reads it too', () => {
    const root = path.join(app({ 'rust-toolchain.toml': '[toolchain]\nchannel = "1.71.0"\n', 'apps/web/Cargo.toml': '' }), 'apps', 'web');
    expect(environment(root).next).toBe('Raise the channel in the rust-toolchain.toml above the app (it pins 1.71.0), then run forma verify full again');
  });

  it('a rust-toolchain file that pins none: rustup update stable', () => {
    for (const text of ['[toolchain]\nchannel = "stable"\n', '[toolchain]\ncomponents = ["clippy"]\n', '[toolchain\n']) {
      expect(environment(app({ 'rust-toolchain.toml': text })).next).toBe('rustup update stable');
    }
  });

  it("a fault in the app's own file, and the same words in a build script's output, are not it", () => {
    for (const stderr of [
      manifest('`resolver` setting `9` is not valid, valid options are "1", "2" or "3"'),
      manifest('failed to parse the `edition` key', 'this version of Cargo is older than the `2042` edition, and only supports `2015`, `2018`, `2021`, and `2024` editions.'),
      "error: failed to run custom build command for `app v0.1.0`\n\nCaused by:\n  process didn't exit successfully: `/x/build-script-build` (exit status: 101)\n  --- stderr\n  error: rustc 1.85.0 is not supported by the following package:\n    x@0.1.0 requires rustc 1.95\n",
    ]) {
      const r = parseCargo('', stderr, 101, tempDir());
      expect(r.environment).toBeNull();
      expect(r.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
    }
  });

  it.skipIf(process.platform === 'win32')('verify full: CLI-003, exit 3', async () => {
    const bin = stubCargo(`cat >&2 <<'X'\n${TOO_OLD[3][1]}\nX\nexit 101`);
    write(path.join(bin, 'rustup'), '#!/bin/sh\nexit 0\n');
    chmodSync(path.join(bin, 'rustup'), 0o755);
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', bin);
    expect(r.data.diagnostics.map((d) => [d.layer, d.code])).toEqual([['rust', 'CLI-003']]);
    expect(r.data.next).toEqual(['rustup update stable']);
    expect(r.data.steps).toEqual({ build: 'ok', dist: 'ok', cargo: 'failed' });
    expect(r.exit).toBe(3);
  }, 60_000);
});
