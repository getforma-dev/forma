// BB-306 (3.2.7 bug hunt, round 4, A.1): where build.ts computes cssEntries (a
// list from another file, a .map), check does not know which style sheets it
// makes. It said nothing of one that a page imports, not even that it had not
// looked, and forma verify full said "done" while the app's own sheet was gone.
// It is a note now, and one info line in verify: never an error, since nobody
// knows. With computed entryPoints nobody looks at all, and CHECK-103 sent the
// reader to forma verify build, which passes: both say so now.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { explainOwnCode } from '../../src/commands/explain.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { installRealEsbuild } from '../check-fixtures.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp, type Given } from '../lint-app.js';
import { stubCargo, stackApp, tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const HOME = 'admin/src/home/app.tsx';
const IMPORT = "import '../extra.css';\n";
const SHEETS = { 'src/extra.css': '.extra { color: red }\n', 'src/app.css': 'p { margin: 0 }\n' };

/** An app whose build.ts has these options too, and these lines above its call; its pages are home and about. */
function app(home: string, options: string, { files = {}, ssr = false }: Given = {}, above = ''): string {
  const root = lintApp(home, { files: { ...SHEETS, ...files }, ssr });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", `outputDir: 'dist',\n  ${options}`).replace('await build(', `${above}await build(`));
  return root;
}
const said = (r: Awaited<ReturnType<typeof check>>) => r.data.diagnostics.map((d) => [d.code, d.severity, d.page, d.file, d.line, d.column, d.message]);
const IF = (css: string, who = 'check', name = "'../extra.css'", sheet = 'admin/src/extra.css') =>
  `${name} brings the style sheet ${sheet}, which takes the place of ${css} if cssEntries makes one by that name; ${who} cannot read cssEntries without running build.ts`;

/** Ways to write cssEntries that are not written out: the option, and what stands above the call. */
const COMPUTED: Array<[string, string, string?]> = [
  ['a list from another file', 'cssEntries: sheets,', "import { sheets } from './sheets';\n"],
  ['a .map', "cssEntries: ['home'].map((name) => ({ input: 'src/app.css', outfile: `${name}.css` })),"],
  ['a list with more in it', "cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }, ...more],", "const more = ['x'].map((name) => ({ input: `src/${name}.css`, outfile: `${name}.css` }));\n"],
  ['a call for an entry', "cssEntries: [sheet('home')],", "const sheet = (name: string) => ({ input: 'src/app.css', outfile: `${name}.css` });\n"],
];

describe('BB-306: cssEntries that check cannot read', () => {
  it.each(DOORS)('%s: a note at the import: which sheet, and whose place it takes if there is one', async (_door, door) => {
    for (const ssr of [false, true]) {
      const r = await check(app(IMPORT, COMPUTED[0][1], { ssr }, COMPUTED[0][2]), door);
      expect(said(r)).toEqual([['CHECK-104', 'note', 'home', HOME, 1, 8, IF('home.css')]]);
      expect(r.data).toMatchObject({ ok: true, done: false });
      expect(r.data.diagnostics[0].fix).toContain('in cssEntries of build.ts');
    }
  });

  it.each(COMPUTED)('%s', async (_what, options, above) => {
    expect(said(await check(app(IMPORT, options, {}, above)))).toEqual([['CHECK-104', 'note', 'home', HOME, 1, 8, IF('home.css')]]);
  });

  it("a package's script that brings the sheet, and the same import from two pages", async () => {
    const files = { 'node_modules/widget/index.js': "import './sheet.css';\nexport const widget = 1;\n", 'node_modules/widget/sheet.css': '.w {}\n', 'src/about/app.tsx': IMPORT };
    const r = await check(app("import { widget } from 'widget';\nconsole.log(widget);\n", COMPUTED[1][1], { files }));
    expect(said(r)).toEqual([
      ['CHECK-104', 'note', 'home', HOME, 1, 24, IF('home.css', 'check', "'widget'", 'admin/node_modules/widget/sheet.css')],
      ['CHECK-104', 'note', 'about', 'admin/src/about/app.tsx', 1, 8, IF('about.css')],
    ]);
  });

  it('control: no page imports a style sheet, so there is nothing to say', async () => {
    for (const [, options, above] of COMPUTED) expect((await check(app('export {};\n', options, {}, above))).data).toMatchObject({ ok: true, total: 0 });
  });

  it('a navigation group: the build stops at any sheet, whatever cssEntries makes, so it stays an error', async () => {
    const root = app(IMPORT, `${COMPUTED[1][1]}\n  navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],`, { files: { 'src/navigation.ts': 'export default () => {};\n' }, ssr: true });
    expect(said(await check(root)).map(([code, severity, , , , , message]) => [code, severity, message])).toEqual([['CHECK-104', 'error', "'../extra.css' brings the style sheet admin/src/extra.css into a navigation group: the build stops (BUILD-827)"]]);
  });
});

describe('BB-306: codeSplitting, by which no sheet takes the place of another', () => {
  const OWN = (outfile: string) => `cssEntries: [{ input: 'src/app.css', outfile: '${outfile}' }],`;
  const message = async (options: string) => said(await check(app(IMPORT, options))).map(([code, severity, , , , , text]) => [code, severity, text]);
  const UNLINKED = ['CHECK-104', 'note', "'../extra.css' brings the style sheet admin/src/extra.css, which no route links"];

  it('on, with cssEntries that are not read: one of them may have the rules of the sheet, and nothing is said (BB-327)', async () => {
    expect(await message(`${COMPUTED[1][1]}\n  codeSplitting: true,`)).toEqual([]);
  });

  it('not read: it takes the place of the one in cssEntries where it is off', async () => {
    const SPLIT = '\n  codeSplitting: Boolean(process.env.SPLIT),';
    expect(await message(`${OWN('home.css')}${SPLIT}`)).toEqual([
      ['CHECK-104', 'note', "'../extra.css' brings the style sheet admin/src/extra.css, which takes the place of home.css of cssEntries if codeSplitting is off; check cannot read codeSplitting without running build.ts"],
    ]);
    // None of cssEntries has the name of the page.
    expect(await message(`${OWN('app.css')}${SPLIT}`)).toEqual([UNLINKED]);
  });
});

describe('BB-306: entryPoints that check cannot read', () => {
  const COMPUTED_PAGES = `import { build } from '@getforma/build';

await build({
  app: 'fake',
  entryPoints: ['home'].map((name) => ({ entry: \`src/\${name}/app.tsx\`, outfile: \`\${name}.js\` })),
  cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }],
  routes: { '/': { js: ['home'], css: ['home'] } },
  outputDir: 'dist',
});
`;

  it.each(DOORS)('%s: CHECK-103 says that nobody looks at the style sheets that those pages import', async (_door, door) => {
    const root = app(IMPORT, '');
    write(path.join(root, 'admin/build.ts'), COMPUTED_PAGES);
    const r = await check(root, door);
    expect(said(r)).toEqual([['CHECK-103', 'note', '', 'admin/build.ts', 5, 3, expect.stringMatching(/^check could not find the pages statically: .*\(entryPoints\), so .*not checked; forma verify build runs the real build, but does not check the style sheets that they import \(CHECK-104\)$/)]]);
    expect(r.data.diagnostics[0].fix).toContain('CHECK-104');
  });

  it('control: a build() call without entryPoints, which the build refuses, has no word of style sheets', async () => {
    const root = app(IMPORT, '');
    write(path.join(root, 'admin/build.ts'), COMPUTED_PAGES.replace(/ {2}entryPoints: .*\n/, ''));
    expect((await check(root)).data.diagnostics[0].message).not.toContain('style sheet');
  });

  it('forma explain says it of both codes', () => {
    const fix = explainOwnCode(loadBundle('3.2.0'), 'CHECK-103')!.fix;
    expect(fix).toMatch(/CHECK-104.*\.$/);
    expect(explainOwnCode(loadBundle('3.2.0'), 'CHECK-104')!.why).toMatch(/cannot read cssEntries/);
  });

  describe('and forma verify', () => {
    const LINE = /entryPoints is not a literal verify can read without running build\.ts; the style sheets that the pages import were not checked \(CHECK-104\)/;
    /** An app whose build passes, with this build.ts. */
    const passes = (buildTs: string): string => {
      const root = tsOnlyApp(WRITES_MANIFEST());
      installRealEsbuild(root);
      write(path.join(root, 'build.ts'), buildTs);
      write(path.join(root, 'src/home/app.tsx'), IMPORT);
      for (const [name, text] of Object.entries(SHEETS)) write(path.join(root, name), text);
      return root;
    };

    it('says the same in one info line, and is done', async () => {
      const { exit, data } = await verify(passes(COMPUTED_PAGES), 'full');
      expect([exit, data.done, data.diagnostics]).toEqual([0, true, []]);
      expect(data.info.filter((line) => LINE.test(line))).toHaveLength(1);
    }, 60_000);

    it('control: where cssEntries makes nothing, nothing can be lost, and there is no line', async () => {
      const { data } = await verify(passes(COMPUTED_PAGES.replace(/ {2}cssEntries: .*\n/, '').replace("css: ['home']", 'css: []')), 'full');
      expect(data.done).toBe(true);
      expect(data.info.join('\n')).not.toContain('style sheet');
    }, 60_000);
  });
});

describe('BB-306: forma verify, with cssEntries that it cannot read', () => {
  const BUILD = (css = "['home'].map((name) => ({ input: 'src/app.css', outfile: `${name}.css` }))", more = '') => `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }],
  cssEntries: ${css},
  routes: { '/': { js: ['home'], css: ['home'] }, '/about': { js: ['about'], css: ['home'] } },
  outputDir: 'dist',${more}
});
`;
  function pages(root: string, npmDir: string, home: string, about = 'export {};\n', buildTs = BUILD()): string {
    installRealEsbuild(npmDir);
    write(path.join(npmDir, 'build.ts'), buildTs);
    write(path.join(npmDir, 'src/home/app.tsx'), home);
    write(path.join(npmDir, 'src/about/app.tsx'), about);
    for (const [name, text] of Object.entries(SHEETS)) write(path.join(npmDir, name), text);
    return root;
  }
  const lines = (info: string[]) => info.filter((line) => line.includes('style sheet'));

  it('verify build, and a stack app: one info line, and no finding', async () => {
    const stack = stackApp(WRITES_MANIFEST());
    pages(stack, path.join(stack, 'admin'), IMPORT);
    const r = await verify(stack, 'build', stubCargo('exit 9'));
    expect(r).toMatchObject({ exit: 0, data: { diagnostics: [], steps: { build: 'ok' } } });
    expect(lines(r.data.info)).toEqual([`${HOME}:1: ${IF('home.css', 'verify')}`]);
  }, 60_000);

  it('verify full is done, and two imports are one line', async () => {
    const root = tsOnlyApp(WRITES_MANIFEST());
    const r = await verify(pages(root, root, IMPORT, `${IMPORT}import '../app.css';\n`), 'full');
    expect(r).toMatchObject({ exit: 0, data: { done: true, diagnostics: [] } });
    const [line, ...more] = lines(r.data.info);
    expect(more).toEqual([]);
    expect(line).toContain(`src/home/app.tsx:1: ${IF('home.css', 'verify', "'../extra.css'", 'src/extra.css')}`);
    expect(line).toMatch(/; 2 more such imports$/);
  }, 60_000);

  it('control: no line where no page imports a style sheet, and none where codeSplitting is on', async () => {
    for (const [home, more] of [['export {};\n', ''], [IMPORT, '\n  codeSplitting: true,']] as const) {
      const root = tsOnlyApp(WRITES_MANIFEST());
      const r = await verify(pages(root, root, home, undefined, BUILD(undefined, more)), 'full');
      expect([r.data.done, lines(r.data.info)]).toEqual([true, []]);
    }
  }, 60_000);

  it('control: a literal cssEntries that loses its sheet stays the error that it was', async () => {
    const root = tsOnlyApp(WRITES_MANIFEST());
    const r = await verify(pages(root, root, IMPORT, undefined, BUILD("[{ input: 'src/app.css', outfile: 'home.css' }]")), 'full');
    expect(r).toMatchObject({ exit: 2, data: { done: false, diagnostics: [{ code: 'CHECK-104', severity: 'error' }] } });
    expect(lines(r.data.info)).toEqual([]);
  }, 60_000);
});
