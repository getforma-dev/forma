// BB-249 (3.2.5 bug hunt, A.1): the lint read each module that a relative path
// names. The build drops an import whose names a file uses only as types, or
// not at all, so `import { Product } from './product'` gave a false CHECK-001
// or CHECK-101 in product.ts, on an app that builds. The real esbuild is the
// judge of each form: the lint reads the module where the build bundles it.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { build, check, DOORS, lintApp, READ_ONCE, tsconfig } from '../lint-app.js';

const PART = 'src/home/part.tsx';
const FILES = { [PART]: `${READ_ONCE}export { h };\nexport const LIMIT: any = 3;\nexport interface Shape { id: number }\n` };
const dropped = { files: [] };
const bundled = { files: [PART] };

describe.each(DOORS)('BB-249, %s: a module that is imported for its type alone', (_door, door) => {
  const product = {
    'src/home/logo.svg': '<svg/>\n',
    'src/home/product.tsx': `import logo from './logo.svg';\nimport './gone';\nexport interface Product { id: number }\nexport const imageOf = () => logo;\n${READ_ONCE}`,
  };

  it.each([
    ['a server-rendered page', true],
    ['a browser page', false],
  ])('%s: what the module holds is no finding', async (_page, ssr) => {
    const root = lintApp("import { Product } from './product';\nexport const idOf = (p: Product) => p.id;\n", { files: product, ssr });
    expect(await build(root)).toEqual(dropped);
    expect((await check(root, door)).data).toMatchObject({ ok: true, total: 0 });
  });

  it('control: imported for a value too, it is read, and the build fails on it', async () => {
    const root = lintApp("import { type Product, imageOf } from './product';\nexport const idOf = (p: Product) => [p.id, imageOf()];\n", { files: product });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "./gone"', expect.stringContaining('No loader')] });
    const r = await check(root, door);
    expect(r.read).toEqual(['src/home/product.tsx']);
    expect(r.found.map(([code, , line]) => [code, line])).toEqual([['CHECK-001', 1], ['CHECK-001', 2]]);
  });
});

describe('BB-249: the lint reads a relative import where the build keeps it', () => {
  it.each([
    ['a name that is used only as a type', "import { Shape } from './part';\nexport const s = { id: 1 } as Shape;\n"],
    ['a name marked as a type', "import { type Shape } from './part';\nexport type S = Shape;\n"],
    ['names that nothing uses', "import All, { Counter } from './part';\n"],
    ['no name', "import {} from './part';\n"],
    ['h, in a file with no JSX', "import { h } from './part';\n"],
    ['a name that an enum and a namespace have too', "import { LIMIT } from './part';\nexport enum Size { LIMIT = 1, Big = LIMIT }\nexport namespace Sizes { const LIMIT = 1; export const big = LIMIT; }\n"],
  ])('dropped: %s', async (_form, home) => {
    const root = lintApp(home, { files: FILES });
    expect(await build(root)).toEqual(dropped);
    expect(await check(root)).toMatchObject({ read: [], found: [] });
  });

  it.each([
    ['for its side effect', "import /* the counter */ './part';\n"],
    ['exported again', "export { LIMIT } from './part';\n"],
    ['import()', "export const later = () => import('./part');\n"],
    ['a name that an enum uses', "import { LIMIT } from './part';\nexport enum Size { Big = LIMIT }\n"],
    ['a name that a namespace uses', "import { LIMIT } from './part';\nexport namespace Sizes { export const big = LIMIT; }\n"],
    ['a namespace that another name is taken from', "import * as part from './part';\nimport Counter = part.Counter;\nexport const all = [Counter];\n"],
    ['in a declared module', "declare module 'm' {\n  import { Shape } from './part';\n  export const shape: Shape;\n}\n"],
    ['h, which JSX calls', "import { h } from './part';\nexport const view = <p />;\n"],
    ['h, which a fragment calls', "import { h } from './part';\nimport { Fragment } from '@getforma/core';\nexport const view = <>text</>;\n"],
    ['a name that JSX calls by a comment', "/** @jsx LIMIT */\nimport { LIMIT } from './part';\nexport const view = <p />;\n"],
    ['a name that a fragment calls by a comment', "// @jsxFrag LIMIT\nimport { h } from '@getforma/core';\nimport { LIMIT } from './part';\nexport const view = <>text</>;\n"],
  ])('kept: %s', async (_form, home) => {
    const root = lintApp(home, { files: FILES });
    expect(await build(root)).toEqual(bundled);
    expect(await check(root)).toMatchObject({ read: [PART], found: [] });
  });

  it('kept: a name that nothing uses, in a script', async () => {
    const root = lintApp("import './script.js';\n", { files: { ...FILES, 'src/home/script.js': "import { Counter } from './part';\n" } });
    expect(await build(root)).toEqual({ files: [PART, 'src/home/script.js'] });
    expect((await check(root)).read).toEqual([PART]);
  });

  it('kept: by another import of the same module', async () => {
    const root = lintApp("import { Shape } from './part';\nimport './other';\nexport const s = { id: 1 } as Shape;\n", { files: { ...FILES, 'src/home/other.ts': "export * from './part';\n" } });
    expect(await build(root)).toEqual({ files: ['src/home/other.ts', PART] });
    expect((await check(root)).read).toEqual([PART]);
  });

  it.each([
    ['dropped', 'type Shape', '', []],
    ['kept', 'Counter', 'Counter', [PART]],
  ])('%s: by an absolute path', async (_what, names, used, files) => {
    const root = lintApp('', { files: FILES });
    const from = path.join(root, 'admin', 'src', 'home', 'part').split(path.sep).join('/');
    write(path.join(root, 'admin', 'src', 'home', 'app.tsx'), `import { ${names} } from '${from}';\nexport const all = [${used}];\n`);
    expect(await build(root)).toEqual({ files });
    expect((await check(root)).read).toEqual(files);
  });
});

describe('BB-249: an option of tsconfig.json that keeps such imports', () => {
  const UNUSED = "import { Counter } from './part';\n";
  const TYPE = "import { type Shape } from './part';\n";

  it.each([
    ['verbatimModuleSyntax', { verbatimModuleSyntax: true }, UNUSED, bundled],
    ['verbatimModuleSyntax', { verbatimModuleSyntax: true }, TYPE, bundled],
    ['verbatimModuleSyntax', { verbatimModuleSyntax: true }, "import type { Shape } from './part';\n", dropped],
    ['preserveValueImports', { preserveValueImports: true }, UNUSED, bundled],
    ['preserveValueImports', { preserveValueImports: true }, TYPE, dropped],
    ['importsNotUsedAsValues', { importsNotUsedAsValues: 'error' }, TYPE, bundled],
    ['importsNotUsedAsValues', { importsNotUsedAsValues: 'preserve' }, TYPE, bundled],
    ['jsxFactory', { jsxFactory: 'LIMIT' }, "import { LIMIT } from './part';\nexport const view = <p />;\n", bundled],
    ['jsxFragmentFactory', { jsxFragmentFactory: 'LIMIT' }, "import { h } from '@getforma/core';\nimport { LIMIT } from './part';\nexport const view = <>text</>;\n", bundled],
    ['the names that the build has', { jsxFactory: 'h', jsxFragmentFactory: 'Fragment' }, UNUSED, dropped],
  ])('%s %j: %s', async (_option, options, home, built) => {
    const root = lintApp(home, { files: { ...FILES, 'tsconfig.json': tsconfig({}, { extends: '../tsconfig.base.json' }), '../tsconfig.base.json': tsconfig(options) } });
    expect(await build(root)).toEqual(built);
    expect((await check(root)).read).toEqual(built.files);
  });

  // Whether such a config has the option is not known. TypeScript refuses the second form where it does.
  it.each([
    ['names that are all marked as types are read, since the build may keep them', TYPE, { verbatimModuleSyntax: true }, bundled],
    ['a name that is only used as a type is not', "import { Shape } from './part';\nexport const s = { id: 1 } as Shape;\n", {}, dropped],
  ])('in a config outside the app root: %s', async (_what, home, options, built) => {
    const root = lintApp(home, { files: { ...FILES, 'tsconfig.json': tsconfig({}, { extends: '../../tsconfig.base.json' }), '../../tsconfig.base.json': tsconfig(options) } });
    expect(await build(root)).toEqual(built);
    expect((await check(root)).read).toEqual(built.files);
  });

  it('what such an import leads to must be there: the build fails, and the import is a CHECK-001', async () => {
    const root = lintApp("import { type Shape } from './gone';\n", { files: { 'tsconfig.json': tsconfig({ verbatimModuleSyntax: true }) } });
    expect(await build(root)).toEqual({ errors: ['Could not resolve "./gone"'] });
    expect((await check(root)).found).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 1, 28, 'Could not resolve "./gone"']]);
  });
});
