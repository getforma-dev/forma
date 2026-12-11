// BB-186 (bug bash round 7, D.2): with a Rust target the app's cargo config
// asks for and this machine has not installed, verify full gave E0463 code
// errors in a dependency's lib.rs, exit 2, and no `rustup target add` line.
// rustc says what is missing in a note under its error.

import { chmodSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';
import { write } from '../fixtures.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const ROOT = path.resolve('/work/app');
const NOT_COMPILED = 'error: could not compile `serde` (lib) due to 1 previous error';
const TARGET = 'x86_64-unknown-linux-musl';

/** rustc's error as cargo's JSON gives it, as rustc 1.93 prints a missing target. */
const rustc = (text: string, code: string | null, file: string | null, notes: string[] = []): string =>
  JSON.stringify({
    reason: 'compiler-message',
    message: {
      level: 'error',
      message: text,
      code: code ? { code } : null,
      spans: file ? [{ file_name: file, line_start: 1, column_start: 1, is_primary: true }] : [],
      children: notes.map((message) => ({ level: 'note', message, code: null, spans: [], children: [] })),
      rendered: `error: ${text}\n`,
    },
  });
const MISSING = (file: string) => rustc("can't find crate for `core`", 'E0463', file, [`the \`${TARGET}\` target may not be installed`, `consider downloading the target with \`rustup target add ${TARGET}\``]);

describe('BB-186: a Rust target that is not installed is the machine', () => {
  it('CLI-003 with the note, next rustup target add, the copies left out', () => {
    const r = parseCargo([MISSING('/registry/serde/src/lib.rs'), MISSING('/registry/itoa/src/lib.rs'), MISSING('src/main.rs')].join('\n'), NOT_COMPILED, 101, ROOT);
    expect(r.environment).toMatchObject({ code: 'CLI-003', next: `rustup target add ${TARGET}` });
    expect(r.environment!.message).toContain(TARGET);
    expect(r.findings).toEqual([]);
  });

  it("an error in the app's own code beside it stays", () => {
    const r = parseCargo([MISSING('/registry/serde/src/lib.rs'), rustc('mismatched types', 'E0308', 'src/main.rs')].join('\n'), NOT_COMPILED, 101, ROOT);
    expect(r.environment).toMatchObject({ code: 'CLI-003' });
    expect(r.findings.map((d) => d.message)).toEqual(['E0308 mismatched types']);
  });

  it('control: E0463 alone, which a missing crate gives, is the code', () => {
    const r = parseCargo(rustc("can't find crate for `serde`", 'E0463', 'src/main.rs'), NOT_COMPILED, 101, ROOT);
    expect(r.environment).toBeNull();
    expect(r.findings.map((d) => d.code)).toEqual(['VERIFY-002']);
  });

  it.skipIf(process.platform === 'win32')('verify full: CLI-003, exit 3', async () => {
    const bin = stubCargo(`cat <<'X'\n${MISSING('/registry/serde/src/lib.rs')}\nX\necho '${NOT_COMPILED.replace(/`/g, '')}' >&2\nexit 101`);
    // rustup's line is given only where rustup is on cargo's PATH (BB-187).
    write(path.join(bin, 'rustup'), '#!/bin/sh\nexit 0\n');
    chmodSync(path.join(bin, 'rustup'), 0o755);
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', bin);
    expect(r.data.diagnostics.map((d) => [d.layer, d.code])).toEqual([['rust', 'CLI-003']]);
    expect(r.data.next).toEqual([`rustup target add ${TARGET}`]);
    expect(r.exit).toBe(3);
  }, 60_000);
});
