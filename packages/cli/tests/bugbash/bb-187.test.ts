// BB-187 (bug bash round 7, D.3): with no rustup on the PATH cargo ran with
// (a toolchain's own bin folder, a distribution's cargo), verify full still
// gave next lines that only rustup can follow: `rustup target add X`, or
// raising the channel in a rust-toolchain file, which only rustup reads.

import { chmodSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const TARGET = 'x86_64-unknown-linux-musl';
const NOT_COMPILED = 'error: could not compile serde (lib) due to 1 previous error';
const MISSING = JSON.stringify({
  reason: 'compiler-message',
  message: {
    level: 'error',
    message: "can't find crate for `core`",
    code: { code: 'E0463' },
    spans: [{ file_name: '/registry/serde/src/lib.rs', line_start: 1, column_start: 1, is_primary: true }],
    children: [{ level: 'note', message: `the \`${TARGET}\` target may not be installed`, code: null, spans: [], children: [] }],
    rendered: "error: can't find crate for `core`\n",
  },
});
const TOO_OLD = 'error: rustc 1.71.0 is not supported by the following package:\n  app@0.1.0 requires rustc 1.85\n';

/** The stub cargo's folder, with a rustup beside it when `rustup` is set. */
const cargo = (sh: string, rustup: boolean): string => {
  const bin = stubCargo(sh);
  if (rustup) {
    write(path.join(bin, 'rustup'), '#!/bin/sh\nexit 0\n');
    chmodSync(path.join(bin, 'rustup'), 0o755);
  }
  return bin;
};
const targetMissing = (rustup: boolean) => cargo(`cat <<'X'\n${MISSING}\nX\necho '${NOT_COMPILED}' >&2\nexit 101`, rustup);
const tooOld = (rustup: boolean) => cargo(`cat >&2 <<'X'\n${TOO_OLD}\nX\nexit 101`, rustup);
const pinnedApp = (): string => {
  const root = stackApp(WRITES_MANIFEST());
  write(path.join(root, 'rust-toolchain.toml'), '[toolchain]\nchannel = "1.71"\n');
  return root;
};

// verify's PATH is the stub's folder, node's, /usr/bin and /bin: a rustup in one of the last three is this machine's.
const POSIX = process.platform !== 'win32';
const NO_RUSTUP = POSIX && ![path.dirname(process.execPath), '/usr/bin', '/bin'].some((dir) => existsSync(path.join(dir, 'rustup')));

describe('BB-187: a next line of rustup only where rustup is', () => {
  it.skipIf(!NO_RUSTUP)('a target that is not installed, no rustup: install Rust with rustup, naming the target', async () => {
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', targetMissing(false));
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-003']);
    expect(r.data.next).toHaveLength(1);
    expect(r.data.next[0]).not.toMatch(/^rustup\b/);
    expect(r.data.next[0]).toContain('Install Rust');
    expect(r.data.next[0]).toContain(TARGET);
    expect(r.exit).toBe(3);
  }, 60_000);

  it.skipIf(!POSIX)('control: with rustup on the PATH, rustup target add', async () => {
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', targetMissing(true));
    expect(r.data.next).toEqual([`rustup target add ${TARGET}`]);
  }, 60_000);

  it.skipIf(!NO_RUSTUP)('an unpinned compiler that is too old and no rustup: an actionable install', async () => {
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', tooOld(false));
    expect(r.data.next).toEqual([expect.stringContaining('Install Rust with rustup')]);
  }, 60_000);

  it.skipIf(!NO_RUSTUP)('a channel pinned in rust-toolchain.toml, no rustup: install Rust with rustup', async () => {
    const r = await verify(pinnedApp(), 'full', tooOld(false));
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-003']);
    expect(r.data.next).toHaveLength(1);
    expect(r.data.next[0]).not.toContain('rust-toolchain.toml');
    expect(r.data.next[0]).toContain('Install Rust');
    expect(r.exit).toBe(3);
  }, 60_000);

  it.skipIf(!POSIX)('control: with rustup on the PATH, the pin is raised', async () => {
    const r = await verify(pinnedApp(), 'full', tooOld(true));
    expect(r.data.next).toHaveLength(1);
    expect(r.data.next[0]).toContain('rust-toolchain.toml');
  }, 60_000);
});
