// BB-076 (bug bash round 3, T2.6; D68(f)): a log written in more than one
// text encoding is never answered "no findings". Windows PowerShell 5.1's
// `2>>` appends UTF-16 LE to a UTF-8 file, and cmd's `2>>` appends UTF-8 to a
// UTF-16 one. forma picked one encoding for the whole log from its first
// bytes, so the other part decoded to text no pattern matches: a log that
// holds a BIND-101 line gave ok:true, total 0, exit 0, and whether it did
// depended on the byte parity of the part before it.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
import { LOG_TEXT_NEXT, readLog } from '../../src/core/log-input.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import * as C from '../verify-corpus.js';

interface Answer {
  ok: boolean;
  total: number;
  info: string[];
  kind?: string;
  message?: string;
  next?: string[];
  diagnostics: Array<{ code: string; file: string; line: number; prop_path?: string; message: string }>;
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

/** readLog on bytes from stdin: the decoder alone, without an app. */
const read = (bytes: Buffer, max?: number) => readLog({ log: '-', cwd: '/', root: '/', stdin: () => Readable.from([bytes]) }, max);

const U8 = (text: string) => Buffer.from(text, 'utf8');
const LE = (text: string) => Buffer.from(text, 'utf16le');
const BE = (text: string) => Buffer.from(text, 'utf16le').swap16();
const BOM_LE = Buffer.from([0xff, 0xfe]);
const BOM_BE = Buffer.from([0xfe, 0xff]);
const BIND = C.BIND_101_LABEL;

/** A UTF-8 head of 27 bytes, then the line as PowerShell 5.1's `2>>` appends it: byte parity made the answer. */
const U8_ODD_THEN_U16 = Buffer.concat([U8('starting up the server now\n'), LE(`${BIND}\r\n`)]);
const U8_EVEN_THEN_U16 = Buffer.concat([U8('starting up the server now!\n'), LE(`${BIND}\r\n`)]);
/** PowerShell 5.1's `2>` (a mark, UTF-16 LE, CRLF), then cmd's `2>>` (UTF-8). */
const U16_THEN_U8 = Buffer.concat([BOM_LE, LE('server starting\r\nlistening soon\r\n'), U8(`${BIND}\n`)]);

describe('check --log: a log in two text encodings (BB-076)', () => {
  const LOGS: Array<[string, Buffer]> = [
    ['UTF-8 (an odd number of bytes), then UTF-16 LE', U8_ODD_THEN_U16],
    ['UTF-8 (an even number of bytes), then UTF-16 LE', U8_EVEN_THEN_U16],
    ['UTF-16 LE with a byte order mark, then UTF-8', U16_THEN_U8],
  ];
  it.each(LOGS)('%s: the BIND-101 line is a finding, exit 2, never a clean answer', async (_name, bytes) => {
    const utf8 = await check(U8(`${BIND}\n`));
    expect([utf8.exit, utf8.body.total]).toEqual([2, 1]);
    const r = await check(bytes);
    expect({ ok: r.body.ok, total: r.body.total }).not.toEqual({ ok: true, total: 0 });
    expect(r.exit).toBe(2);
    expect(r.body.diagnostics).toEqual(utf8.body.diagnostics);
    expect(r.body.diagnostics[0]).toMatchObject({ code: 'BIND-101', file: 'admin/src/home/app.tsx', line: 4, prop_path: 'label' });
  });

  it('the byte parity of the part before the UTF-16 line does not change the answer', async () => {
    const odd = await check(U8_ODD_THEN_U16);
    const even = await check(U8_EVEN_THEN_U16);
    expect([odd.exit, odd.body.diagnostics, odd.body.info]).toEqual([even.exit, even.body.diagnostics, even.body.info]);
  });
});

// The class (the triage's audit): one decoder serves the file, stdin and the
// MCP door; every order and pair of encodings; the cut; and what still cannot
// be read is refused by name, never answered "no findings".
describe('check --log: mixed encodings, the rest of the class (BB-076)', () => {
  it('every line is read in its own encoding, whatever the order', async () => {
    const texts: Array<[string, Buffer, string]> = [
      ['UTF-8, UTF-16 LE', U8_ODD_THEN_U16, `starting up the server now\n${BIND}\r\n`],
      ['UTF-16 LE, UTF-8', U16_THEN_U8, `server starting\r\nlistening soon\r\n${BIND}\n`],
      ['UTF-8, UTF-16 LE, UTF-8', Buffer.concat([U8('one\n'), LE(`${BIND}\r\n`), U8(`three\n${BIND}\n`)]), `one\n${BIND}\r\nthree\n${BIND}\n`],
      ['UTF-8, UTF-16 BE', Buffer.concat([U8('one\ntwo\n'), BE(`${BIND}\r\nnext line\r\n`)]), `one\ntwo\n${BIND}\r\nnext line\r\n`],
      ['UTF-16 BE with a mark, UTF-8', Buffer.concat([BOM_BE, BE('server starting\r\n'), U8(`${BIND}\nlast\n`)]), `server starting\r\n${BIND}\nlast\n`],
      ['UTF-16 LE without a mark, UTF-8 with no last line break', Buffer.concat([LE('server starting\r\nlistening soon\r\n'), U8(BIND)]), `server starting\r\nlistening soon\r\n${BIND}`],
      ['UTF-8 with other scripts, UTF-16 LE with other scripts', Buffer.concat([U8('café 名前\n'), LE(`BIND-101 route /café props 名前: \u{1F600} is not a field\r\n`)]), 'café 名前\nBIND-101 route /café props 名前: \u{1F600} is not a field\r\n'],
    ];
    for (const [name, bytes, text] of texts) expect((await read(bytes)).text, name).toBe(text);
  });

  it('an info line names the encodings that were read', async () => {
    expect((await read(U8_ODD_THEN_U16)).info).toEqual(['log: it mixes text encodings (UTF-8, UTF-16 LE); each line was read in its own']);
    expect((await read(U16_THEN_U8)).info).toEqual(['log: it mixes text encodings (UTF-16 LE, UTF-8); each line was read in its own']);
    expect((await read(Buffer.concat([BOM_BE, BE('server starting\r\n'), U8(`${BIND}\n`)]))).info).toEqual(['log: it mixes text encodings (UTF-16 BE, UTF-8); each line was read in its own']);
    expect((await check(U8_ODD_THEN_U16)).body.info).toContain('log: it mixes text encodings (UTF-8, UTF-16 LE); each line was read in its own');
    // Nothing in the first log is big-endian, and nothing in it was replaced.
    expect((await check(U8_ODD_THEN_U16)).body.info.filter((line) => /UTF-16 BE|U\+FFFD/.test(line))).toEqual([]);
  });

  it('stdin and the MCP check tool read the same mixed log', async () => {
    const file = await check(U8_ODD_THEN_U16);
    const piped = await check(U8_ODD_THEN_U16, true);
    expect([piped.exit, piped.body.diagnostics]).toEqual([2, file.body.diagnostics]);
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), U16_THEN_U8);
    const client = await connect(root);
    const sc = (await call(client, 'check', { log: 'server.log', noTypes: true })).structuredContent as unknown as Answer;
    expect(sc.diagnostics).toEqual(file.body.diagnostics);
    expect(sc.info).toContain('log: it mixes text encodings (UTF-16 LE, UTF-8); each line was read in its own');
  });

  it('a long mixed log is cut at its last whole line, and says so', async () => {
    const head = U8('starting up the server now\n');
    const line = LE(`${BIND}\r\n`);
    // An odd cap inside the fourth UTF-16 line.
    const max = head.length + line.length * 3 + 7;
    const r = await read(Buffer.concat([head, ...Array.from({ length: 10 }, () => line)]), max);
    expect(r.text).toBe(`starting up the server now\n${`${BIND}\r\n`.repeat(3)}`);
    expect(r.info).toEqual([
      `log cut at 1 MiB: read the first ${head.length + line.length * 3} of more than ${max} bytes, to the last whole line; the rest was not read`,
      'log: it mixes text encodings (UTF-8, UTF-16 LE); each line was read in its own',
    ]);
  });

  it('invalid bytes in either part are replaced, and an info line says which', async () => {
    const r = await read(Buffer.concat([U8('caf'), Buffer.from([0xe9]), U8('\n'), LE('BIND-101 route / props a'), Buffer.from([0x00, 0xd8]), LE('b: x\r\n')]));
    expect(r.text).toBe('caf�\nBIND-101 route / props a�b: x\r\n');
    expect(r.info).toEqual([
      'log: it mixes text encodings (UTF-8, UTF-16 LE); each line was read in its own',
      'log: invalid UTF-8 was replaced with U+FFFD',
      'log: invalid UTF-16 was replaced with U+FFFD',
    ]);
  });

  it('a mixed log with a coded line forma cannot read is refused by name, never answered with the other findings alone', async () => {
    // A UTF-16 line that is mostly not ASCII, without a mark: forma cannot know it (bb-040.test.ts), and it holds a code.
    const cyrillic = LE(`${'ошибка'.repeat(40)} BIND-102 route / props count: x\r\n`);
    const logs: Array<[string, Buffer]> = [
      ['UTF-8 with a finding, then the unreadable line', Buffer.concat([U8(`${BIND}\n`), cyrillic])],
      ['the unreadable line between UTF-8 lines', Buffer.concat([U8('one\n'), cyrillic, U8(`${BIND}\n`)])],
      ['UTF-16 with a mark, then a UTF-8 line that is not valid UTF-8', Buffer.concat([BOM_LE, LE(`${BIND}\r\n`), U8('BIND-102 route / props caf'), Buffer.from([0xe9]), U8(': x\n')])],
    ];
    for (const [name, bytes] of logs) {
      const err = await read(bytes).catch((e: unknown) => e);
      expect(err, name).toBeInstanceOf(UsageError);
      expect((err as UsageError).message, name).toBe('the log on stdin mixes text encodings; save it as UTF-8 and run it again');
      expect((err as UsageError).next, name).toEqual([LOG_TEXT_NEXT]);
    }
    // After a UTF-16 line forma knows, the same line is UTF-16 too, and is read.
    const known = await read(Buffer.concat([U8('one\n'), LE(`${BIND}\r\n`), cyrillic]));
    expect(known.text).toBe(`one\n${BIND}\r\n${'\u043e\u0448\u0438\u0431\u043a\u0430'.repeat(40)} BIND-102 route / props count: x\r\n`);
    const r = await check(logs[0][1]);
    expect(r.exit).toBe(2);
    expect(r.body as unknown).toMatchObject({ ok: false, code: null, kind: 'usage', message: 'the log server.log mixes text encodings; save it as UTF-8 and run it again', next: [LOG_TEXT_NEXT] });
  });

  it('a log in one encoding is read as before: one info line for UTF-16, none for UTF-8', async () => {
    expect((await read(U8(`one\n${BIND}\n`))).info).toEqual([]);
    expect((await read(Buffer.concat([BOM_LE, LE(`one\r\n${BIND}\r\n`)]))).info).toEqual(['log: read as UTF-16 LE text']);
    expect((await read(BE(`one\r\n${BIND}\r\n`))).info).toEqual(['log: read as UTF-16 BE text']);
    // A UTF-16 line with no character below U+0100 has no NUL byte: it is still UTF-16.
    const wide = `名前名前\n${BIND}\n名前`;
    const r = await read(Buffer.concat([BOM_LE, LE(wide)]));
    expect([r.text, r.info]).toEqual([wide, ['log: read as UTF-16 LE text']]);
    // A stray NUL in a UTF-8 line does not make it UTF-16.
    const stray = await read(U8(`a\0\nb\0c\n${BIND}\n`));
    expect(stray.text).toBe(`a\0\nb\0c\n${BIND}\n`);
  });

  // The review of the first fix: in UTF-16 a 0x0A byte is also half of a
  // character (U+4E0A is 0A 4E in little-endian). Such a byte is no line
  // break, and a log in one encoding is still read as that one encoding.
  const WIDE = 'BIND-101 route /café props 名前: 不是字段';
  const ONE_ENCODING: Array<[string, Buffer, string, string]> = [
    ['UTF-16 LE with a mark, a line that starts with U+4E0A', Buffer.concat([BOM_LE, LE(`starting\r\n上传失败\r\n${WIDE}\r\n`)]), `starting\r\n上传失败\r\n${WIDE}\r\n`, 'LE'],
    ['the same with LF line breaks', Buffer.concat([BOM_LE, LE(`starting\n上传失败\n${WIDE}\n`)]), `starting\n上传失败\n${WIDE}\n`, 'LE'],
    ['the same without a mark', LE(`starting\r\n上传失败\r\n${WIDE}\r\n`), `starting\r\n上传失败\r\n${WIDE}\r\n`, 'LE'],
    ['UTF-16 LE without a mark, the first line starts with U+4E0A', LE(`上传失败\r\n${WIDE}\r\n`), `上传失败\r\n${WIDE}\r\n`, 'LE'],
    ['UTF-16 LE, lines that start with U+010A and U+0A0A', Buffer.concat([BOM_LE, LE(`starting\r\nĊa\r\nਊਊ b\r\n${WIDE}\r\n`)]), `starting\r\nĊa\r\nਊਊ b\r\n${WIDE}\r\n`, 'LE'],
    ['UTF-16 BE with a mark, a line that starts with U+0A4E', Buffer.concat([BOM_BE, BE(`starting\r\n੎传失败\r\n${WIDE}\r\n`)]), `starting\r\n੎传失败\r\n${WIDE}\r\n`, 'BE'],
    ['UTF-16 BE with LF line breaks', Buffer.concat([BOM_BE, BE(`starting\n੎传\n${WIDE}\n`)]), `starting\n੎传\n${WIDE}\n`, 'BE'],
    ['UTF-16 LE, a last line with no line break that starts with U+4E0A', Buffer.concat([BOM_LE, LE(`starting\r\n上传失败: ${WIDE}`)]), `starting\r\n上传失败: ${WIDE}`, 'LE'],
  ];
  it.each(ONE_ENCODING)('%s: read as one encoding, and the finding after it keeps its route and prop', async (_name, bytes, text, order) => {
    const r = await read(bytes);
    expect(r.text).toBe(text);
    expect(r.info).toEqual([`log: read as UTF-16 ${order} text`]);
    const c = await check(bytes);
    expect(c.exit).toBe(2);
    expect(c.body.diagnostics).toMatchObject([{ code: 'BIND-101', prop_path: '名前', message: '不是字段' }]);
    expect((c.body.diagnostics[0] as { route?: string }).route).toBe('/café');
    expect(c.body.info.filter((line) => line.startsWith('log:'))).toEqual([`log: read as UTF-16 ${order} text`]);
  });

  it('UTF-8 lines after UTF-16 ones are still read as UTF-8 when a line break of theirs sits where a character could start', async () => {
    // An odd number of UTF-8 bytes to the first line break: the 0x0A is on a code unit's first byte.
    const logs: Array<[Buffer, string]> = [
      [Buffer.concat([BOM_LE, LE('server starting\r\n'), U8(`ab\n${BIND}\n`)]), `server starting\r\nab\n${BIND}\n`],
      [Buffer.concat([BOM_LE, LE('server starting\r\n'), U8(`ab\ncd\n${BIND}\n`), LE('done\r\n')]), `server starting\r\nab\ncd\n${BIND}\ndone\r\n`],
      [Buffer.concat([BOM_LE, LE('server starting\r\n'), U8(`ab\n${BIND}\n`), LE('done\r\n')]), `server starting\r\nab\n${BIND}\ndone\r\n`],
    ];
    for (const [bytes, text] of logs) expect((await read(bytes)).text).toBe(text);
  });

  it('a UTF-8 log with a stray NUL is no mix: its text and its findings are as before, with the NUL info line', async () => {
    const NUL_INFO = 'log: it holds NUL bytes, which are not text; a line with one may give no finding';
    // A NUL inside a code: that line gives no finding, the next one does, and nothing is refused.
    const inCode = U8(`ok\nBIND-\x00101 route / props a: b\n${BIND}\n`);
    const r = await read(inCode);
    expect([r.text, r.info]).toEqual([`ok\nBIND-\x00101 route / props a: b\n${BIND}\n`, [NUL_INFO]]);
    const c = await check(inCode);
    expect(c.exit).toBe(2);
    expect(c.body.diagnostics).toMatchObject([{ code: 'BIND-101', prop_path: 'label' }]);
    // A NUL before the last line break: one pair of bytes is no UTF-16 line.
    for (const text of [`${BIND}\na\x00\n`, `${BIND}\nabc\x00\n`, `a\x00\n${BIND}\nb\x00\n`]) {
      const last = await read(U8(text));
      expect([last.text, last.info], JSON.stringify(text)).toEqual([text, [NUL_INFO]]);
    }
  });

  it('a 1 MiB log of lines that change encoding is read in linear time', async () => {
    const pair = Buffer.concat([U8('x\n'), LE('y\r\n')]);
    const bytes = Buffer.concat(Array.from({ length: Math.floor((1024 * 1024) / pair.length) }, () => pair));
    const t0 = performance.now();
    const r = await read(bytes);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.text.startsWith('x\ny\r\n')).toBe(true);
  });
});

// The review of the second fix: a 0x0A byte is also the second byte of a
// character (little-endian: Gurmukhi, U+0A00 to U+0A7F; big-endian: U+4E0A
// and every U+xx0A). After a byte order mark, or a line whose NUL bytes
// showed UTF-16, text with no NUL byte is that UTF-16 whenever it can be:
// only bytes that spell a server code in another encoding say otherwise.
describe('check --log: a UTF-16 log in one encoding is never read as a mix (BB-076)', () => {
  const ORDERS: Array<[string, Buffer, (text: string) => Buffer]> = [
    ['LE', BOM_LE, LE],
    ['BE', BOM_BE, BE],
  ];
  const WIDE = 'BIND-101 route /café props 名前: 不是字段';
  const ROWS = ORDERS.flatMap(([order, mark, encode]) =>
    (['\n', '\r\n'] as const).map((eol): [string, string, Buffer, (text: string) => Buffer, string] => [order, JSON.stringify(eol), mark, encode, eol]),
  );

  it.each(ROWS)('UTF-16 %s, line breaks %s: lines of Gurmukhi and of U+xx0A characters are text, with no finding', async (order, _eol, mark, encode, eol) => {
    for (const text of [`ਸਰਵਰ ਚਾਲੂ ਹੋ ਰਿਹਾ ਹੈ${eol}`, `上传失败${eol}`, `上上${eol}ਸਰ${eol}上ਸ上ਸ${eol}`]) {
      const bytes = Buffer.concat([mark, encode(text)]);
      const r = await read(bytes);
      expect([r.text, r.info], text).toEqual([text, [`log: read as UTF-16 ${order} text`]]);
      const c = await check(bytes);
      expect([c.exit, c.body.ok, c.body.total], text).toEqual([0, true, 0]);
      expect(c.body.info.filter((line) => line.startsWith('log:')), text).toEqual([`log: read as UTF-16 ${order} text`]);
    }
  });

  it.each(ROWS)('UTF-16 %s, line breaks %s: the finding after such lines keeps its route and prop', async (order, _eol, mark, encode, eol) => {
    for (const text of [`starting${eol}ਰਰ${eol}${WIDE}${eol}`, `上传失败${eol}starting 上${eol}${WIDE}${eol}`, `ਸ上${eol}${WIDE}${eol}上名`, `${WIDE}${eol}上名`, `${WIDE}${eol}ਰਰ`]) {
      const bytes = Buffer.concat([mark, encode(text)]);
      const r = await read(bytes);
      expect([r.text, r.info], text).toEqual([text, [`log: read as UTF-16 ${order} text`]]);
      const c = await check(bytes);
      expect(c.exit, text).toBe(2);
      expect(c.body.diagnostics, text).toMatchObject([{ code: 'BIND-101', prop_path: '名前', message: '不是字段' }]);
      expect((c.body.diagnostics[0] as { route?: string }).route, text).toBe('/café');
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
  const CODED = ['BIND-101 route / props a: b', 'MANIFEST-101 bad manifest', 'route /about: IR file about.ir: LOAD-102 bad signature', 'ERROR app: HEAD-102 title'];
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

  it.each(ORDERS.flatMap(([order, mark, encode]) => ALPHABETS.map(([name, char]): [string, string, Buffer, (text: string) => Buffer, (next: () => number) => string] => [order, name, mark, encode, char])))(
    'UTF-16 %s, %s: 3,000 seeded logs in one encoding are read as the whole file decodes',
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

  it.each(ORDERS)('UTF-16 %s without a mark: after a line whose NUL bytes showed UTF-16, such characters are text', async (order, _mark, encode) => {
    for (const text of [`starting\nਰਰ\n上上\n${WIDE}\n`, `${WIDE} ਸਰ上\r\nਸਰ上\r\n上ਸ\r\n`, `starting ਸ上 up\nਸ上ਸ上\n${WIDE}`]) {
      const r = await read(encode(text));
      expect([r.text, r.info], text).toEqual([text, [`log: read as UTF-16 ${order} text`]]);
      const c = await check(encode(text));
      expect(c.body.diagnostics, text).toMatchObject([{ code: 'BIND-101', prop_path: '名前', message: text.startsWith(WIDE) ? '不是字段 ਸਰ上' : '不是字段' }]);
    }
  });

  it('UTF-8 lines after UTF-16 ones are read as UTF-8 from the first one, when the bytes spell a server code', async () => {
    const bytes = Buffer.concat([BOM_LE, LE('ਸਰਵਰ\r\n'), U8(`ab\ncd\n${BIND}\n`)]);
    const r = await read(bytes);
    expect([r.text, r.info]).toEqual([`ਸਰਵਰ\r\nab\ncd\n${BIND}\n`, ['log: it mixes text encodings (UTF-16 LE, UTF-8); each line was read in its own']]);
  });

  it('bytes after UTF-16 lines that spell no server code are that UTF-16, as a log in one encoding is read', async () => {
    // 'ab\ncd\n' is also three UTF-16 characters: nothing says it is UTF-8, and no finding is in it.
    const r = await read(Buffer.concat([BOM_LE, LE('one\r\n'), U8('ab\ncd\n'), LE(`${BIND}\r\n`)]));
    expect(r.text).toBe(`one\r\n${U8('ab\ncd\n').toString('utf16le')}${BIND}\r\n`);
    expect(r.info).toEqual(['log: read as UTF-16 LE text']);
    const c = await check(Buffer.concat([BOM_LE, LE('one\r\n'), U8('ab\ncd\n'), LE(`${BIND}\r\n`)]));
    expect(c.exit).toBe(2);
    expect(c.body.diagnostics).toMatchObject([{ code: 'BIND-101', prop_path: 'label' }]);
  });

  it('an odd number of UTF-8 bytes between UTF-16 parts does not take the findings after them', async () => {
    // PowerShell 5.1's `2>`, cmd's `2>>` (no code in it), PowerShell's `2>>`: the last part starts on an odd byte.
    const bytes = Buffer.concat([BOM_LE, LE('one\r\n'), U8('abc\nde\n'), LE(`${BIND}\r\nlast\r\n`)]);
    const r = await read(bytes);
    expect([r.text, r.info]).toEqual([`one\r\nabc\nde\n${BIND}\r\nlast\r\n`, ['log: it mixes text encodings (UTF-16 LE, UTF-8); each line was read in its own']]);
    const be = await read(Buffer.concat([BOM_BE, BE('one\r\n'), U8('abc\nde\n'), BE(`${BIND}\r\nlast\r\n`)]));
    expect(be.text).toBe(`one\r\nabc\nde\n${BIND}\r\nlast\r\n`);
    const c = await check(bytes);
    expect(c.exit).toBe(2);
    expect(c.body.diagnostics).toMatchObject([{ code: 'BIND-101', prop_path: 'label' }]);
  });

  it('a part in the other byte order after UTF-16 lines is read in its own when it spells a server code', async () => {
    const r = await read(Buffer.concat([BOM_LE, LE('one\r\n'), BE(`starting\r\n${BIND}\r\n`)]));
    expect([r.text, r.info]).toEqual([`one\r\nstarting\r\n${BIND}\r\n`, ['log: it mixes text encodings (UTF-16 LE, UTF-16 BE); each line was read in its own']]);
    const back = await read(Buffer.concat([BOM_BE, BE('one\r\n'), LE(`starting\r\n${BIND}\r\n`)]));
    expect(back.text).toBe(`one\r\nstarting\r\n${BIND}\r\n`);
  });

  it('a 1 MiB UTF-16 log of coded lines and characters that hold a line break byte is read in linear time', async () => {
    const line = LE(`ਸਰਵਰ 上上 ${BIND}\n`);
    const bytes = Buffer.concat([BOM_LE, ...Array.from({ length: Math.floor((1024 * 1024 - 2) / line.length) }, () => line)]);
    const t0 = performance.now();
    const r = await read(bytes);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.info).toEqual(['log: read as UTF-16 LE text']);
    // A UTF-8 line with a code after every UTF-16 line: each line asks what follows it.
    const pair = Buffer.concat([LE('ab y\r\n'), U8(`${BIND}\n`)]);
    const mixed = Buffer.concat([BOM_LE, ...Array.from({ length: Math.floor((1024 * 1024 - 2) / pair.length) }, () => pair)]);
    const t1 = performance.now();
    const m = await read(mixed);
    expect(performance.now() - t1).toBeLessThan(2000);
    expect(m.text.startsWith(`ab y\r\n${BIND}\nab y\r\n${BIND}\n`)).toBe(true);
  });
});
