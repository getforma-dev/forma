// BB-076 (bug bash round 3, T2.6; D68(f), D69(b)): a log written in more than
// one text encoding is never answered "no findings". Windows PowerShell 5.1's
// `2>>` appends UTF-16 LE to a UTF-8 file, and cmd's `2>>` appends UTF-8 to a
// UTF-16 one. forma picks one encoding for the whole log from its first
// bytes, so the other part decodes to text no pattern matches: a log that
// holds a BIND-101 line gave ok:true, total 0, exit 0, and whether it did
// depended on the byte parity of the part before it.
// The rule (D69(b)): the log is decoded as before, one encoding for the whole
// file, and every finding that gives is kept. Only when it gives none, and
// the log has a byte order mark or NUL bytes, the bytes are searched for a
// server code in five readings (UTF-8; UTF-16 LE and BE, each from an even
// and from an odd byte). A code the decoded text does not show where the
// parser reads one (a line's start, after a space or a colon, inside a
// tracing line) makes the log a mix, and it is refused by name.
// One kind of log is known to be one encoding's: UTF-16 whose every
// character is U+0001 to U+00FF (a NUL byte in every second place, first
// byte to last). In it a code the text itself spells beside its own
// characters (`code=BIND-101`, `DOWNLOAD-2025`) is no mix, and the log is
// answered as its UTF-8 is: no findings.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
import { parseServerLog } from '../../src/core/bind-parse.js';
import { LOG_TEXT_NEXT, readLog } from '../../src/core/log-input.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import { call, connect, textOf } from '../mcp-client.js';
import * as C from '../verify-corpus.js';

interface Answer {
  ok: boolean;
  total: number;
  info: string[];
  kind?: string;
  message?: string;
  next?: string[];
  diagnostics: Array<{ code: string; file: string; line: number; route?: string; prop_path?: string; message: string }>;
}

async function check(log: Buffer, stdin = false): Promise<{ exit: number; body: Answer }> {
  const root = makeCheckApp(tempDir());
  writeFileSync(path.join(root, 'server.log'), log);
  let out = '';
  const exit = await run(['check', '--no-types', '--log', stdin ? '-' : 'server.log', '--json'], {
    cwd: root,
    env: {},
    reexec: false,
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: () => true },
    ...(stdin ? { stdin: Readable.from([log]) } : {}),
  });
  return { exit, body: JSON.parse(out) as Answer };
}

/** readLog on bytes from stdin: the input rules alone, without an app. */
const read = (bytes: Buffer, max?: number) => readLog({ log: '-', cwd: '/', root: '/', stdin: () => Readable.from([bytes]) }, max);

const mixed = (name: string) => `the log ${name} mixes text encodings; save it as UTF-8 and run it again`;
const NOT_TEXT = 'the log holds NUL bytes and names no Forma code: it is not text forma can read (UTF-8 or UTF-16)';
const REFUSED = 'refused: a mix';
const CLEAN = 'no findings, exit 0';

/** What the check said, in one line: its findings' codes and the exit, the refusal of a mix, another refusal's message, or a clean answer. */
function said(r: { exit: number; body: Answer }): string {
  if (r.body.kind === 'usage') return r.exit === 2 && r.body.message === mixed('server.log') ? REFUSED : `refused: ${r.body.message}`;
  if (r.body.diagnostics.length === 0) return `no findings, exit ${r.exit}`;
  return `${r.body.diagnostics.map((d) => d.code).join(' ')}, exit ${r.exit}`;
}

const U8 = (text: string) => Buffer.from(text, 'utf8');
const LE = (text: string) => Buffer.from(text, 'utf16le');
const BE = (text: string) => Buffer.from(text, 'utf16le').swap16();
const BOM_LE = Buffer.from([0xff, 0xfe]);
const BOM_BE = Buffer.from([0xfe, 0xff]);
const BIND = C.BIND_101_LABEL;
/** A coded line in no fixed form: only the coded fallback reads it, at the line's start or after a space or a colon. */
const MAN = 'MANIFEST-101 bad manifest';
const WIDE = 'BIND-101 route /café props 名前: 不是字段';
/** A tracing line of a quiet level that quotes a refusal: no finding (BB-075). */
const QUIET = `2026-12-10T04:00:00.000000Z  INFO forma_server::pages: ${BIND}`;

/** A UTF-8 head of 27 bytes, then the line as PowerShell 5.1's `2>>` appends it: byte parity made the answer. */
const U8_ODD_THEN_U16 = Buffer.concat([U8('starting up the server now\n'), LE(`${BIND}\r\n`)]);
const U8_EVEN_THEN_U16 = Buffer.concat([U8('starting up the server now!\n'), LE(`${BIND}\r\n`)]);
/** PowerShell 5.1's `2>` (a mark, UTF-16 LE, CRLF), then cmd's `2>>` (UTF-8). */
const U16_THEN_U8 = Buffer.concat([BOM_LE, LE('server starting\r\nlistening soon\r\n'), U8(`${BIND}\n`)]);

/** A seeded generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('check --log: a log in two text encodings (BB-076)', () => {
  it('UTF-8 (an even number of bytes), then UTF-16 LE: the BIND-101 line is the finding a UTF-8 log gives', async () => {
    const utf8 = await check(U8(`${BIND}\n`));
    expect([utf8.exit, utf8.body.total]).toEqual([2, 1]);
    const r = await check(U8_EVEN_THEN_U16);
    expect(r.exit).toBe(2);
    expect(r.body.diagnostics).toEqual(utf8.body.diagnostics);
    expect(r.body.diagnostics[0]).toMatchObject({ code: 'BIND-101', file: 'admin/src/home/app.tsx', line: 4, prop_path: 'label' });
  });

  const HIDDEN: Array<[string, Buffer]> = [
    ['UTF-8 (an odd number of bytes), then UTF-16 LE', U8_ODD_THEN_U16],
    ['UTF-16 LE with a byte order mark, then UTF-8', U16_THEN_U8],
  ];
  it.each(HIDDEN)('%s: the log is refused by name, exit 2, never a clean answer', async (_name, bytes) => {
    const r = await check(bytes);
    expect({ ok: r.body.ok, total: r.body.total }).not.toEqual({ ok: true, total: 0 });
    expect(r.exit).toBe(2);
    expect(r.body as unknown).toMatchObject({ ok: false, code: null, kind: 'usage', message: mixed('server.log'), next: [LOG_TEXT_NEXT] });
  });

  it('the byte parity of the part before the UTF-16 line never makes a clean answer', async () => {
    for (const head of ['starting up the server now\n', 'starting up the server now!\n', 'starting up the server now', 'starting up the server now!', 'a\n', 'ab\n', '']) {
      for (const line of [BIND, MAN, 'BIND-102: count is not a number']) {
        const r = await check(Buffer.concat([U8(head), LE(`${line}\r\n`)]));
        expect(said(r), JSON.stringify([head, line])).toMatch(/^(?:refused: a mix|(?:BIND|MANIFEST)-10\d, exit 2)$/);
      }
    }
  });
});

// The inputs of the third review (pull request 269): each is a finding or the
// refusal of a mix, never "no findings".
describe('check --log: the mixes the reviews found (BB-076)', () => {
  const REVIEW: Array<[string, Buffer, string]> = [
    ['x1: a mark, UTF-16 LE, 28 bytes of UTF-8, a coded UTF-16 LE line', Buffer.concat([BOM_LE, LE('ok\r\n'), U8('starting up the server now\r\n'), LE(`${MAN}\r\n`)]), REFUSED],
    ['x2: the same with 27 bytes of UTF-8', Buffer.concat([BOM_LE, LE('ok\r\n'), U8('starting up the server now\n'), LE(`${MAN}\r\n`)]), REFUSED],
    [
      'x3: a mark, UTF-16 LE, 16 bytes of UTF-8, a UTF-16 LE line with a code and a colon',
      Buffer.concat([BOM_LE, LE('server starting\r\nlistening soon\r\n'), U8('listening soon!\n'), LE('BIND-102: count is not a number\r\n')]),
      REFUSED,
    ],
    ['x4: 26 bytes of UTF-8 with no line break, then a coded UTF-16 LE line', Buffer.concat([U8('starting up the server now'), LE(`${MAN}\r\n`)]), REFUSED],
    ['x5: the same with 27 bytes of UTF-8', Buffer.concat([U8('starting up the server now!'), LE(`${MAN}\r\n`)]), REFUSED],
    ['x6: UTF-16 LE with no mark, a first line of Gurmukhi, LF', LE(`ਸਰਵਰ\n${WIDE}\n`), 'BIND-101, exit 2'],
    ['x7: 28 bytes of UTF-8, then UTF-16 LE lines, the first starts with U+4E0A', Buffer.concat([U8('starting up the server now!\n'), LE(`上传失败\r\n${WIDE}\r\n`)]), 'BIND-101, exit 2'],
    ['x7 with 27 bytes of UTF-8', Buffer.concat([U8('starting up the server now\n'), LE(`上传失败\r\n${WIDE}\r\n`)]), 'BIND-101, exit 2'],
    ['x8: UTF-16 LE with no mark and no character below U+0100, then a coded UTF-8 line', Buffer.concat([LE('サーバー起動\r\n'), U8(`${MAN}\r\n`)]), REFUSED],
    ['the same shape as x8 with a wide BIND line after 27 bytes of UTF-8', Buffer.concat([U8('starting up the server now\n'), LE(`サーバー起動\r\n${WIDE}\r\n`)]), 'BIND-101, exit 2'],
  ];
  it.each(REVIEW)('%s', async (_name, bytes, want) => {
    const r = await check(bytes);
    expect(said(r)).not.toMatch(/^no findings/);
    expect(said(r)).toBe(want);
  });

  it('x6 and x7: the finding keeps its route, its prop and its message, as the whole file decodes', async () => {
    for (const bytes of [LE(`ਸਰਵਰ\n${WIDE}\n`), Buffer.concat([U8('starting up the server now!\n'), LE(`上传失败\r\n${WIDE}\r\n`)])]) {
      const c = await check(bytes);
      expect(c.body.diagnostics).toMatchObject([{ code: 'BIND-101', route: '/café', prop_path: '名前', message: '不是字段' }]);
      expect(c.body.info).toContain('log: read as UTF-16 LE text');
    }
  });

  // The mixes of the first two fixes: every order and pair of encodings.
  const cyrillic = LE(`${'ошибка'.repeat(40)} BIND-102 route / props count: x\r\n`);
  const ORDERS: Array<[string, Buffer, string]> = [
    ['UTF-8, UTF-16 LE, UTF-8', Buffer.concat([U8('one\n'), LE(`${BIND}\r\n`), U8(`three\n${BIND}\n`)]), 'BIND-101, exit 2'],
    ['UTF-8, UTF-16 BE', Buffer.concat([U8('one\ntwo\n'), BE(`${BIND}\r\nnext line\r\n`)]), 'BIND-101, exit 2'],
    ['UTF-8 (an odd number of bytes), UTF-16 BE', Buffer.concat([U8('one\ntwo\n!'), BE(`${MAN}\r\nnext line\r\n`)]), REFUSED],
    ['UTF-16 BE with a mark, UTF-8', Buffer.concat([BOM_BE, BE('server starting\r\n'), U8(`${BIND}\nlast\n`)]), REFUSED],
    // The count of NUL bytes over the whole log names UTF-8 here, and the props form is found behind the NUL byte before it.
    ['UTF-16 LE without a mark, a UTF-8 props line with no last line break', Buffer.concat([LE('server starting\r\nlistening soon\r\n'), U8(BIND)]), 'BIND-101, exit 2'],
    ['UTF-16 LE without a mark, a coded UTF-8 line with no last line break', Buffer.concat([LE('server starting\r\nlistening soon\r\n'), U8(MAN)]), REFUSED],
    ['UTF-16 LE with a mark, UTF-8 lines of an odd length, a code among them', Buffer.concat([BOM_LE, LE('server starting\r\n'), U8(`ab\ncd\n${MAN}\n`), LE('done\r\n')]), REFUSED],
    ['UTF-16 LE, UTF-8 with no code, UTF-16 LE one byte off', Buffer.concat([BOM_LE, LE('one\r\n'), U8('abc\nde\n'), LE(`${MAN}\r\nlast\r\n`)]), REFUSED],
    ['UTF-16 LE, UTF-8 with no code (an even number of bytes), a UTF-16 LE props line', Buffer.concat([BOM_LE, LE('one\r\n'), U8('ab\ncd\n'), LE(`${BIND}\r\n`)]), 'BIND-101, exit 2'],
    ['UTF-16 LE with a mark, then UTF-16 BE', Buffer.concat([BOM_LE, LE('one\r\n'), BE(`starting\r\n${MAN}\r\n`)]), REFUSED],
    ['UTF-16 BE with a mark, then UTF-16 LE', Buffer.concat([BOM_BE, BE('one\r\n'), LE(`starting\r\n${MAN}\r\n`)]), REFUSED],
    ['a byte order mark, then UTF-8 only', Buffer.concat([BOM_LE, U8(`${MAN}\nlast line\n`)]), REFUSED],
    ['UTF-16 LE with a mark, a quiet tracing line that names a code, then a coded UTF-8 line', Buffer.concat([BOM_LE, LE(`${QUIET}\r\n`), U8(`${MAN}\n`)]), REFUSED],
    ['a hole of NUL bytes, then a code in no fixed form with no line break before it', Buffer.concat([Buffer.alloc(64), U8(`${MAN}\n`)]), REFUSED],
    // No line break where the encoding changes: the byte beside the code is another encoding's, and may be a letter.
    ['UTF-16 BE with no last line break, then a coded UTF-8 line', Buffer.concat([BOM_BE, BE('ok'), U8(`${MAN}\n`)]), REFUSED],
    ['UTF-16 LE that ends in a character whose high byte is a letter, then a coded UTF-8 line', Buffer.concat([BOM_LE, LE('ok\r\n名'), U8(`${MAN}\n`)]), REFUSED],
    ['a UTF-8 line that ends in a code (15 bytes), then UTF-16 LE', Buffer.concat([U8('Error: BIND-102'), LE('next line\r\nlast\r\n')]), REFUSED],
    ['a UTF-8 line that ends in a code (16 bytes), then UTF-16 LE', Buffer.concat([U8('Error:  BIND-102'), LE('next line\r\nlast\r\n')]), REFUSED],
    // An odd last byte is no UTF-16 code unit, and it is the code's last digit.
    ['UTF-16 BE with no mark, then a UTF-8 line that ends the log with a code', Buffer.concat([BE('listening soon\r\n'), U8('Error: BIND-102')]), REFUSED],
    ['UTF-16 LE with no mark, then a bare code with no line break', Buffer.concat([LE('\r\nserver starting\r\n\r\n'), U8('FRAME-201')]), REFUSED],
    ['UTF-16 LE with a mark and no last line break, then a UTF-16 BE coded line', Buffer.concat([BOM_LE, LE('ok'), BE(`${MAN}\r\n`)]), REFUSED],
    // A finding the whole file's decoding gives is given, whatever else the bytes hold.
    ['UTF-8 with a finding, then a UTF-16 line forma cannot know', Buffer.concat([U8(`${BIND}\n`), cyrillic]), 'BIND-101, exit 2'],
    ['a UTF-16 line forma cannot know between UTF-8 lines', Buffer.concat([U8('one\n'), cyrillic, U8(`${BIND}\n`)]), 'BIND-101, exit 2'],
    ['UTF-16 with a mark and a finding, then a UTF-8 line that is not valid UTF-8', Buffer.concat([BOM_LE, LE(`${BIND}\r\n`), U8('BIND-102 route / props caf'), Buffer.from([0xe9]), U8(': x\n')]), 'BIND-101, exit 2'],
  ];
  it.each(ORDERS)('%s', async (_name, bytes, want) => {
    const r = await check(bytes);
    expect(said(r)).not.toMatch(/^no findings/);
    expect(said(r)).toBe(want);
  });
});

// Seeded mixes: two or three parts, each in another encoding than the part
// before it, one of them with a line that gives a finding when it is read.
// Every part has an ASCII character, so the log has a NUL byte or a mark.
describe('check --log: seeded mixes of encodings (BB-076)', () => {
  it('10,000 logs with a coded line in one of their parts give a finding or are refused, never a clean answer', async () => {
    const next = random(0xc0de);
    const pick = <T>(from: T[]): T => from[Math.floor(next() * from.length)];
    const encodings = [U8, LE, BE];
    const plain = ['server starting', 'listening soon!', 'ok', 'a', 'done.', 'x=1;', 'café', 'GET /x 200'];
    const coded = [BIND, MAN, 'BIND-102: count is not a number', 'Error: HEAD-102 title', 'route /about: IR file about.ir: LOAD-102 bad signature', 'FRAME-201'];
    const ctx = { manifest: null, config: null, root: '/' };
    const clean: string[] = [];
    let found = 0;
    let refused = 0;
    for (let i = 0; i < 10_000; i++) {
      const parts: Buffer[] = [];
      const shape: string[] = [];
      if (next() < 0.3) parts.push(next() < 0.5 ? BOM_LE : BOM_BE);
      const count = 2 + Math.floor(next() * 2);
      const withCode = Math.floor(next() * count);
      let before = -1;
      for (let part = 0; part < count; part++) {
        let encoding = Math.floor(next() * 3);
        if (encoding === before) encoding = (encoding + 1) % 3;
        before = encoding;
        let text = '';
        if (part === withCode) {
          if (next() < 0.5) text += `${pick(plain)}${next() < 0.5 ? '\n' : '\r\n'}`;
          text += `${pick(coded)}${next() < 0.8 ? (next() < 0.5 ? '\n' : '\r\n') : ''}`;
        } else {
          for (let lines = 1 + Math.floor(next() * 3); lines > 0; lines--) text += `${pick(plain)}${next() < 0.5 ? '\n' : '\r\n'}`;
          if (next() < 0.3) text = text.replace(/\r?\n$/, '');
        }
        parts.push(encodings[encoding](text));
        shape.push(`${['UTF-8', 'LE', 'BE'][encoding]} ${JSON.stringify(text)}`);
      }
      const r = await read(Buffer.concat(parts)).catch((e: unknown) => e as Error);
      if (r instanceof Error) {
        expect([mixed('on stdin'), NOT_TEXT], shape.join(' + ')).toContain(r.message);
        refused++;
      } else if (parseServerLog(r.text, ctx).length > 0) found++;
      else clean.push(`${parts.length > count ? 'a mark + ' : ''}${shape.join(' + ')}`);
    }
    expect(clean.slice(0, 3)).toEqual([]);
    expect(clean.length).toBe(0);
    // Both answers are given: the rule refuses no log it can read.
    expect(found).toBeGreaterThan(2000);
    expect(refused).toBeGreaterThan(2000);
  });
});

describe('check --log: the refusal of a mix, and what it leaves alone (BB-076)', () => {
  it('has the shape of the other --log refusals, on a file, on stdin and in the MCP check tool', async () => {
    const file = await check(U16_THEN_U8);
    expect(file.exit).toBe(2);
    expect(file.body as unknown).toMatchObject({ ok: false, code: null, kind: 'usage', message: mixed('server.log'), next: [LOG_TEXT_NEXT] });
    const piped = await check(U16_THEN_U8, true);
    expect(piped.exit).toBe(2);
    expect(piped.body as unknown).toMatchObject({ ok: false, code: null, kind: 'usage', message: mixed('on stdin'), next: [LOG_TEXT_NEXT] });
    const err = await read(U8_ODD_THEN_U16).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UsageError);
    expect([(err as UsageError).message, (err as UsageError).next]).toEqual([mixed('on stdin'), [LOG_TEXT_NEXT]]);
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), U16_THEN_U8);
    const client = await connect(root);
    const result = await call(client, 'check', { log: 'server.log', noTypes: true });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, kind: 'usage', message: mixed('server.log'), next: [LOG_TEXT_NEXT] });
    expect(textOf(result)).toContain(mixed('server.log'));
  });

  it('stdin and the MCP check tool give the finding the file gives', async () => {
    const file = await check(U8_EVEN_THEN_U16);
    const piped = await check(U8_EVEN_THEN_U16, true);
    expect([piped.exit, piped.body.diagnostics]).toEqual([2, file.body.diagnostics]);
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), U8_EVEN_THEN_U16);
    const client = await connect(root);
    const sc = (await call(client, 'check', { log: 'server.log', noTypes: true })).structuredContent as unknown as Answer;
    expect(sc.diagnostics).toEqual(file.body.diagnostics);
    expect(sc.info).toContain('log: read as UTF-16 LE text');
  });

  it('a log that was refused as no text keeps that refusal', async () => {
    const cyrillic = LE(`${'ошибка'.repeat(40)} BIND-102 route / props count: x\r\n`);
    for (const bytes of [cyrillic, Buffer.concat([U8('one\n'), cyrillic]), U8('ok\nBIND-\x00101 route / props a: b\n')]) {
      const err = await read(bytes).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UsageError);
      expect([(err as UsageError).message, (err as UsageError).next]).toEqual([NOT_TEXT, [LOG_TEXT_NEXT]]);
    }
  });

  it('a plain UTF-8 log, with no NUL byte, is never refused: a code where the parser reads none is no finding, as before', async () => {
    const logs = [
      U8('see (BIND-101) in the docs\n'),
      U8(`x=${MAN}\n`),
      U8(`${QUIET}\n`),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), U8('the docs name (MANIFEST-101)\n')]),
      Buffer.concat([U8('caf'), Buffer.from([0xe9]), U8(' (HEAD-102)\n')]),
      // What a UTF-16 reading of these bytes would be is not asked: no NUL byte, no mark.
      U8('ab\ncd\n(BIND-101)\n'),
    ];
    for (const bytes of logs) {
      const r = await check(bytes);
      expect(said(r), bytes.toString('latin1')).toBe(CLEAN);
      expect(r.body.ok).toBe(true);
    }
  });

  it('a UTF-16 log in one encoding with no finding is answered as before', async () => {
    const texts = ['server starting\r\nlistening on 3000\r\n', `${QUIET}\r\n`, `one\n${QUIET}\n${QUIET} again\n`, `INFO ${MAN}\r\nlast`, `\x1b[2m2026-12-10T04:00:00.000000Z\x1b[0m \x1b[32m INFO\x1b[0m \x1b[2mforma_server\x1b[0m\x1b[2m:\x1b[0m ${MAN}\r\n`];
    const forms: Array<[string, (text: string) => Buffer]> = [
      ['LE', (text) => Buffer.concat([BOM_LE, LE(text)])],
      ['LE', LE],
      ['BE', (text) => Buffer.concat([BOM_BE, BE(text)])],
      ['BE', BE],
    ];
    for (const text of texts) {
      for (const [order, encode] of forms) {
        const r = await check(encode(text));
        expect(said(r), text).toBe(CLEAN);
        expect(r.body.info.filter((line) => line.startsWith('log:')), text).toEqual([`log: read as UTF-16 ${order} text`]);
      }
    }
  });

  it('a UTF-8 log with a stray NUL keeps its text and its findings, with the NUL info line', async () => {
    const NUL_INFO = 'log: it holds NUL bytes, which are not text; a line with one may give no finding';
    // A NUL inside a code: that line gives no finding, the next one does, and nothing is refused.
    const inCode = U8(`ok\nBIND-\x00101 route / props a: b\n${BIND}\n`);
    const r = await read(inCode);
    expect([r.text, r.info]).toEqual([`ok\nBIND-\x00101 route / props a: b\n${BIND}\n`, [NUL_INFO]]);
    const c = await check(inCode);
    expect(c.exit).toBe(2);
    expect(c.body.diagnostics).toMatchObject([{ code: 'BIND-101', prop_path: 'label' }]);
    // A NUL before the last line break: one pair of bytes is no UTF-16 line.
    for (const text of [`${BIND}\na\x00\n`, `${BIND}\nabc\x00\n`, `a\x00\n${BIND}\nb\x00\n`, `a\0\nb\0c\n${BIND}\n`]) {
      const last = await read(U8(text));
      expect([last.text, last.info], JSON.stringify(text)).toEqual([text, [NUL_INFO]]);
    }
  });

  it('only the bytes that were read are searched: a long log is cut as before, and a code after the cut is not read', async () => {
    const head = Buffer.concat([BOM_LE, LE('ok\r\n'.repeat(3))]);
    const tail = Buffer.concat([U8(`${MAN}\n`), ...Array.from({ length: 10 }, () => LE('done\r\n'))]);
    // The cap falls inside the UTF-8 line: the last whole UTF-16 line ends before it.
    const max = head.length + 5;
    const r = await read(Buffer.concat([head, tail]), max);
    expect(r.text).toBe('ok\r\n'.repeat(3));
    expect(r.info).toEqual([`log cut at 1 MiB: read the first ${head.length} of more than ${max} bytes, to the last whole line; the rest was not read`, 'log: read as UTF-16 LE text']);
    // The cap falls after it: the bytes read hold the code, and no finding.
    const err = await read(Buffer.concat([head, tail]), head.length + tail.length - 3).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UsageError);
    expect((err as UsageError).message).toBe(mixed('on stdin'));
  });
});

// A log in one encoding is read as the whole file decodes, whatever bytes its
// characters hold: in UTF-16 a 0x0A byte is also half of a character (U+4E0A
// is 0A 4E in little-endian; Gurmukhi, U+0A00 to U+0A7F, has it as the other
// half). No line of such a log is taken for another encoding.
describe('check --log: a UTF-16 log in one encoding is never read as a mix (BB-076)', () => {
  const ONE_ENCODING: Array<[string, Buffer, string, string]> = [
    ['UTF-16 LE with a mark, a line that starts with U+4E0A', Buffer.concat([BOM_LE, LE(`starting\r\n上传失败\r\n${WIDE}\r\n`)]), `starting\r\n上传失败\r\n${WIDE}\r\n`, 'LE'],
    ['the same with LF line breaks', Buffer.concat([BOM_LE, LE(`starting\n上传失败\n${WIDE}\n`)]), `starting\n上传失败\n${WIDE}\n`, 'LE'],
    ['the same without a mark', LE(`starting\r\n上传失败\r\n${WIDE}\r\n`), `starting\r\n上传失败\r\n${WIDE}\r\n`, 'LE'],
    ['UTF-16 LE without a mark, the first line starts with U+4E0A', LE(`上传失败\r\n${WIDE}\r\n`), `上传失败\r\n${WIDE}\r\n`, 'LE'],
    ['UTF-16 LE, lines that start with U+010A and U+0A0A', Buffer.concat([BOM_LE, LE(`starting\r\nĊa\r\nਊਊ b\r\n${WIDE}\r\n`)]), `starting\r\nĊa\r\nਊਊ b\r\n${WIDE}\r\n`, 'LE'],
    ['UTF-16 BE with a mark, a line that starts with U+0A4E', Buffer.concat([BOM_BE, BE(`starting\r\n੎传失败\r\n${WIDE}\r\n`)]), `starting\r\n੎传失败\r\n${WIDE}\r\n`, 'BE'],
    ['UTF-16 BE with LF line breaks', Buffer.concat([BOM_BE, BE(`starting\n੎传\n${WIDE}\n`)]), `starting\n੎传\n${WIDE}\n`, 'BE'],
    ['UTF-16 LE, a last line with no line break that starts with U+4E0A', Buffer.concat([BOM_LE, LE(`starting\r\n上传失败: ${WIDE}`)]), `starting\r\n上传失败: ${WIDE}`, 'LE'],
    ['UTF-16 LE with a mark, a first line of Gurmukhi', Buffer.concat([BOM_LE, LE(`ਸਰਵਰ ਚਾਲੂ\n${WIDE}\n上名`)]), `ਸਰਵਰ ਚਾਲੂ\n${WIDE}\n上名`, 'LE'],
  ];
  it.each(ONE_ENCODING)('%s: read as one encoding, and the finding after it keeps its route and prop', async (_name, bytes, text, order) => {
    const r = await read(bytes);
    expect(r.text).toBe(text);
    expect(r.info).toEqual([`log: read as UTF-16 ${order} text`]);
    const c = await check(bytes);
    expect(c.exit).toBe(2);
    expect(c.body.diagnostics).toMatchObject([{ code: 'BIND-101', route: '/café', prop_path: '名前', message: '不是字段' }]);
    expect(c.body.info.filter((line) => line.startsWith('log:'))).toEqual([`log: read as UTF-16 ${order} text`]);
  });

  const MARKS: Array<[string, Buffer, (text: string) => Buffer]> = [
    ['LE', BOM_LE, LE],
    ['BE', BOM_BE, BE],
  ];
  const ROWS = MARKS.flatMap(([order, mark, encode]) =>
    (['\n', '\r\n'] as const).map((eol): [string, string, Buffer, (text: string) => Buffer, string] => [order, JSON.stringify(eol), mark, encode, eol]),
  );

  it.each(ROWS)('UTF-16 %s, line breaks %s: lines of Gurmukhi and of U+xx0A characters are text, with no finding', async (order, _eol, mark, encode, eol) => {
    for (const text of [`ਸਰਵਰ ਚਾਲੂ ਹੋ ਰਿਹਾ ਹੈ${eol}`, `上传失败${eol}`, `上上${eol}ਸਰ${eol}上ਸ上ਸ${eol}`]) {
      const bytes = Buffer.concat([mark, encode(text)]);
      const r = await read(bytes);
      expect([r.text, r.info], text).toEqual([text, [`log: read as UTF-16 ${order} text`]]);
      const c = await check(bytes);
      expect([c.exit, c.body.ok, c.body.total], text).toEqual([0, true, 0]);
    }
  });

  it.each(ROWS)('UTF-16 %s, line breaks %s: a message of such characters is the message, not replaced bytes', async (order, _eol, mark, encode, eol) => {
    const text = `ਸ${eol}MANIFEST-101 ${eol}MANIFEST-101 ਾਰa上`;
    const bytes = Buffer.concat([mark, encode(text)]);
    const r = await read(bytes);
    expect([r.text, r.info]).toEqual([text, [`log: read as UTF-16 ${order} text`]]);
    const c = await check(bytes);
    expect(c.body.diagnostics.map((d) => [d.code, d.message])).toEqual([
      ['MANIFEST-101', 'MANIFEST-101'],
      ['MANIFEST-101', 'ਾਰa上'],
    ]);
  });

  // The fourth review (pull request 269). A log that is UTF-16 from its first
  // byte to its last and gives no finding is no mix, whatever its text holds
  // where the parser reads no code: a code's letters inside a longer word
  // (LOAD-202 in DOWNLOAD-2025 is no server code), or a code beside a
  // character of its own text (`code=BIND-101`). The only reading that spells
  // it is the one the log was decoded in, and every character of that text is
  // U+0001 to U+00FF, so no byte of the log is another encoding's.
  // The same text as UTF-8 is answered "no findings"; so is it as UTF-16.
  const FORMS: Array<[string, string, (text: string) => Buffer]> = [
    ['UTF-16 LE with a mark', 'LE', (text) => Buffer.concat([BOM_LE, LE(text)])],
    ['UTF-16 LE without a mark', 'LE', LE],
    ['UTF-16 BE with a mark', 'BE', (text) => Buffer.concat([BOM_BE, BE(text)])],
    ['UTF-16 BE without a mark', 'BE', BE],
  ];
  const GLUED: Array<[string, string]> = [
    ['a download path that holds LOAD-202', 'server started\r\nGET /files/DOWNLOAD-2025.zip 200\r\n'],
    ['a request id that holds LOAD-123', 'request PAYLOAD-123456 done'],
    ['a frame number that starts with FRAME-102', 'video: FRAME-1024 dropped\r\n'],
    ['a code after an equals sign', 'status ok code=BIND-101\r\n'],
    ['a code in brackets', 'plain line one\nplease see (BIND-101) in the docs\n'],
    ['a code in a file name', 'open docs/LOAD-001.md\n'],
    ['a code in quotes of U+00AB and U+00BB, and one after a letter of U+00E9', 'the café menu «BIND-101»\r\ncaféHEAD-102 x\r\n'],
    ['codes beside their own text on many lines, and a quiet tracing line', `a=MANIFEST-101\nb/RENDER-101/c\n${QUIET}\nUPLOAD-777 [HEAD-102]\n`],
  ];
  it.each(GLUED)('%s: no finding as UTF-8, and the same answer as UTF-16 of either order, with a mark or without', async (_name, text) => {
    const utf8 = await check(U8(text));
    expect(said(utf8)).toBe(CLEAN);
    for (const [form, order, encode] of FORMS) {
      const r = await check(encode(text));
      expect(said(r), form).toBe(CLEAN);
      expect(r.body.ok, form).toBe(true);
      expect(r.body.info.filter((line) => line.startsWith('log:')), form).toEqual([`log: read as UTF-16 ${order} text`]);
    }
  });

  it('the download path of the review, through a file, stdin and the MCP check tool: no findings, exit 0', async () => {
    const bytes = Buffer.concat([BOM_LE, LE('server started\r\nGET /files/DOWNLOAD-2025.zip 200\r\n')]);
    for (const stdin of [false, true]) {
      const r = await check(bytes, stdin);
      expect([r.exit, r.body.ok, r.body.total, r.body.info.filter((line) => line.startsWith('log:'))]).toEqual([0, true, 0, ['log: read as UTF-16 LE text']]);
    }
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), bytes);
    const result = await call(await connect(root), 'check', { log: 'server.log', noTypes: true });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: true, total: 0 });
  });

  // What is still a mix. The text of x4 decodes whole and clean: its 26 UTF-8
  // bytes are 13 characters past U+00FF, and the code of the appended line
  // stands after the last. A UTF-16 character past U+00FF has no NUL byte to
  // say whose it is, so a text that holds one is not known to be one
  // encoding's, and a code where the parser reads none refuses it. The same
  // bytes are one UTF-16 text with U+4E2D before the code: both are refused.
  it('a UTF-16 text with a character past U+00FF is not known to be one encoding: a code where the parser reads none refuses it, as x4 is', async () => {
    const appended = Buffer.concat([BOM_LE, U8('-N'), LE('BIND-102: count is not a number\r\n')]);
    const whole = Buffer.concat([BOM_LE, LE('中BIND-102: count is not a number\r\n')]);
    expect(whole.equals(appended)).toBe(true);
    expect(said(await check(whole))).toBe(REFUSED);
    for (const [order, mark, encode] of MARKS) {
      const other = order === 'LE' ? BE : LE;
      // An odd number of UTF-8 bytes with no line break, a coded line of the other byte order, then one more byte: no NUL, no U+FFFD, and the code stands after `!`.
      expect(said(await check(Buffer.concat([mark, U8('starting up the server now!'), other(`${MAN}\r\n`), U8('x')]))), order).toBe(REFUSED);
      // UTF-8 of an odd length, lines of the other byte order that end in a code with no line break, then UTF-8: the code stands at a line's start, with `c` after it.
      expect(said(await check(Buffer.concat([mark, U8('ok\n'), other('GET /x 200\r\nFRAME-201'), U8('café\r\n')]))), order).toBe(REFUSED);
      // One encoding, and the same answer for it: the bytes cannot say so.
      expect(said(await check(Buffer.concat([mark, encode('中文 code=BIND-101\r\n')]))), order).toBe(REFUSED);
      expect(said(await check(Buffer.concat([mark, encode('✓ ready\r\nGET /files/DOWNLOAD-2025.zip 200\r\n')]))), order).toBe(REFUSED);
      // A code where the parser reads one is a finding, and a text with none outside those places is answered clean.
      expect(said(await check(Buffer.concat([mark, encode('中 BIND-102: count is not a number\r\n')]))), order).toBe('BIND-102, exit 2');
      expect(said(await check(Buffer.concat([mark, encode(`✓ 中文\r\n${QUIET}\r\nGET /files/download.zip 200\r\n`)]))), order).toBe(CLEAN);
    }
  });

  // A text with a NUL or a replaced byte is not whole: a code beside anything in it may be a line that was not read.
  it('a text that is not whole keeps the refusal: a NUL or U+FFFD in it, and a code where the parser reads none', async () => {
    for (const bytes of [
      // An odd last byte: U+FFFD.
      Buffer.concat([BOM_LE, LE('status ok code=BIND-101\r\n'), U8('x')]),
      // A lone surrogate: U+FFFD.
      Buffer.concat([BOM_LE, LE('ok\r\n'), Buffer.from([0x00, 0xd8]), LE('(BIND-101)\r\n')]),
      // UTF-16 BE with no mark and no line break, then UTF-8: the text is UTF-8 with NUL bytes.
      Buffer.concat([BE('ok.'), U8(`${MAN}\n${QUIET}\n`)]),
    ]) {
      expect(said(await check(bytes)), bytes.toString('latin1')).toBe(REFUSED);
    }
  });

  const TOKENS = ['DOWNLOAD-2025.zip', 'PAYLOAD-123456', 'FRAME-1024', 'code=BIND-101', '(BIND-101)', 'docs/LOAD-001.md', '"MANIFEST-101"', 'x-HEAD-102', 'RENDER-1011', '[RENDER-101]', 'ok', 'GET', '/files', '200', 'café', 'a=b'];
  it.each(FORMS)('%s: 2,000 seeded texts of words and of codes beside their own text answer as their UTF-8 does, and none is refused', async (_form, order, encode) => {
    const next = random(0x269);
    const wrong: string[] = [];
    const ctx = { manifest: null, config: null, root: '/' };
    for (let i = 0; i < 2000; i++) {
      let text = '';
      for (let lines = 1 + Math.floor(next() * 4); lines > 0; lines--) {
        const words = Array.from({ length: 1 + Math.floor(next() * 4) }, () => TOKENS[Math.floor(next() * TOKENS.length)]);
        text += `${words.join(next() < 0.8 ? ' ' : '\t')}${next() < 0.5 ? '\n' : '\r\n'}`;
      }
      expect(parseServerLog(text, ctx)).toEqual([]);
      const r = await read(encode(text)).catch((e: unknown) => ({ text: `refused: ${(e as Error).message}`, info: [] as string[] }));
      if (r.text !== text || r.info.join('|') !== `log: read as UTF-16 ${order} text`) wrong.push(`${JSON.stringify(text)} -> ${JSON.stringify(r.text)} ${JSON.stringify(r.info)}`);
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    expect(wrong.length).toBe(0);
  });

  const ASCII = 'abcXYZ 019:/-.[]';
  // The last two give no finding (a quiet level), so the search of the bytes runs on them.
  const CODED = ['BIND-101 route / props a: b', 'MANIFEST-101 bad manifest', 'route /about: IR file about.ir: LOAD-102 bad signature', 'ERROR app: HEAD-102 title', 'INFO app: HEAD-102 title', 'DEBUG BIND-101 route / props a: b'];
  /** Characters with a 0x0A or 0x0D byte in either half, and their neighbours. */
  const HALVES = [0x0a0a, 0x0a0d, 0x0d0a, 0x010a, 0x4e0a, 0x4e0d, 0x0a00, 0x0d00, 0x4e00, 0x0a4e, 0x0100];
  const ALPHABETS: Array<[string, (next: () => number) => string]> = [
    ['Gurmukhi and ASCII', (next) => (next() < 0.6 ? String.fromCharCode(0x0a00 + Math.floor(next() * 0x80)) : ASCII[Math.floor(next() * ASCII.length)])],
    ['CJK and ASCII', (next) => (next() < 0.6 ? String.fromCharCode(0x4e00 + Math.floor(next() * 0x80)) : ASCII[Math.floor(next() * ASCII.length)])],
    ['characters that hold a line break byte', (next) => (next() < 0.7 ? String.fromCharCode(HALVES[Math.floor(next() * HALVES.length)]) : ASCII[Math.floor(next() * ASCII.length)])],
  ];
  function fuzzText(next: () => number, char: (next: () => number) => string): string {
    let text = '';
    const lines = 1 + Math.floor(next() * 6);
    for (let i = 0; i < lines; i++) {
      if (next() < 0.25) text += CODED[Math.floor(next() * CODED.length)];
      if (next() < 0.5) text += ' ';
      for (let n = Math.floor(next() * 10); n > 0; n--) text += char(next);
      if (i < lines - 1 || next() < 0.7) text += next() < 0.5 ? '\n' : '\r\n';
    }
    return text;
  }

  it.each(MARKS.flatMap(([order, mark, encode]) => ALPHABETS.map(([name, char]): [string, string, Buffer, (text: string) => Buffer, (next: () => number) => string] => [order, name, mark, encode, char])))(
    'UTF-16 %s, %s: 3,000 seeded logs in one encoding are read as the whole file decodes, and none is refused',
    async (order, _name, mark, encode, char) => {
      const next = random(0xb076);
      const wrong: string[] = [];
      for (let i = 0; i < 3000; i++) {
        const text = fuzzText(next, char);
        if (text === '') continue;
        const r = await read(Buffer.concat([mark, encode(text)])).catch((e: unknown) => ({ text: `refused: ${(e as Error).message}`, info: [] as string[] }));
        if (r.text !== text || r.info.join('|') !== `log: read as UTF-16 ${order} text`) wrong.push(`${JSON.stringify(text)} -> ${JSON.stringify(r.text)} ${JSON.stringify(r.info)}`);
      }
      expect(wrong.slice(0, 3)).toEqual([]);
      expect(wrong.length).toBe(0);
    },
    30_000,
  );

  it('a 1 MiB log is answered in linear time, with the search of its bytes or without', async () => {
    // Quiet tracing lines that name a code: no finding, so every byte is searched in the five readings.
    const quiet = LE(`ਸਰਵਰ 上上 ${QUIET}\n`);
    const one = Buffer.concat([BOM_LE, ...Array.from({ length: Math.floor((1024 * 1024 - 2) / quiet.length) }, () => quiet)]);
    const t0 = performance.now();
    const r = await read(one);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.info).toEqual(['log: read as UTF-16 LE text']);
    // A coded UTF-8 line after every UTF-16 line: a mix, refused.
    const pair = Buffer.concat([LE('ab y\r\n'), U8(`${MAN}\n`)]);
    const mix = Buffer.concat([BOM_LE, ...Array.from({ length: Math.floor((1024 * 1024 - 2) / pair.length) }, () => pair)]);
    const t1 = performance.now();
    const err = await read(mix).catch((e: unknown) => e);
    expect(performance.now() - t1).toBeLessThan(2000);
    expect((err as UsageError).message).toBe(mixed('on stdin'));
    // Bytes that spell no code, changing encoding at every line.
    const plain = Buffer.concat([U8('x\n'), LE('y\r\n')]);
    const t2 = performance.now();
    await read(Buffer.concat(Array.from({ length: Math.floor((1024 * 1024) / plain.length) }, () => plain))).catch((e: unknown) => e);
    expect(performance.now() - t2).toBeLessThan(2000);
  });
});
