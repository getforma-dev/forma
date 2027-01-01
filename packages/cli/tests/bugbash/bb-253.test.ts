// BB-253 (3.2.5 bug hunt, B.3): an import leads to a folder outside the app
// root, and only that folder's package.json names the source. check said "forma
// found no file for it" of a file that the build bundles (by an alias), or
// nothing at all (by a relative path). What is there is outside, whatever is in
// it: the folder is named, as a file there is, and nothing in it is read.

import { describe, expect, it } from 'vitest';
import { build, check, DOORS, lintApp, READ_ONCE, tsconfig, type Given } from '../lint-app.js';

/** A text of a file outside the root, which no answer may hold. */
const SECRET = 'ghpFAKE0123456789';
/** <temp>/packages/clock, from admin/ and from admin/src/home/. */
const CLOCK = '../../../packages/clock';
const FROM_HOME = `../../${CLOCK}`;
const MAIN = { [`${CLOCK}/package.json`]: JSON.stringify({ name: '@acme/clock', description: SECRET, main: 'src/clock.tsx' }), [`${CLOCK}/src/clock.tsx`]: READ_ONCE };
const ALIAS = { 'tsconfig.json': tsconfig({ paths: { '@shared/*': ['../../../packages/*'] } }) };

const importing = (from: string) => `import * as all from '${from}';\nconsole.log(all);\n`;
const bundled = { files: [`${CLOCK}/src/clock.tsx`] };
const skipped = (name: string) => [expect.stringMatching(new RegExp(`^lint layer skipped "<outside-root>/${name}".*outside the app root`))];

describe.each(DOORS)('BB-253, %s: a folder outside the app root is named, and not read', (_door, door) => {
  it.each<[string, string, Given]>([
    ['by a relative path', FROM_HOME, { files: MAIN }],
    ['by a relative path that ends in a slash', `${FROM_HOME}/`, { files: MAIN }],
    ['by an alias', '@shared/clock', { files: { ...MAIN, ...ALIAS } }],
    ["by tsconfig's baseUrl", 'packages/clock', { files: { ...MAIN, 'tsconfig.json': tsconfig({ baseUrl: '../../..' }) } }],
    ['by a link in the app', '../clock', { files: MAIN, links: { 'src/clock': `../${CLOCK}` } }],
    ['with an index that its package.json passes over', '@shared/clock', { files: { ...MAIN, ...ALIAS, [`${CLOCK}/index.tsx`]: READ_ONCE } }],
  ])('%s', async (_how, from, given) => {
    const root = lintApp(importing(from), given);
    expect(await build(root)).toEqual(bundled);
    const r = await check(root, door);
    expect(r).toMatchObject({ read: [], found: [], unread: skipped('clock') });
    expect(JSON.stringify(r.data)).not.toContain(SECRET);
  });
});

describe('BB-253: what is said of an import from outside is true', () => {
  // FORMA-586: the alias was "no findings" while forma alone judged what an alias leads to. esbuild judges it now, and the build fails on both.
  it.each([
    ["an alias, which is the page's CHECK-001 too", '@shared/clock', ['CHECK-001']],
    ["a relative path, which is the page's CHECK-001 too", FROM_HOME, ['CHECK-001']],
  ])('a folder that holds nothing for the build is there all the same: %s', async (_how, from, codes) => {
    const root = lintApp(importing(from), { files: { ...ALIAS, [`${CLOCK}/readme.md`]: '' } });
    expect(await build(root)).toEqual({ errors: [`Could not resolve "${from}"`] });
    const r = await check(root);
    expect(r.unread).toEqual(skipped('clock'));
    expect(r.found.map(([code]) => code)).toEqual(codes);
  });

  it('a folder that npm links as a package too has the one line of the package', async () => {
    const root = lintApp(`${importing('@shared/clock')}export * from '@acme/clock';\n`, { files: { ...MAIN, ...ALIAS }, links: { 'node_modules/@acme/clock': `../../${CLOCK}` } });
    expect(await build(root)).toEqual(bundled);
    expect((await check(root)).unread).toEqual([expect.stringMatching(/package @acme\/clock .*outside the app root/)]);
  });

  // FORMA-586: it was a line, "forma found no file for it". The build's own esbuild says it now, as a finding.
  it('an alias to a place where nothing is there is CHECK-001, with no line', async () => {
    const root = lintApp(importing('@shared/gone'), { files: { ...MAIN, ...ALIAS } });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "@shared/gone"'] });
    expect(await check(root)).toMatchObject({ found: [['CHECK-001', 'admin/src/home/app.tsx', 1, 22, 'Could not resolve "@shared/gone"']], unread: [] });
  });

  it('control: the build goes on to the next target of an alias, and so does the lint', async () => {
    const root = lintApp(importing('@two/clock'), { files: { 'tsconfig.json': tsconfig({ paths: { '@two/*': ['../../../packages/*', './src/*'] } }), [`${CLOCK}/readme.md`]: '', 'src/clock.tsx': READ_ONCE } });
    expect(await build(root)).toEqual({ files: ['src/clock.tsx'] });
    expect(await check(root)).toMatchObject({ read: ['src/clock.tsx'], unread: [] });
  });

  it('control: an installed package with the name of a folder on baseUrl', async () => {
    const root = lintApp("import 'packages';\n", { files: { ...MAIN, 'tsconfig.json': tsconfig({ baseUrl: '../../..' }), 'node_modules/packages/index.js': '' } });
    expect(await build(root)).toEqual({ files: ['node_modules/packages/index.js'] });
    expect((await check(root)).unread).toEqual([]);
  });

  // FORMA-586 (review, m2): a style sheet outside the app got no line while only scripts were named. It is left out of the bundle, not read, so it is named as any file there is.
  it('control: an import that the build drops, and a file that esbuild reads as text, get no line; a style sheet that is left out has its own', async () => {
    const root = lintApp(`import { type Shape } from '${FROM_HOME}';\nimport '@shared/clock/sheet.css';\nimport words from '@shared/clock/words.md' with { type: 'text' };\nconsole.log(words);\n`, {
      files: { ...MAIN, ...ALIAS, [`${CLOCK}/sheet.css`]: 'p { color: red }', [`${CLOCK}/words.md`]: 'hi' },
    });
    expect(await build(root)).toEqual({ files: [`${CLOCK}/sheet.css`, expect.stringContaining(`${CLOCK}/words.md`)] });
    expect(await check(root)).toMatchObject({ found: [['CHECK-104', 'admin/src/home/app.tsx', 2, 8, expect.any(String)]], unread: [expect.stringMatching(/^lint layer skipped "<outside-root>\/sheet\.css".*outside the app root/)] });
  });
});
