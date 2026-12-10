// BB-040 (bug bash round 2, T1.9): a UTF-16 server log is read, not answered
// with "no findings". Windows PowerShell 5.1 writes `cargo run 2> server.log`
// as UTF-16 LE with a byte order mark and CRLF; forma decoded the bytes as
// UTF-8 only, matched nothing in the NUL-interleaved text, and said ok:true,
// total 0, exit 0 with the log layer listed as run.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
import { LOG_MAX_BYTES, LOG_TEXT_NEXT, logEncoding, readLog } from '../../src/core/log-input.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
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

// The class (the triage's audit): every way the log's bytes are decoded (a
// file, stdin, the MCP door share one decoder), and every answer that would
// say "ran, no findings" over bytes no pattern could read.
describe('check --log: decoding, the rest of the class (BB-040)', () => {
  /** readLog on bytes from stdin: the decoder alone, without an app. */
  const read = (bytes: Buffer, max?: number) => readLog({ log: '-', cwd: '/', root: '/', stdin: () => Readable.from([bytes]) }, max);

  it('names the encoding by a byte order mark, or by where the NUL bytes are', () => {
    expect(logEncoding(Buffer.concat([BOM_LE, LE(LOG)]))).toBe('utf-16le');
    expect(logEncoding(Buffer.concat([BOM_BE, BE(LOG)]))).toBe('utf-16be');
    expect(logEncoding(LE(LOG))).toBe('utf-16le');
    expect(logEncoding(BE(LOG))).toBe('utf-16be');
    expect(logEncoding(BOM_LE)).toBe('utf-16le');
    expect(logEncoding(LE('A'))).toBe('utf-16le');
    // UTF-8, with or without its own mark, empty, one byte, or invalid in the middle.
    expect(logEncoding(Buffer.from(LOG, 'utf8'))).toBe('utf-8');
    expect(logEncoding(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(LOG, 'utf8')]))).toBe('utf-8');
    expect(logEncoding(Buffer.alloc(0))).toBe('utf-8');
    expect(logEncoding(Buffer.from('A'))).toBe('utf-8');
    expect(logEncoding(Buffer.concat([Buffer.from('BIND-101 la'), BOM_LE, Buffer.from('bel\n')]))).toBe('utf-8');
    // A stray NUL, or a hole of them, is not a UTF-16 pattern.
    expect(logEncoding(Buffer.from(`one\0two\n${C.BIND_101_LABEL}\n`))).toBe('utf-8');
    expect(logEncoding(Buffer.concat([Buffer.alloc(512), Buffer.from(`${C.BIND_101_LABEL}\n`)]))).toBe('utf-8');
  });

  it('says how the log was read, and says nothing new for UTF-8', async () => {
    expect((await check(Buffer.concat([BOM_LE, LE(LOG)]))).body.info).toContain('log: read as UTF-16 LE text');
    expect((await check(LE(LOG))).body.info).toContain('log: read as UTF-16 LE text');
    expect((await check(Buffer.concat([BOM_BE, BE(LOG)]))).body.info).toContain('log: read as UTF-16 BE text');
    const utf8 = await check(Buffer.from(LOG, 'utf8'));
    expect(utf8.body.info.filter((line) => line.startsWith('log'))).toEqual([]);
  });

  it('UTF-16 BE without a byte order mark gives the finding too', async () => {
    const r = await check(BE(LOG));
    expect([r.exit, r.body.total, r.body.diagnostics[0].code]).toEqual([2, 1, 'BIND-101']);
  });

  it('stdin and the MCP check tool read the same UTF-16 log', async () => {
    const bytes = Buffer.concat([BOM_LE, LE(LOG)]);
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), bytes);
    let out = '';
    const exit = await run(['check', '--no-types', '--log', '-', '--json'], {
      cwd: root,
      env: {},
      reexec: false,
      stdout: { write: (s: string) => (out += s) },
      stderr: { write: () => true },
      stdin: Readable.from([bytes]),
    });
    const piped = JSON.parse(out) as Answer;
    expect([exit, piped.total, piped.diagnostics[0].code]).toEqual([2, 1, 'BIND-101']);
    const client = await connect(root);
    const sc = (await call(client, 'check', { log: 'server.log', noTypes: true })).structuredContent as unknown as Answer;
    expect(sc.diagnostics).toEqual(piped.diagnostics);
    expect(sc.info).toContain('log: read as UTF-16 LE text');
  });

  it('keeps non-ASCII text and a character outside the BMP', async () => {
    const line = 'BIND-101 route /caf\u00e9 props \u540d\u524d: \u{1F600} is not a field';
    for (const bytes of [Buffer.concat([BOM_LE, LE(`${line}\r\n`)]), Buffer.concat([BOM_BE, BE(`${line}\r\n`)])]) {
      const r = await read(bytes);
      expect(r.text).toBe(`${line}\r\n`);
      expect(r.info).toHaveLength(1);
    }
  });

  it('cuts a long UTF-16 log at its last whole line, on a code unit, and says so', async () => {
    const line = LE(`${C.BIND_101_LABEL}\r\n`);
    // An odd cap: the cut would fall inside a code unit.
    const max = line.length * 3 + 7;
    const r = await read(Buffer.concat([BOM_LE, ...Array.from({ length: 10 }, () => line)]), max);
    expect(r.text).toBe(`${C.BIND_101_LABEL}\r\n`.repeat(3));
    expect(r.info[0]).toBe(`log cut at 1 MiB: read the first ${2 + line.length * 3} of more than ${max} bytes, to the last whole line; the rest was not read`);
    expect(r.info).toEqual([r.info[0], 'log: read as UTF-16 LE text']);
    // A real 2 MiB file, big endian.
    const root = makeCheckApp(tempDir());
    const be = BE(`${C.BIND_101_LABEL}\n`);
    writeFileSync(path.join(root, 'server.log'), Buffer.concat([BOM_BE, ...Array.from({ length: Math.ceil((2 * LOG_MAX_BYTES) / be.length) }, () => be)]));
    const big = await readLog({ log: 'server.log', cwd: root, root });
    expect(big.info[0]).toMatch(/^log cut at 1 MiB: read the first \d+ of \d+ bytes, to the last whole line; the rest was not read$/);
    expect(big.text.endsWith(`${C.BIND_101_LABEL}\n`)).toBe(true);
    expect(big.info).not.toContain('log: invalid UTF-16 was replaced with U+FFFD');
  });

  it('a cut with no line break ends on a whole character, never half a surrogate pair', async () => {
    const text = `BIND-101 ${'x'.repeat(20)}\u{1F600}`;
    const bytes = LE(text);
    // The cap falls between the two halves of the pair.
    const r = await read(Buffer.concat([bytes, LE('tail')]), bytes.length - 2);
    expect(r.text).toBe(`BIND-101 ${'x'.repeat(20)}`);
    expect(r.info).toEqual([expect.stringContaining('to the last whole character'), 'log: read as UTF-16 LE text']);
  });

  it('invalid UTF-16 (a lone surrogate, an odd last byte) is replaced, and an info line says so', async () => {
    const lone = await read(Buffer.concat([BOM_LE, LE('BIND-101 route / props a'), Buffer.from([0x00, 0xd8]), LE('b: x\n')]));
    expect(lone.text).toBe('BIND-101 route / props a\ufffdb: x\n');
    expect(lone.info).toEqual(['log: read as UTF-16 LE text', 'log: invalid UTF-16 was replaced with U+FFFD']);
    const odd = await read(Buffer.concat([BOM_LE, LE('BIND-101 route / props a: x\n'), Buffer.from([0x41])]));
    expect(odd.text).toBe('BIND-101 route / props a: x\n\ufffd');
    expect(odd.info).toContain('log: invalid UTF-16 was replaced with U+FFFD');
  });

  it('refuses bytes with NUL that are no text forma reads and name no code: never "no findings"', async () => {
    const utf32 = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x00]), ...Array.from(LOG, (ch) => Buffer.from([ch.charCodeAt(0), 0, 0, 0]))]);
    // UTF-16 text that is mostly not ASCII, without a byte order mark: the test cannot know it.
    const cyrillic = LE(`${'\u043e\u0448\u0438\u0431\u043a\u0430'.repeat(40)} ${C.BIND_101_LABEL.slice(0, 8)}\n`);
    const binary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 1, 2, 3, 0, 0x99, 0, 0, 0xff, 0]);
    for (const [name, bytes] of [['UTF-32', utf32], ['UTF-16 without a mark, mostly not ASCII', cyrillic], ['binary', binary]] as const) {
      const err = await read(bytes).catch((e: unknown) => e);
      expect(err, name).toBeInstanceOf(UsageError);
      expect((err as UsageError).message).toBe('the log holds NUL bytes and names no Forma code: it is not text forma can read (UTF-8 or UTF-16)');
      expect((err as UsageError).next).toEqual([LOG_TEXT_NEXT]);
    }
    const r = await check(binary);
    expect(r.exit).toBe(2);
    expect(r.body as unknown).toMatchObject({ ok: false, code: null, kind: 'usage', next: [LOG_TEXT_NEXT] });
  });

  it('a UTF-8 log with a hole of NUL bytes still gives its findings, with an info line', async () => {
    const r = await check(Buffer.concat([Buffer.alloc(512), Buffer.from(`\n${C.BIND_101_LABEL}\n`)]));
    expect([r.exit, r.body.total, r.body.diagnostics[0].code]).toEqual([2, 1, 'BIND-101']);
    expect(r.body.info).toContain('log: it holds NUL bytes, which are not text; a line with one may give no finding');
  });
});
