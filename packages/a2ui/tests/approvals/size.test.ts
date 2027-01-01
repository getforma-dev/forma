// @vitest-environment node
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { bundle } from '../../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed.
const SOURCE = resolve(import.meta.dirname, '../../src');
/** What only the forms have: a class, a rule of their subset, and a word. */
const FORMS = ['a2ui-questions-text', 'uniqueItems', 'Continue without an answer'];

const has = async (source: string): Promise<string[]> => {
  const text = new TextDecoder().decode((await bundle(source)).loaded);
  return [...FORMS, 'a2ui-surface-content'].filter(mark => text.includes(mark));
};
const from = (file: string, names: string): string => `export { ${names} } from ${JSON.stringify(`${SOURCE}/${file}.ts`)};`;

it('a page that draws surfaces and names no form carries none of it, and not their words', async () => {
  expect(await has(from('ag-ui', 'createSurfaceBridge'))).toEqual([]);
  const page = `${from('ag-ui', 'createSurfaceBridge')}\n${from('index', 'MessageProcessor, renderSurfaces, renderStatuses')}\n${from('basic', 'basicCatalog')}`;
  expect(await has(page)).toEqual(['a2ui-surface-content']);
  expect(await has(`${page}\n${from('approvals', 'renderInterrupts')}`)).toEqual([...FORMS, 'a2ui-surface-content']);
});
