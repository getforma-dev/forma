// BB-049 (bug bash stage 1 round 2, RS.5 and T2.16): a flag-value refusal
// stays true to what was passed and is in the CLI's own words. A padded
// cursor was echoed without its padding ("invalid cursor: 2 is not a whole
// number"), and a value the schema refused was told in the schema library's
// words ("Too small: expected number to be >=1").

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
import { parseNumberFlag } from '../../src/core/number-flag.js';
import { cap, capKeepEnd, quoteArg, quoteExact } from '../../src/core/render.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect, textOf } from '../mcp-client.js';

/** The schema library's phrasing: none of it may reach a door. */
const LIBRARY_WORDS = /Too small|Too big|Invalid input|Invalid option|expected (string|number|boolean|int|one of)|received|>=|<=/;

function flagError(value: string): string {
  try {
    parseNumberFlag('info', 'cursor', value);
  } catch (err) {
    if (err instanceof UsageError) return err.message;
    throw err;
  }
  throw new Error(`"${value}" was read as a number`);
}

async function runIn(cwd: string, argv: string[]) {
  let out = '';
  let err = '';
  const io = { stdout: { write: (s: string) => ((out += s), true) }, stderr: { write: (s: string) => ((err += s), true) } };
  const exit = await run(argv, { cwd, env: {}, reexec: false, ...io });
  return { exit, out, err };
}

describe('BB-049: a padded number flag is echoed with its padding', () => {
  for (const [value, echo] of [
    [' 2', '" 2"'],
    ['3 ', '"3 "'],
    ['  4  ', '"  4  "'],
  ]) {
    it(`${JSON.stringify(value)} is shown as ${echo} and told it has spaces around it`, () => {
      const message = flagError(value);
      expect(message).toBe(`invalid cursor: ${echo} has spaces around the number; pass plain digits`);
      expect(message).not.toMatch(/: \d+ is not a whole number/);
    });
  }

  it('other values keep their reason, and the value is always one JSON string', () => {
    expect(flagError('0x10')).toBe('invalid cursor: "0x10" is not a whole number (0, 1, 2 ...)');
    expect(flagError('1 2')).toBe('invalid cursor: "1 2" is not a whole number (0, 1, 2 ...)');
    expect(flagError('')).toBe('invalid cursor: "" is not a whole number (0, 1, 2 ...)');
    expect(flagError(' ')).toBe('invalid cursor: " " is not a whole number (0, 1, 2 ...)');
    expect(flagError('99999999999999999999')).toContain('"99999999999999999999" is too large');
    expect(flagError('$(id) `id`')).not.toMatch(/\$\(|`/);
  });

  for (const command of ['info', 'check']) {
    it(`forma ${command} --cursor " 2": the refusal names the padded value`, async () => {
      const r = await runIn(makeStack(tempDir()), [command, '--cursor', ' 2']);
      expect(r.exit).toBe(2);
      expect(r.err).toContain('forma: invalid cursor: " 2" has spaces around the number; pass plain digits');
      expect(r.err).toContain(`next: forma ${command} --help`);
      // A run of spaces reaches the door as given: the door does not fold the message.
      const wide = await runIn(makeStack(tempDir()), [command, '--cursor', '  4  ', '--json']);
      expect(JSON.parse(wide.out).message).toBe('invalid cursor: "  4  " has spaces around the number; pass plain digits');
    });
  }
});

describe("BB-049: a flag value the schema refuses is told in the CLI's own words", () => {
  const cases: Array<[string[], string]> = [
    [['docs', 'routing', '--cursor', '0'], 'invalid cursor: it must be 1 or more'],
    [['docs', '--search', 'a'], 'invalid search: it must be at least 2 characters'],
    [['docs', 'x'.repeat(201)], 'invalid target: it must be at most 200 characters'],
    [['check', '--log='], 'invalid log: it must not be empty'],
    [['check', `--log=${'x'.repeat(4097)}`], 'invalid log: it must be at most 4096 characters'],
    [['verify', 'bogus'], 'invalid level: it must be one of: build, full'],
    [['verify', 'build', '--timeout', '0'], 'invalid timeout: it must be 1 or more'],
    [['verify', 'build', '--timeout', '3601'], 'invalid timeout: it must be 3600 or less'],
    [['new', 'app', '--template', 'bogus'], 'invalid template: it must be one of: minimal, native-router, dashboard'],
    [['new', 'x'.repeat(201), '--template', 'minimal'], 'invalid name: it must be at most 200 characters'],
  ];
  for (const [argv, message] of cases) {
    it(`forma ${argv.map((a) => (a.length > 30 ? `${a.slice(0, 12)}...` : a)).join(' ')}`, async () => {
      const cwd = tempDir();
      const text = await runIn(cwd, argv);
      expect(text.exit).toBe(2);
      expect(text.err.split('\n')[0]).toBe(`forma: ${message}`);
      expect(text.err).not.toMatch(LIBRARY_WORDS);
      const json = await runIn(cwd, [...argv, '--json']);
      expect(JSON.parse(json.out)).toMatchObject({ schema: 'forma-refusal/1', ok: false, code: null, kind: 'usage', message });
    });
  }
});

describe('BB-049: the class, an echo that stays true to a padded value', () => {
  it("check --log ' server.log' names the padded path, not the file beside it", async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'server.log'), 'nothing coded\n');
    const r = await runIn(root, ['check', '--no-types', '--log', ' server.log']);
    expect(r.exit).toBe(2);
    expect(r.err).toContain('no log file " server.log"');
    const plain = await runIn(root, ['check', '--no-types', '--log', 'gone.log']);
    expect(plain.err).toContain('no log file gone.log');
  });

  it('docs: an unknown slug or anchor with a run of spaces is echoed as given', async () => {
    const root = makeStack(tempDir());
    const slug = await runIn(root, ['docs', 'no  such']);
    expect(slug.exit).toBe(2);
    expect(slug.err).toContain('no document "no  such"');
    const anchor = await runIn(root, ['docs', 'routing#a  b']);
    expect(anchor.exit).toBe(2);
    expect(anchor.err).toContain('no section "#a  b" in routing');
    // docs trims the target before it looks it up, so the echo is the slug it looked for.
    const padded = await runIn(root, ['docs', ' nope ']);
    expect(padded.exit).toBe(2);
    expect(padded.err).toContain('no document nope in');
  });
});

// The review of #260 (FX-R2-B2): two members of the class were still open.
describe('BB-049 (review): a slug padded before # is not told that the plain slug is missing', () => {
  it("docs 'core-api #signals' never says 'no document core-api'", async () => {
    const root = makeStack(tempDir());
    expect((await runIn(root, ['docs', 'core-api'])).exit).toBe(0);
    for (const target of ['core-api #signals', 'core-api #', ' core-api #signals ']) {
      const r = await runIn(root, ['docs', target]);
      expect(r.exit).toBe(2);
      expect(r.err).not.toMatch(/no document core-api in/);
      expect(r.err).toContain('no document "core-api " in the Forma');
      expect(r.err).toContain('a slug holds no space');
      const json = await runIn(root, ['docs', target, '--json']);
      expect(JSON.parse(json.out).message).toContain('no document "core-api " in the Forma');
    }
    // A slug with nothing odd in it keeps the short sentence.
    const plain = await runIn(root, ['docs', 'nope#signals']);
    expect(plain.err).toContain('no document nope in the Forma');
    expect(plain.err).not.toContain('a slug holds no space');
  });
});

describe('BB-049 (review): a value that holds an invisible character is never echoed as the plain value', () => {
  const ZW = '​';
  const MARK = '<U+200B>';

  it('quoteExact and quoteArg show each invisible character as <U+XXXX>, and keep the spaces', () => {
    for (const q of [quoteExact, quoteArg]) {
      expect(q(`server.log${ZW}`)).toBe('"server.log<U+200B>"');
      expect(q('a‮b')).toBe('"a<U+202E>b"');
      expect(q('2\u001b[31m')).toBe('"2<U+001B>[31m"');
      expect(q('x\u{e0041}')).toBe('"x<U+E0041>"');
      expect(q('a\u0000b\u009bc')).toBe('"a<U+0000>b<U+009B>c"');
      expect(q(' info')).toBe('" info"');
      expect(q('a  b')).toBe('"a  b"');
      // A line break is named like the rest (the second review): never a plain space.
      expect(q('a\nb')).toBe('"a<U+000A>b"');
      expect(q('plain-value_1.log')).toBe('plain-value_1.log');
      // Nothing a reader cannot see is left in the echo.
      expect(q(`a${ZW}‮\u001b\u{e0041}\u0007b`)).toMatch(/^[\x20-\x7e]+$/);
    }
  });

  it("check --log 'server.log<U+200B>' does not say 'no log file server.log' while server.log is there", async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'server.log'), 'nothing coded\n');
    for (const json of [false, true]) {
      const r = await runIn(root, ['check', '--no-types', '--log', `server.log${ZW}`, ...(json ? ['--json'] : [])]);
      expect(r.exit).toBe(2);
      const message = json ? (JSON.parse(r.out).message as string) : r.err.split('\n')[0];
      expect(message).not.toMatch(/no log file server\.log$/);
      expect(message).toMatch(/no log file "server\.log<U\+200B>"$/);
      expect(r.out + r.err).not.toContain(ZW);
    }
  });

  for (const [argv, key, value] of [
    [['info', '--cursor'], 'cursor', '2'],
    [['check', '--cursor'], 'cursor', '2'],
    [['verify', 'build', '--timeout'], 'timeout', '5'],
  ] as Array<[string[], string, string]>) {
    it(`forma ${argv.join(' ')} '${value}<U+200B>' shows the character it cannot print`, async () => {
      const r = await runIn(makeStack(tempDir()), [...argv, `${value}${ZW}`]);
      expect(r.exit).toBe(2);
      expect(r.err.split('\n')[0]).toBe(`forma: invalid ${key}: "${value}${MARK}" is not a whole number (0, 1, 2 ...)`);
      expect(r.err).not.toContain(`"${value}" is not a whole number`);
      const json = await runIn(makeStack(tempDir()), [...argv, `${value}${ZW}`, '--json']);
      expect(JSON.parse(json.out).message).toBe(`invalid ${key}: "${value}${MARK}" is not a whole number (0, 1, 2 ...)`);
    });
  }

  it('a number flag with an escape, a bidi control or a tag character names it', () => {
    expect(flagError('2\u001b[31m')).toBe('invalid cursor: "2<U+001B>[31m" is not a whole number (0, 1, 2 ...)');
    expect(flagError('2‮')).toBe('invalid cursor: "2<U+202E>" is not a whole number (0, 1, 2 ...)');
    expect(flagError('\u{e0032}2')).toBe('invalid cursor: "<U+E0032>2" is not a whole number (0, 1, 2 ...)');
    // A space and an invisible character: not "spaces around the number" alone.
    expect(flagError(` 2${ZW}`)).toBe('invalid cursor: " 2<U+200B>" is not a whole number (0, 1, 2 ...)');
  });

  it('docs: a slug or anchor with an invisible character is not echoed as the plain one', async () => {
    const root = makeStack(tempDir());
    const slug = await runIn(root, ['docs', `core-api${ZW}`]);
    expect(slug.exit).toBe(2);
    expect(slug.err).not.toMatch(/no document core-api in/);
    expect(slug.err).toContain(`no document "core-api${MARK}" in the Forma`);
    const anchor = await runIn(root, ['docs', `routing#a${ZW}b`]);
    expect(anchor.exit).toBe(2);
    expect(anchor.err).not.toMatch(/no section #ab in/);
    expect(anchor.err).toContain(`no section "#a${MARK}b" in routing`);
  });

  it('explain: a known code with an invisible character is not called an unknown code under its plain name', async () => {
    const root = makeStack(tempDir());
    expect((await runIn(root, ['explain', 'BUILD-610'])).exit).toBe(0);
    const r = await runIn(root, ['explain', `BUILD-610${ZW}`]);
    expect(r.exit).toBe(2);
    expect(r.err).not.toContain('unknown code "BUILD-610" in');
    expect(r.err).toContain(`unknown code "BUILD-610${MARK}" in`);
  });

  it('an unknown command, flag or argument is echoed as given: padding kept, invisible characters shown', async () => {
    const root = makeStack(tempDir());
    const command = await runIn(root, [`info${ZW}`]);
    expect(command.exit).toBe(2);
    expect(command.err.split('\n')[0]).toBe(`forma: unknown command "info${MARK}"`);
    const padded = await runIn(root, [' info']);
    expect(padded.err.split('\n')[0]).toBe('forma: unknown command " info"');
    const flag = await runIn(root, ['info', `--json${ZW}`]);
    expect(flag.exit).toBe(2);
    expect(flag.err.split('\n')[0]).toBe(`forma: unknown flag "--json${MARK}" for forma info`);
    const extra = await runIn(root, ['info', `x${ZW}`]);
    expect(extra.exit).toBe(2);
    expect(extra.err.split('\n')[0]).toBe(`forma: forma info takes no argument "x${MARK}"`);
  });
});

// The second review of #260 (FX-R2-B2b): a blank that is not U+0020 is a
// visible character, so the strip leaves it, and the echo held it raw:
// `check --log 'my<U+00A0>log.txt'` beside a `my log.txt` answered
// `no log file "my log.txt"`, the name of the file that is there. An echo
// names every space look-alike (the space separators other than the plain
// space, the blank braille pattern) and a tab or line break, as it names
// what cannot be seen. Only U+0020 is echoed as a space.
describe('BB-049 (review 2): a space look-alike is never echoed as a plain space', () => {
  const NBSP = ' ';
  const LOOKALIKES: Array<[string, string]> = [
    [' ', '<U+00A0>'],
    [' ', '<U+1680>'],
    [' ', '<U+2000>'],
    [' ', '<U+2007>'],
    [' ', '<U+2009>'],
    [' ', '<U+200A>'],
    [' ', '<U+202F>'],
    [' ', '<U+205F>'],
    ['　', '<U+3000>'],
    ['⠀', '<U+2800>'],
    ['​', '<U+200B>'],
    ['\t', '<U+0009>'],
    ['\n', '<U+000A>'],
    ['\r', '<U+000D>'],
    ['\u0085', '<U+0085>'],
    [' ', '<U+2028>'],
    [' ', '<U+2029>'],
  ];

  it('quoteExact and quoteArg name each look-alike, and keep the plain space', () => {
    for (const q of [quoteExact, quoteArg]) {
      for (const [ch, name] of LOOKALIKES) {
        expect(q(`my${ch}log.txt`), name).toBe(`"my${name}log.txt"`);
        expect(q(`my${ch}log.txt`), name).not.toBe('"my log.txt"');
      }
      expect(q('my log.txt')).toBe('"my log.txt"');
      expect(q(' a  b ')).toBe('" a  b "');
      // Nothing but printable ASCII is left of a value made of blanks.
      expect(q(LOOKALIKES.map(([ch]) => `a${ch}`).join(''), 400)).toMatch(/^[\x20-\x7e]+$/);
    }
  });

  for (const [ch, name] of LOOKALIKES.filter(([c]) => [' ', ' ', ' ', '　', '​', '\t'].includes(c))) {
    it(`check --log 'my${name}log.txt' does not say 'no log file "my log.txt"' while my log.txt is there`, async () => {
      const root = makeCheckApp(tempDir());
      write(path.join(root, 'my log.txt'), 'nothing coded\n');
      for (const json of [false, true]) {
        const r = await runIn(root, ['check', '--no-types', '--log', `my${ch}log.txt`, ...(json ? ['--json'] : [])]);
        expect(r.exit).toBe(2);
        const message = json ? (JSON.parse(r.out).message as string) : r.err.split('\n')[0];
        // Integration with BB-038 (#259): a C0 control character in the log path
        // (the tab) is refused before any file-system call, with the same exact echo.
        const sentence = ch === '\t' ? `the log path "my${name}log.txt" holds a control character; forma reads no such path` : `no log file "my${name}log.txt"`;
        expect(message.endsWith(sentence), message).toBe(true);
        expect(message).not.toContain('my log.txt');
        expect(r.out + r.err).not.toContain(ch);
      }
    });
  }

  it('the MCP door names the look-alike in a log path too', async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'my log.txt'), 'nothing coded\n');
    const client = await connect(root);
    for (const [ch, name] of LOOKALIKES.slice(0, 2)) {
      const result = await call(client, 'check', { log: `my${ch}log.txt`, noTypes: true });
      expect(result.isError).toBe(true);
      const head = textOf(result).split('\n')[0];
      expect(head.endsWith(`no log file "my${name}log.txt"`), head).toBe(true);
      expect(textOf(result)).not.toContain(ch);
      expect((result.structuredContent as { message: string }).message).toBe(`no log file "my${name}log.txt"`);
    }
  });

  it('a number flag with a look-alike beside the digits names it, and does not call it a space', async () => {
    expect(flagError(`2${NBSP}`)).toBe('invalid cursor: "2<U+00A0>" is not a whole number (0, 1, 2 ...)');
    expect(flagError('　2')).toBe('invalid cursor: "<U+3000>2" is not a whole number (0, 1, 2 ...)');
    expect(flagError('2\t')).toBe('invalid cursor: "2<U+0009>" is not a whole number (0, 1, 2 ...)');
    // The plain space is still told as padding.
    expect(flagError(' 2')).toBe('invalid cursor: " 2" has spaces around the number; pass plain digits');
    const r = await runIn(makeStack(tempDir()), ['verify', 'build', '--timeout', `5${NBSP}`]);
    expect(r.exit).toBe(2);
    expect(r.err.split('\n')[0]).toBe('forma: invalid timeout: "5<U+00A0>" is not a whole number (0, 1, 2 ...)');
  });

  it('a target, a command or a flag with a look-alike is echoed with its name', async () => {
    const root = makeStack(tempDir());
    const slug = await runIn(root, ['docs', `core${NBSP}api`]);
    expect(slug.exit).toBe(2);
    expect(slug.err).toContain('no document "core<U+00A0>api" in the Forma');
    const anchor = await runIn(root, ['docs', 'routing#a b']);
    expect(anchor.exit).toBe(2);
    expect(anchor.err).toContain('"#a<U+202F>b"');
    const code = await runIn(root, ['explain', `BUILD${NBSP}610`]);
    expect(code.exit).toBe(2);
    expect(code.err).toContain('<U+00A0>');
    const command = await runIn(root, [`info${NBSP}x`]);
    expect(command.err.split('\n')[0]).toBe('forma: unknown command "info<U+00A0>x"');
    const flag = await runIn(root, ['info', '--json ']);
    expect(flag.err.split('\n')[0]).toBe('forma: unknown flag "--json<U+2007>" for forma info');
    for (const r of [slug, anchor, code, command, flag]) expect(r.out + r.err).not.toMatch(/[   ]/);
  });
});

// The third review of #260 (FX-R2-B2c), ruled in FX-R2-B2e: `forma docs
// --search` tells the truth about what it searched. A no-break space in the
// query was printed raw ('the<U+00A0>app' read as "the app": 0 sections, a
// false sentence beside "the app": 37 sections); then the echo named it while
// the count was for another string (" the  app ": 37 sections, the count of
// "the app"). The rule: the query is normalized before the search (unsafe
// characters stripped; every space separator, tab and line break a plain
// space; runs folded; both ends trimmed), and the echo is that normalized
// query, the string that was searched.
describe('BB-049 (review 3): docs --search echoes the query it searched', () => {
  /** A query, and the string that is searched and echoed for it. */
  const SAME_AS_THE_APP: Array<[string, string]> = [
    ['the\u00a0app', 'U+00A0'],
    ['the\u2007app', 'U+2007'],
    ['the\u202fapp', 'U+202F'],
    ['the\u3000app', 'U+3000'],
    ['the\u2009app', 'U+2009'],
    ['the\u1680app', 'U+1680'],
    ['the\tapp', 'a tab'],
    ['the\napp', 'a line feed'],
    ['the\r\napp', 'CR LF'],
    ['the\u2028app', 'U+2028'],
    [' the  app ', 'padding and a run of spaces'],
    ['\u00a0the \u3000\tapp\u2007', 'a mixed run and look-alikes at both ends'],
    ['the\u001b[31m app\u001b[0m', 'a colour sequence'],
  ];
  const line = (out: string) => out.split('\n')[1];

  it('the shell door: a look-alike, a tab, a line break or padding searches and echoes "the app"', async () => {
    const root = makeStack(tempDir());
    const plain = await runIn(root, ['docs', '--search', 'the app']);
    expect(plain.exit).toBe(0);
    expect(line(plain.out)).toMatch(/^forma docs --search "the app": [1-9]\d* sections?$/);
    const plainJson = JSON.parse((await runIn(root, ['docs', '--search', 'the app', '--json'])).out);
    for (const [query, name] of SAME_AS_THE_APP) {
      const text = await runIn(root, ['docs', '--search', query]);
      expect(text.exit, name).toBe(0);
      // The same sentence as the plain query: the same echo and the same count.
      expect(line(text.out), name).toBe(line(plain.out));
      expect(text.out, name).toBe(plain.out);
      const json = JSON.parse((await runIn(root, ['docs', '--search', query, '--json'])).out);
      expect(json.query, name).toBe('the app');
      expect(json.total, name).toBe(plainJson.total);
      expect(json.hits, name).toEqual(plainJson.hits);
    }
  });

  it('a character that is stripped is not a space: the echo is the joined word that was searched', async () => {
    const root = makeStack(tempDir());
    const joined = JSON.parse((await runIn(root, ['docs', '--search', 'theapp', '--json'])).out);
    for (const ch of ['\u200b', '\u2060', '\u00ad', '\u202e']) {
      const text = await runIn(root, ['docs', '--search', `the${ch}app`]);
      expect(line(text.out)).toBe(`forma docs --search "theapp": ${joined.total} section${joined.total === 1 ? '' : 's'}`);
      expect(text.out).not.toContain(ch);
      const json = JSON.parse((await runIn(root, ['docs', '--search', `the${ch}app`, '--json'])).out);
      expect(json.query).toBe('theapp');
      expect(json.total).toBe(joined.total);
    }
  });

  it('the MCP door searches and echoes the same string', async () => {
    const client = await connect(makeStack(tempDir()));
    const plain = await call(client, 'docs', { search: 'the app' });
    const total = (plain.structuredContent as { total: number }).total;
    expect(total).toBeGreaterThan(0);
    for (const query of ['the\u00a0app', 'the\u3000app', 'the\tapp', ' the  app ']) {
      const result = await call(client, 'docs', { search: query });
      expect(result.isError).not.toBe(true);
      expect(textOf(result)).toBe(textOf(plain));
      expect(result.structuredContent as { query: string; total: number }).toMatchObject({ query: 'the app', total });
    }
    const joined = await call(client, 'docs', { search: 'the\u200bapp' });
    expect((joined.structuredContent as { query: string }).query).toBe('theapp');
  });

  // D66(e), the floor (FORMA-400 item 1): the 2-character floor is on the
  // normalized query, the string that is searched. 'a<U+00A0>' searches "a",
  // so it is refused exactly as 'a' is; a query of blanks only searches
  // nothing and is refused too. Neither answers '"...": 0 sections'.
  const UNDER_THE_FLOOR: Array<[string, string]> = [
    ['a\u00a0', 'a and U+00A0'],
    ['\u00a0a', 'U+00A0 and a'],
    ['a ', 'a and a space'],
    ['a\t', 'a and a tab'],
    ['a\u2800', 'a and the blank braille pattern'],
    ['a\u200b', 'a and a zero-width space'],
    ['\u00a0'.repeat(100), '100 no-break spaces'],
    [' \u3000\t\u2007 ', 'mixed blanks'],
    ['  ', 'two spaces'],
    ['\u2800\u2800', 'two blank braille patterns'],
    ['\u200b\u200b\u200b', 'three zero-width spaces'],
  ];

  it('the shell door: a query under 2 characters once normalized is refused exactly as "a" is', async () => {
    const root = makeStack(tempDir());
    const plain = await runIn(root, ['docs', '--search', 'a']);
    expect(plain.exit).toBe(2);
    expect(plain.err.split('\n')[0]).toBe('forma: invalid search: it must be at least 2 characters');
    const plainJson = await runIn(root, ['docs', '--search', 'a', '--json']);
    for (const [query, name] of UNDER_THE_FLOOR) {
      const text = await runIn(root, ['docs', '--search', query]);
      expect(text.exit, name).toBe(2);
      expect(text.out, name).toBe(plain.out);
      expect(text.err, name).toBe(plain.err);
      expect(text.out + text.err, name).not.toMatch(/: 0 sections/);
      const json = await runIn(root, ['docs', '--search', query, '--json']);
      expect(json.exit, name).toBe(2);
      expect(json.out, name).toBe(plainJson.out);
    }
  });

  it('the MCP door refuses the same queries exactly as it refuses "a"', async () => {
    const client = await connect(makeStack(tempDir()));
    const plain = await call(client, 'docs', { search: 'a' });
    expect(plain.isError).toBe(true);
    expect(textOf(plain).split('\n')[0]).toBe('forma: invalid search for docs: it must be at least 2 characters');
    for (const [query, name] of UNDER_THE_FLOOR) {
      const result = await call(client, 'docs', { search: query });
      expect(result.isError, name).toBe(true);
      expect(textOf(result), name).toBe(textOf(plain));
      expect(result.structuredContent, name).toEqual(plain.structuredContent);
    }
  });

  it('U+2800 (blank braille) is a blank in the normalization: it searches and echoes as a space', async () => {
    const root = makeStack(tempDir());
    const plain = await runIn(root, ['docs', '--search', 'the app']);
    for (const query of ['the\u2800app', '\u2800the \u2800 app\u2800']) {
      const text = await runIn(root, ['docs', '--search', query]);
      expect(text.exit).toBe(0);
      expect(text.out).toBe(plain.out);
      const json = JSON.parse((await runIn(root, ['docs', '--search', query, '--json'])).out);
      expect(json.query).toBe('the app');
    }
    const client = await connect(root);
    const viaMcp = await call(client, 'docs', { search: 'the\u2800app' });
    expect((viaMcp.structuredContent as { query: string }).query).toBe('the app');
  });

  it('a query that keeps 2 characters once normalized is searched', async () => {
    const root = makeStack(tempDir());
    for (const [query, echo] of [['a\u00a0b', 'a b'], ['\u00a0ab\u2800', 'ab'], [' a  b ', 'a b']]) {
      const r = await runIn(root, ['docs', '--search', query, '--json']);
      expect(r.exit, echo).toBe(0);
      expect(JSON.parse(r.out).query, echo).toBe(echo);
    }
  });

  it('no answer holds a raw look-alike or invisible character', async () => {
    const root = makeStack(tempDir());
    for (const [query] of SAME_AS_THE_APP) {
      const text = await runIn(root, ['docs', '--search', query]);
      const json = await runIn(root, ['docs', '--search', query, '--json']);
      // eslint-disable-next-line no-control-regex
      expect(text.out + json.out).not.toMatch(/[\u00a0\u1680\u2007\u2009\u202f\u3000\u2028\t\r\x1b]/);
    }
  });
});

describe('BB-049 (review 3): a cap never cuts inside a <U+XXXX> name', () => {
  const NAME = /<U\+[0-9A-F]{4,6}>/g;
  /** What is left of a capped text once its whole names are taken out holds no piece of one. */
  const noPiece = (text: string) => expect(text.replace(NAME, ''), text).not.toMatch(/<U?\+?[0-9A-F]*…|…[0-9A-F]*>/);

  it('cap cuts before the name', () => {
    expect(cap('ab<U+00A0>cd', 5)).toBe('ab…');
    expect(cap('ab<U+00A0>cd', 10)).toBe('ab…');
    expect(cap('ab<U+00A0>cd', 11)).toBe('ab<U+00A0>…');
    expect(cap('<U+10FFFF><U+10FFFF>', 12)).toBe('<U+10FFFF>…');
    expect(cap('<U+00A0><U+00A0><U+00A0>', 20)).toBe('<U+00A0><U+00A0>…');
    expect(cap('<U+00A0>', 4)).toBe('…');
    const names = '<U+00A0>x<U+E0001><U+10FFFF> y<U+0009>'.repeat(4);
    for (let max = 1; max <= Array.from(names).length + 1; max++) {
      const cut = cap(names, max);
      expect(Array.from(cut).length).toBeLessThanOrEqual(max);
      noPiece(cut);
    }
  });

  it('a text that holds no name is cut where it was', () => {
    expect(cap('abcdefgh', 5)).toBe('abcd…');
    expect(cap('a<b c d e f', 4)).toBe('a<b…');
    expect(cap('if a <U and b', 9)).toBe('if a <U …');
    expect(cap('x <U+00A0 y z', 8)).toBe('x <U+00…');
    expect(cap('abc', 5)).toBe('abc');
  });

  it('capKeepEnd cuts after the name', () => {
    expect(capKeepEnd('ab<U+00A0>cd', 5)).toBe('…cd');
    expect(capKeepEnd('ab<U+00A0>cd', 11)).toBe('…<U+00A0>cd');
    expect(capKeepEnd('abcdefgh', 5)).toBe('…efgh');
    const names = '<U+00A0>x<U+E0001><U+10FFFF> y<U+0009>'.repeat(4);
    for (let max = 1; max <= Array.from(names).length + 1; max++) {
      const cut = capKeepEnd(names, max);
      expect(Array.from(cut).length).toBeLessThanOrEqual(max);
      noPiece(cut);
    }
  });

  it('an echo of a value made of look-alikes ends on a whole name', () => {
    expect(quoteExact('\u00a0'.repeat(30), 20)).toBe('"<U+00A0><U+00A0>…"');
    expect(quoteArg(`--x${'\u200b'.repeat(30)}`)).toMatch(/^"--x(?:<U\+200B>)+…"$/);
  });
});
