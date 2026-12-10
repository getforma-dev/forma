// BB-044 (bug bash stage 1 round 2, T3.3): an app root whose name the strip
// changes (two spaces in a row, a tab, a zero-width character, an escape) is
// still the app root. renderMessage strips the text before it relativizes
// paths, so the root must be matched in its stripped spelling too; a file
// inside it is never named <outside-root>/<basename>.

import path from 'node:path';
import { realpathSync } from 'node:fs';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { checkCommand } from '../../src/commands/check.js';
import { parseServerOutput } from '../../src/core/bind-parse.js';
import { renderMessage } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const POSIX = process.platform !== 'win32';
/** BB-010's folder name: a terminal escape, an OSC title with BEL, a bidi override and a zero-width space. */
const ESC_NAME = 'r\u001b[2J\u001b]0;pwn\u0007‮evil​';

const ROOTS: Array<[string, string]> = [
  ['two spaces in a row', '/t/my  app/app'],
  ['three spaces, twice', '/t/my   own   app/app'],
  ['a tab', '/t/my\tapp/app'],
  ['a zero-width space', '/t/my​app/app'],
  ["BB-010's escape name", `/t/${ESC_NAME}/app`],
  ['a segment that ends in a space', '/t/my app /app'],
  ['a line break', '/t/my\napp/app'],
];

describe.runIf(POSIX)('BB-044: a root the strip changes is still the root', () => {
  for (const [what, root] of ROOTS) {
    it(`${what}: a file inside the root is root-relative`, () => {
      const text = `BUILD-610 ${root}/admin/src/home/app.tsx:3:38: x`;
      expect(renderMessage(text, { root })).toBe('BUILD-610 admin/src/home/app.tsx:3:38: x');
    });
  }

  it('the root itself is ".", and a sibling whose name starts like the root stays outside', () => {
    const root = '/t/my  app/app';
    expect(renderMessage(`in ${root} now`, { root })).toBe('in . now');
    expect(renderMessage(`at ${root}2/x.tsx`, { root })).toBe('at <outside-root>/x.tsx');
  });

  it('an alias the strip changes is matched too, the longest spelling first', () => {
    const ctx = { root: '/real/app', aliases: ['/t/my  link', '/t/my  link/deeper  one'] };
    expect(renderMessage('a /t/my  link/admin/a.tsx:1:2 b /t/my  link/deeper  one/admin/b.tsx', ctx)).toBe('a admin/a.tsx:1:2 b admin/b.tsx');
  });

  it('a root the strip does not change renders as before', () => {
    const root = '/t/my app/app';
    expect(renderMessage(`failed at ${root}/src/main.rs:3 and ${root}/admin/src/home/app.tsx`, { root })).toBe('failed at src/main.rs:3 and admin/src/home/app.tsx');
    expect(renderMessage('from /home/someone/secret/lib.ts:3', { root })).toBe('from <outside-root>/lib.ts:3');
  });

  it('forma check on an app under "my  app": the compiler finding names the file inside the root', async () => {
    const root = makeCheckApp(path.join(tempDir(), 'my  app', 'app'), { home: "import { mount } from '@getforma/core';\n// throw: BUILD-610 2 1 bad props\n" });
    const r = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
    const finding = r.data.diagnostics.find((d) => d.code === 'BUILD-610');
    expect(finding?.file).toBe('admin/src/home/app.tsx');
    expect(finding?.message).toContain('admin/src/home/app.tsx:2:1');
    expect(JSON.stringify(r.data)).not.toContain('<outside-root>');
  });
});

// The review of #260 (FX-R2-B2): two leftovers of matching the root's folded
// spelling. The root is taken out of the text before the fold instead.
describe.runIf(POSIX)('BB-044 (review): the root is matched before the fold', () => {
  it('a root that ends in a space, named last in a text, is still relativized', () => {
    const root = '/t/app ';
    expect(renderMessage('cwd is /t/app ', { root })).toBe('cwd is .');
    expect(renderMessage('cwd is /t/app \n', { root })).toBe('cwd is .');
    expect(renderMessage('read /t/app /admin/a.tsx:1:2', { root })).toBe('read admin/a.tsx:1:2');
    // Another folder whose name only starts like the root is not the root.
    expect(renderMessage('read /t/app then/x.ts', { root })).not.toContain('. then');
  });

  it('a sibling folder under a root with double spaces is never taken as inside the root', () => {
    const root = '/t/my  app';
    expect(renderMessage('read /t/my app/secret/x.ts', { root })).toBe('read <outside-root>/x.ts');
    expect(renderMessage('read /t/my  app/admin/src/a.tsx:1:2 and /t/my app/secret/x.ts', { root })).toBe('read admin/src/a.tsx:1:2 and <outside-root>/x.ts');
    expect(renderMessage('read /t/my   app/secret/x.ts', { root })).toBe('read <outside-root>/x.ts');
    // The other way round: a root with one space, a sibling with two.
    expect(renderMessage('read /t/my app/admin/a.tsx and /t/my  app/secret/x.ts', { root: '/t/my app' })).toBe('read admin/a.tsx and <outside-root>/x.ts');
  });

  it('a root with a run of spaces and a zero-width character, and a file URL under it', () => {
    const root = '/t/my  ​app';
    expect(renderMessage(`BUILD-610 ${root}/admin/src/home/app.tsx:3:38: x`, { root })).toBe('BUILD-610 admin/src/home/app.tsx:3:38: x');
    expect(renderMessage('in file:///t/my  app/admin/x.tsx:2', { root: '/t/my  app' })).toBe('in admin/x.tsx:2');
  });
});

// The second review of #260 (FX-R2-B2b): the root was matched in its stripped
// spelling, so a sibling folder with that very name (`myapp` beside
// `my<U+200B>app`) read as inside the root. The root is matched while the
// text still holds what the strip removes. (`check --log` trims a log line
// before it reads it, as main does: a root that ends in a space, named last
// on a line, prints absolute. The third review's tests below say why.)
describe.runIf(POSIX)('BB-044 (review 2): the root is matched as it is written', () => {
  const ZW = '​';

  it('a sibling whose name is the stripped spelling of the root is never taken as inside the root', () => {
    const root = `/t/my${ZW}app`;
    expect(renderMessage('read /t/myapp/secret.ts', { root })).toBe('read <outside-root>/secret.ts');
    expect(renderMessage(`read ${root}/admin/a.tsx:1:2 and /t/myapp/secret.ts`, { root })).toBe('read admin/a.tsx:1:2 and <outside-root>/secret.ts');
    expect(renderMessage('cwd is /t/myapp', { root })).toBe('cwd is /t/myapp');
    expect(renderMessage(`cwd is ${root}`, { root })).toBe('cwd is .');
    // A tab in the root's name, a space in the sibling's.
    expect(renderMessage('read /t/my\tapp/admin/a.tsx, then /t/my app/secret/x.ts', { root: '/t/my\tapp' })).toBe('read admin/a.tsx, then <outside-root>/x.ts');
    // A terminal escape in the root's name.
    expect(renderMessage('read /t/a\u001b[2Jpp/admin/a.tsx, then /t/app/secret.ts', { root: '/t/a\u001b[2Jpp' })).toBe('read admin/a.tsx, then <outside-root>/secret.ts');
  });

  it('the other way round: a sibling that strips to the root is never taken as inside it', () => {
    const root = '/t/myapp';
    expect(renderMessage(`read /t/myapp/admin/a.tsx, then /t/my${ZW}app/secret.ts`, { root })).toBe('read admin/a.tsx, then <outside-root>/secret.ts');
    expect(renderMessage('read /t/my‮app/secret.ts', { root })).toBe('read <outside-root>/secret.ts');
    expect(renderMessage('read /t/my\tapp/secret/x.ts', { root: '/t/my app' })).toBe('read <outside-root>/x.ts');
  });

  it('a coloured text still gives up its root', () => {
    const root = '/t/app';
    expect(renderMessage('cwd is \u001b[1m/t/app\u001b[0m', { root })).toBe('cwd is .');
    expect(renderMessage('\u001b[31m/t/app/admin/a.tsx\u001b[0m:1:2', { root })).toBe('admin/a.tsx:1:2');
  });

  it('check --log: a file under a root that ends in a space is root-relative', async () => {
    const root = makeCheckApp(path.join(tempDir(), 'e', 'app '));
    const real = realpathSync(root);
    expect(real.endsWith('/e/app ')).toBe(true);
    const log = `FRAME-204 read ${real}/admin/src/home/app.tsx \n`;
    let out = '';
    await run(['check', '--log', '-', '--no-types', '--json'], {
      cwd: root,
      reexec: false,
      stdout: { write: (s: string) => (out += s) },
      stderr: { write: () => true },
      stdin: Readable.from([Buffer.from(log)]),
    });
    const data = JSON.parse(out) as { diagnostics: Array<{ code: string; message: string }> };
    expect(data.diagnostics.find((d) => d.code === 'FRAME-204')?.message).toBe('read admin/src/home/app.tsx');
    expect(out).not.toContain('/e/app');
  });
});

// The third review of #260 (FX-R2-B2c): keeping a log line's trailing space
// for the root's sake broke two behaviours main has. The log parsers trim the
// whole line again.
describe('BB-044 (review 3): a log line is trimmed whole before it is read', () => {
  const ctx = { manifest: null, config: null, root: '/t/app' };
  const LOAD = 'route /x: IR file a.ir: LOAD-102 nothing here';

  for (const [what, end] of [
    ['CR CR LF', '\r\r\n'],
    ['a lone CR at the end of the input', '\r'],
    ['U+2028', '\u2028'],
  ]) {
    it(`a LOAD line that ends in ${what} keeps its route and its IR file`, () => {
      const found = parseServerOutput('', `${LOAD}${end}`, ctx);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ code: 'LOAD-102', message: 'IR file a.ir: nothing here', route: '/x' });
    });
  }

  it('lines that differ only in the blanks at their end are one finding', () => {
    const found = parseServerOutput('', ['FRAME-104 cwd is x', 'FRAME-104 cwd is x ', 'FRAME-104 cwd is x\t'].join('\n'), ctx);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ code: 'FRAME-104', message: 'cwd is x' });
  });
});

// The third review of #260 (FX-R2-B2c), a nit: every terminal escape was cut
// from a text before the root was looked for, so a sibling whose name is the
// root's with an escape in it (`a<ESC>[2Jpp` beside `app`) read as inside the
// root. Only a colour sequence (SGR, `ESC [ params m`) is cut before the
// match: a coloured path is still the path, and any other escape is part of
// the name the text wrote.
describe.runIf(POSIX)('BB-044 (review 3): a sibling that differs from the root by a terminal escape stays outside', () => {
  const root = '/t/app';
  const ESC = '\u001b';
  const CSI = '\u009b';

  it('an escape that is not a colour is never cut out of a path to make the root', () => {
    for (const seq of [`${ESC}[2J`, `${CSI}2J`, `${ESC}[H`, `${ESC}]0;t\u0007`, `${ESC}c`, `${ESC}[?25l`, `${ESC}[1K`]) {
      const said = renderMessage(`read /t/a${seq}pp/secret.ts`, { root });
      expect(said, JSON.stringify(seq)).not.toBe('read secret.ts');
      expect(said, JSON.stringify(seq)).toBe('read <outside-root>/secret.ts');
    }
    expect(renderMessage(`cwd is /t/a${ESC}[2Jpp`, { root })).not.toBe('cwd is .');
    expect(renderMessage(`cwd is /t/a${CSI}2Jpp`, { root })).not.toBe('cwd is .');
    // Beside the root's own file.
    expect(renderMessage(`read /t/app/admin/a.tsx:1:2, then /t/a${ESC}[2Jpp/secret.ts`, { root })).toBe('read admin/a.tsx:1:2, then <outside-root>/secret.ts');
    // An escape at the root's end, before the separator.
    expect(renderMessage(`read /t/app${ESC}[2J/secret.ts`, { root })).toBe('read <outside-root>/secret.ts');
  });

  it('a coloured path still gives up its root', () => {
    expect(renderMessage(`cwd is ${ESC}[1m/t/app${ESC}[0m`, { root })).toBe('cwd is .');
    expect(renderMessage(`${ESC}[31m/t/app/admin/a.tsx${ESC}[0m:1:2`, { root })).toBe('admin/a.tsx:1:2');
    expect(renderMessage(`${ESC}[1;38;5;196m/t/app/admin/a.tsx${ESC}[m:1:2`, { root })).toBe('admin/a.tsx:1:2');
    expect(renderMessage(`read /t/${ESC}[4mapp${ESC}[24m/admin/a.tsx`, { root })).toBe('read admin/a.tsx');
  });

  it('a root with an escape in its name is still the root, coloured or not', () => {
    const odd = `/t/a${ESC}[2Jpp`;
    expect(renderMessage(`read ${odd}/admin/a.tsx, then /t/app/secret.ts`, { root: odd })).toBe('read admin/a.tsx, then <outside-root>/secret.ts');
    expect(renderMessage(`read ${ESC}[31m${odd}/admin/a.tsx${ESC}[0m`, { root: odd })).toBe('read admin/a.tsx');
    // A root with a colour sequence in its name is matched on the text as given.
    const coloured = `/t/a${ESC}[31mpp`;
    expect(renderMessage(`read ${coloured}/admin/a.tsx, then /t/app/secret.ts`, { root: coloured })).toBe('read admin/a.tsx, then <outside-root>/secret.ts');
  });
});
