// BB-044 (bug bash stage 1 round 2, T3.3): an app root whose name the strip
// changes (two spaces in a row, a tab, a zero-width character, an escape) is
// still the app root. renderMessage strips the text before it relativizes
// paths, so the root must be matched in its stripped spelling too; a file
// inside it is never named <outside-root>/<basename>.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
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
    expect(renderMessage('read /t/my app/secret/x.ts and /t/my  app/admin/src/a.tsx:1:2', { root })).toBe('read <outside-root>/x.ts and admin/src/a.tsx:1:2');
    expect(renderMessage('read /t/my   app/secret/x.ts', { root })).toBe('read <outside-root>/x.ts');
    // The other way round: a root with one space, a sibling with two.
    expect(renderMessage('read /t/my  app/secret/x.ts and /t/my app/admin/a.tsx', { root: '/t/my app' })).toBe('read <outside-root>/x.ts and admin/a.tsx');
  });

  it('a root with a run of spaces and a zero-width character, and a file URL under it', () => {
    const root = '/t/my  ​app';
    expect(renderMessage(`BUILD-610 ${root}/admin/src/home/app.tsx:3:38: x`, { root })).toBe('BUILD-610 admin/src/home/app.tsx:3:38: x');
    expect(renderMessage('in file:///t/my  app/admin/x.tsx:2', { root: '/t/my  app' })).toBe('in admin/x.tsx:2');
  });
});
