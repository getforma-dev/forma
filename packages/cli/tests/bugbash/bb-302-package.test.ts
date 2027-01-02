// What BB-302 left (FORMA-663, item 5): a package whose own branch for
// production alone brings a style sheet. Nothing in the app and in the first
// step of the build shows it, so the second was not made and CHECK-104 said
// nothing. check reads the files of the packages for it, where they are few:
// 1,000 cost about 20 ms, and 2,900 (the icons of lucide and lodash-es) 60 to 80.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundlePages, PACKAGE_FILES_READ } from '../../src/core/bundle.js';
import { loadEsbuild } from '../../src/core/compiler.js';
import { installRealEsbuild } from '../check-fixtures.js';
import { write } from '../fixtures.js';
import { check, DOORS, lintApp } from '../lint-app.js';
import { tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const HOME = 'admin/src/home/app.tsx';
const IMPORT = "import { widget } from 'widget';\nconsole.log(widget);\n";
const widget = (is: '===' | '!==') => ({ 'node_modules/widget/index.js': `if (process.env.NODE_ENV ${is} 'production') require('./w.css');\nexports.widget = 1;\n`, 'node_modules/widget/w.css': '.w {}\n' });

/** An app whose own sheet has the name of its home page. */
function app(files: Record<string, string>, home = IMPORT): string {
  const root = lintApp(home, { files: { 'src/app.css': 'p {}\n', ...files } });
  const file = path.join(root, 'admin/build.ts');
  write(file, readFileSync(file, 'utf8').replace("outputDir: 'dist',", "outputDir: 'dist',\n  cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }],"));
  return root;
}
/** Whether each bundle that check asks for is the second step's. */
async function asked(root: string): Promise<unknown[]> {
  const npmDir = path.join(root, 'admin');
  const own = await loadEsbuild(npmDir);
  const minified: unknown[] = [];
  await bundlePages({ ...own, build: (options: Record<string, unknown>) => (minified.push(options.minify), own.build(options)) } as typeof own, { npmDir, root, entries: [path.join(npmDir, 'src/home/app.tsx')] });
  return minified;
}

describe('a package whose branch for production alone brings a style sheet', () => {
  it.each(DOORS)('%s: CHECK-104 at the import of the package; for development alone nothing', async (_door, door) => {
    const r = await check(app(widget('===')), door);
    expect(r.found).toEqual([['CHECK-104', HOME, 1, 24, "'widget' brings the style sheet admin/node_modules/widget/w.css, which replaces home.css of cssEntries"]]);
    expect((await check(app(widget('!==')), door)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('through a file of its own, as the entry of a CommonJS package has it', async () => {
    const entry = "if (process.env.NODE_ENV === 'production') module.exports = require('./cjs/widget.production');\nelse module.exports = require('./cjs/widget.development');\n";
    const files = (production: string, development = '') => ({
      'node_modules/widget/index.js': entry,
      'node_modules/widget/cjs/widget.production.js': `${production}exports.widget = 1;\n`,
      'node_modules/widget/cjs/widget.development.js': `${development}exports.widget = 1;\n`,
      'node_modules/widget/cjs/w.css': '.w {}\n',
    });
    const LOADS = "require('./w.css');\n";
    expect((await check(app(files(LOADS)))).found).toEqual([['CHECK-104', HOME, 1, 24, "'widget' brings the style sheet admin/node_modules/widget/cjs/w.css, which replaces home.css of cssEntries"]]);
    expect((await check(app(files('', LOADS)))).found).toEqual([]);
    // Where neither loads one, the second step is not made.
    expect(await asked(app(files('')))).toEqual([false]);
  });

  it('forma verify is not done over it', async () => {
    const root = tsOnlyApp(WRITES_MANIFEST());
    installRealEsbuild(root);
    write(path.join(root, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 'web', entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], cssEntries: [{ input: 'src/app.css', outfile: 'home.css' }], routes: { '/': { js: ['home'], css: ['home'] } }, outputDir: 'dist' });\n");
    for (const [name, text] of Object.entries({ ...widget('==='), 'src/app.css': 'p {}\n', 'src/home/app.tsx': IMPORT })) write(path.join(root, name), text);
    expect((await verify(root, 'full')).data).toMatchObject({ done: false, diagnostics: [{ code: 'CHECK-104', file: 'src/home/app.tsx', line: 1 }] });
  }, 60_000);

  it('the second step is made only where a file of a package holds both the branch and a style sheet', async () => {
    expect(await asked(app(widget('===')))).toEqual([false, true]);
    expect(await asked(app({ 'node_modules/widget/index.js': "if (process.env.NODE_ENV === 'production') exports.fast = true;\nexports.widget = 1;\n" }))).toEqual([false]);
    expect(await asked(app({ 'node_modules/widget/index.js': "// Its sheet is w.css.\nexports.widget = 1;\n" }))).toEqual([false]);
  });

  it(`with more than ${PACKAGE_FILES_READ} files of packages none is read`, async () => {
    const many = (count: number) => {
      const names = Array.from({ length: count }, (_, i) => `part-${i}`);
      return { ...widget('==='), 'node_modules/many/index.js': names.map((name) => `require('./${name}');\n`).join(''), ...Object.fromEntries(names.map((name) => [`node_modules/many/${name}.js`, 'exports.a = 1;\n'])) };
    };
    // The entry files of the two packages are files of theirs too.
    expect(await asked(app(many(PACKAGE_FILES_READ - 2), `${IMPORT}import 'many';\n`))).toEqual([false, true]);
    expect(await asked(app(many(PACKAGE_FILES_READ - 1), `${IMPORT}import 'many';\n`))).toEqual([false]);
  }, 60_000);
});
