// @vitest-environment node
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { bundle } from '../../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed.
const SOURCE = resolve(import.meta.dirname, '../../src/basic.ts');
/** What only the reader of Markdown has, what only the default icons have, and what only the reader of a pattern has. */
const MARKS = { markdown: '"strong"', icons: 'M5 12.5l4.5 4.5L19 7.5', matcher: 'NESTED_QUANTIFIER' };

const pays = async (names: string): Promise<{ now: string[]; later: string[] }> => {
  const { code, loaded } = await bundle(`export { ${names} } from ${JSON.stringify(SOURCE)};`);
  const [all, first] = [code, loaded].map(bytes => new TextDecoder().decode(bytes)) as [string, string];
  const now = Object.entries(MARKS).filter(([, mark]) => first.includes(mark)).map(([name]) => name);
  return { now, later: Object.entries(MARKS).filter(([name, mark]) => all.includes(mark) && !now.includes(name)).map(([name]) => name) };
};

it('a page has the reader of Markdown only if it names richText, and the icons and what reads a pattern are never in what it loads first', async () => {
  expect(await pays('basicCatalog, createBasicCatalog')).toEqual({ now: [], later: ['icons', 'matcher'] });
  expect(await pays('basicCatalog, createBasicCatalog, richText')).toEqual({ now: ['markdown'], later: ['icons', 'matcher'] });
});

it('what reads a pattern is all of its file: it shares nothing with the page that would be one more file for every page', async () => {
  const { metafile: { outputs } } = await build({
    stdin: { contents: `export { basicCatalog } from ${JSON.stringify(SOURCE)};`, resolveDir: import.meta.dirname }, bundle: true, splitting: true, format: 'esm', outdir: 'out', write: false, metafile: true, logLevel: 'silent',
    external: ['@getforma/core', '@getforma/core/*'], jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment',
  });
  const files = Object.entries(outputs).map(([path, { imports, inputs }]) => ({ path, imports: imports.filter(({ external }) => !external).map(({ path, kind }) => `${kind} ${path.replace(/-[A-Z0-9]{8}/, '')}`), inputs: Object.keys(inputs).map(input => input.replace(/^(?:.*\/)?src\//, '')) }));
  const matcher = files.find(({ inputs }) => inputs.includes('basic/regex.ts'));
  expect(matcher).toEqual({ path: expect.stringMatching(/regex-/), imports: [], inputs: ['basic/regex.ts'] });
  // The page's own file asks for it, and for the icons and the catalog's document, and for nothing else.
  expect(files.filter(file => file !== matcher).flatMap(({ imports }) => imports).sort()).toEqual(['dynamic-import out/catalog.js', 'dynamic-import out/icons.js', 'dynamic-import out/regex.js']);
});
