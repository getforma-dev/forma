// @vitest-environment node
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { bundle } from '../../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed.
const SOURCE = resolve(import.meta.dirname, '../../src/basic.ts');
/** What only the reader of Markdown has, and what only the default icons have. */
const MARKS = { markdown: '"strong"', icons: 'M5 12.5l4.5 4.5L19 7.5' };

const pays = async (names: string): Promise<{ now: string[]; later: string[] }> => {
  const { code, loaded } = await bundle(`export { ${names} } from ${JSON.stringify(SOURCE)};`);
  const [all, first] = [code, loaded].map(bytes => new TextDecoder().decode(bytes)) as [string, string];
  const now = Object.entries(MARKS).filter(([, mark]) => first.includes(mark)).map(([name]) => name);
  return { now, later: Object.entries(MARKS).filter(([name, mark]) => all.includes(mark) && !now.includes(name)).map(([name]) => name) };
};

it('a page has the reader of Markdown only if it names richText, and the icons are never in what it loads first', async () => {
  expect(await pays('basicCatalog, createBasicCatalog')).toEqual({ now: [], later: ['icons'] });
  expect(await pays('basicCatalog, createBasicCatalog, richText')).toEqual({ now: ['markdown'], later: ['icons'] });
});
