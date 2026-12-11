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

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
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

  // A seeded generator (mulberry32): the text is the oracle, as the decoder of a whole file in one encoding reads it.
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
