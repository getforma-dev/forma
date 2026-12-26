// @vitest-environment node
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { bundle } from '../../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed.
const SOURCE = resolve(import.meta.dirname, '../../src');
/** What only the forms have: a class, a word, and a rule of their subset. The last is in the file that a page loads with its first schema. */
const FORMS = ['a2ui-questions-text', 'Continue without an answer'];
const SUBSET = 'uniqueItems';

const has = async (source: string, part: 'loaded' | 'code' = 'loaded'): Promise<string[]> => {
  const text = new TextDecoder().decode((await bundle(source))[part]);
  return [...FORMS, SUBSET, 'a2ui-surface-content'].filter(mark => text.includes(mark));
};
const from = (file: string, names: string): string => `export { ${names} } from ${JSON.stringify(`${SOURCE}/${file}.ts`)};`;

it('a page that draws surfaces and names no form carries none of it, and not their words', async () => {
  expect(await has(from('ag-ui', 'createSurfaceBridge'), 'code')).toEqual([]);
  const page = `${from('ag-ui', 'createSurfaceBridge')}\n${from('index', 'MessageProcessor, renderSurfaces, renderStatuses')}\n${from('basic', 'basicCatalog')}`;
  expect(await has(page, 'code')).toEqual(['a2ui-surface-content']);
  const withForms = `${page}\n${from('approvals', 'renderInterrupts')}`;
  expect(await has(withForms)).toEqual([...FORMS, 'a2ui-surface-content']);
  expect(await has(withForms, 'code')).toEqual([...FORMS, SUBSET, 'a2ui-surface-content']);
});

it('what makes a form of a schema is all of its file, and shares nothing with the page that would be one more file for every page', async () => {
  const { metafile: { outputs } } = await build({
    stdin: { contents: from('approvals', 'renderInterrupts'), resolveDir: SOURCE }, bundle: true, splitting: true, format: 'esm', outdir: 'out', write: false, metafile: true, logLevel: 'silent', external: ['@getforma/core', '@getforma/core/*'],
  });
  const files = Object.values(outputs).map(({ imports, inputs }) => ({ imports: imports.filter(({ external }) => !external).map(({ kind }) => kind), inputs: Object.keys(inputs).map(input => input.replace(/^(?:.*\/)?src\//, '')) }));
  expect(files).toHaveLength(2);
  expect(files.find(({ inputs }) => inputs.includes('approvals/response-schema.ts'))).toEqual({ imports: [], inputs: ['approvals/response-schema.ts'] });
  expect(files.find(({ inputs }) => inputs.includes('approvals/forms.ts'))?.imports).toEqual(['dynamic-import']);
});
