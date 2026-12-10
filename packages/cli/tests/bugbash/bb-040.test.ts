// BB-040 (bug bash round 2, T1.9): a UTF-16 server log is read, not answered
// with "no findings". Windows PowerShell 5.1 writes `cargo run 2> server.log`
// as UTF-16 LE with a byte order mark and CRLF; forma decoded the bytes as
// UTF-8 only, matched nothing in the NUL-interleaved text, and said ok:true,
// total 0, exit 0 with the log layer listed as run.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import * as C from '../verify-corpus.js';

interface Answer {
  ok: boolean;
  total: number;
  info: string[];
  layers: Record<string, string>;
  diagnostics: Array<{ code: string; file: string; line: number; prop_path?: string; message: string }>;
}

async function check(log: Buffer): Promise<{ exit: number; body: Answer }> {
  const root = makeCheckApp(tempDir());
  writeFileSync(path.join(root, 'server.log'), log);
  let out = '';
  const exit = await run(['check', '--no-types', '--log', 'server.log', '--json'], {
    cwd: root,
    env: {},
    reexec: false,
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: () => true },
  });
  return { exit, body: JSON.parse(out) as Answer };
}

const LE = (text: string) => Buffer.from(text, 'utf16le');
const BE = (text: string) => Buffer.from(text, 'utf16le').swap16();
const BOM_LE = Buffer.from([0xff, 0xfe]);
const BOM_BE = Buffer.from([0xfe, 0xff]);
/** What PowerShell 5.1 writes: CRLF line ends. */
const LOG = `${C.BIND_101_LABEL}\r\n`;

describe('check --log: a UTF-16 log (BB-040)', () => {
  const forms: Array<[string, Buffer]> = [
    ['UTF-16 LE with a byte order mark', Buffer.concat([BOM_LE, LE(LOG)])],
    ['UTF-16 LE without a byte order mark', LE(LOG)],
    ['UTF-16 BE with a byte order mark', Buffer.concat([BOM_BE, BE(LOG)])],
  ];
  for (const [name, bytes] of forms) {
    it(`${name} gives the BIND-101 finding, exit 2, never a clean answer`, async () => {
      const utf8 = await check(Buffer.from(LOG, 'utf8'));
      const r = await check(bytes);
      expect({ ok: r.body.ok, total: r.body.total }).not.toEqual({ ok: true, total: 0 });
      expect(r.exit).toBe(2);
      expect(r.body.diagnostics).toEqual(utf8.body.diagnostics);
      expect(r.body.diagnostics[0]).toMatchObject({ code: 'BIND-101', file: 'admin/src/home/app.tsx', line: 4, prop_path: 'label' });
    });
  }
});
