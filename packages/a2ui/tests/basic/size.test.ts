// @vitest-environment node
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { bundle } from '../../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed.
const SOURCE = resolve(import.meta.dirname, '../../src/basic.ts');
/** What only the reader of Markdown has, what only the default icons have, what only the reader of a pattern has, and what only the writer of a date has. */
const MARKS = { markdown: '"strong"', icons: 'M5 12.5l4.5 4.5L19 7.5', matcher: 'NESTED_QUANTIFIER', dates: 'dayPeriod' };

const pays = async (names: string): Promise<{ now: string[]; later: string[] }> => {
  const { code, loaded } = await bundle(`export { ${names} } from ${JSON.stringify(SOURCE)};`);
  const [all, first] = [code, loaded].map(bytes => new TextDecoder().decode(bytes)) as [string, string];
  const now = Object.entries(MARKS).filter(([, mark]) => first.includes(mark)).map(([name]) => name);
  return { now, later: Object.entries(MARKS).filter(([name, mark]) => all.includes(mark) && !now.includes(name)).map(([name]) => name) };
};

it('a page with the Basic Catalog has the reader of Markdown, also with plainText, and the icons, what reads a pattern and what writes a date are never in what it loads first', async () => {
  expect(await pays('basicCatalog')).toEqual({ now: ['markdown'], later: ['icons', 'matcher', 'dates'] });
  expect(await pays('createBasicCatalog, plainText')).toEqual({ now: ['markdown'], later: ['icons', 'matcher', 'dates'] });
});

it('what reads a pattern is all of its file, and so is what writes a date: neither shares anything with the page that would be one more file for every page', async () => {
  const { metafile: { outputs } } = await build({
    stdin: { contents: `export { basicCatalog } from ${JSON.stringify(SOURCE)};`, resolveDir: import.meta.dirname }, bundle: true, splitting: true, format: 'esm', outdir: 'out', write: false, metafile: true, logLevel: 'silent',
    external: ['@getforma/core', '@getforma/core/*'], jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment',
  });
  const files = Object.entries(outputs).map(([path, { imports, inputs }]) => ({ path, imports: imports.filter(({ external }) => !external).map(({ path, kind }) => `${kind} ${path.replace(/-[A-Z0-9]{8}/, '')}`), inputs: Object.keys(inputs).map(input => input.replace(/^(?:.*\/)?src\//, '')) }));
  const matcher = files.find(({ inputs }) => inputs.includes('basic/regex.ts'));
  expect(matcher).toEqual({ path: expect.stringMatching(/regex-/), imports: [], inputs: ['basic/regex.ts'] });
  const dates = files.find(({ inputs }) => inputs.includes('basic/date.ts'));
  expect(dates).toEqual({ path: expect.stringMatching(/date-/), imports: [], inputs: ['basic/date.ts'] });
  // The page's own file asks for the two, and for the icons and the catalog's document, and for nothing else.
  expect(files.filter(file => file !== matcher && file !== dates).flatMap(({ imports }) => imports).sort()).toEqual(['dynamic-import out/catalog.js', 'dynamic-import out/date.js', 'dynamic-import out/icons.js', 'dynamic-import out/regex.js']);
});
