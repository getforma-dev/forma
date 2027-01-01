import { build } from 'esbuild';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const SOURCE = resolve(__dirname, '../../src');

/** The modules of the package that a page loads for `contents`. */
async function loaded(contents: string): Promise<string[]> {
  const { metafile } = await build({ stdin: { contents, resolveDir: SOURCE, loader: 'ts' }, absWorkingDir: SOURCE, bundle: true, write: false, metafile: true, format: 'esm', target: 'es2022', external: ['@getforma/*'], logLevel: 'silent' });
  return Object.entries(Object.values(metafile.outputs)[0]!.inputs).filter(([, { bytesInOutput }]) => bytesInOutput > 0).map(([path]) => path);
}

it('a page with its own catalog loads none of the standard functions, nor their tables, templates and patterns', async () => {
  const standard = /^basic\/|basic-schema|expression|address/;
  for (const entry of ['engine', 'index']) {
    const modules = await loaded(`export * from './${entry}.js';`);
    expect(modules).toEqual(expect.arrayContaining(['engine/functions.ts', 'engine/coerce.ts', 'engine/dynamic.ts']));
    // The address of a picture is held to the same rule as that of a link.
    expect(modules.filter(path => standard.test(path)), entry).toEqual(entry === 'index' ? ['engine/address.ts'] : []);
  }
  expect((await loaded("export { functions } from './basic/functions.js';")).filter(path => standard.test(path)).sort())
    .toEqual(['basic/date.ts', 'basic/functions.ts', 'basic/regex.ts', 'engine/address.ts', 'engine/expression.ts', 'generated/basic-schema.ts']);
}, 30_000);
