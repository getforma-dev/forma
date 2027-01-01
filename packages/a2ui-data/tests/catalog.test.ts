// @vitest-environment node
// What the package is made of: the generated files, its words, and its stylesheet beside the Basic Catalog's.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { emitCatalog } from '@getforma/a2ui/build';
import declared from '../src/catalog.js';
import { ENGLISH } from '../src/words.js';

const SOURCE = resolve(import.meta.dirname, '../src');
const read = (file: string): string => readFileSync(join(SOURCE, file), 'utf8');

it('the committed files are what the generator writes from the declaration', () => {
  // When this fails after a change that is meant: npm run catalog -w packages/a2ui-data
  const files = emitCatalog(declared, SOURCE);
  expect([...files.keys()]).toEqual(['catalog.json', 'types.ts', 'page.ts', 'server.json', 'instructions.md'].map(file => `generated/${file}`));
  for (const [path, text] of files) expect(read(path), path).toBe(text);
});

it('the catalog has a figure and a table, each bound to data that says what it is, and a server knows no rule of them but the first values', () => {
  const document = JSON.parse(read('generated/catalog.json')) as { catalogId: string; components: Record<string, unknown>; $defs: Record<string, unknown> };
  expect(document.catalogId).toBe('https://getforma.dev/a2ui/catalogs/data/v1/catalog.json');
  expect(Object.keys(document.components)).toEqual(['Figure', 'Table']);
  expect(Object.keys(document.$defs)).toContain('Dataset');
  const server = JSON.parse(read('generated/server.json')) as Record<string, { keys?: object; derive: Record<string, object> }>;
  expect(server.Table?.keys).toEqual({ 'data.columns': 'key', 'data.rows': 'key', 'data.rows.cells': '@index' });
  for (const { derive } of Object.values(server)) for (const rule of Object.values(derive)) expect(Object.keys(rule)).toEqual(['inPage']);
  // No name of a parent: by the standard every parent is then allowed, also one of an application's own catalog.
  expect(read('generated/catalog.json')).not.toContain('allowedParents');
});

it('no view and no function has a word for a person of its own', () => {
  const found: string[] = [];
  for (const file of readdirSync(SOURCE).filter(file => /\.tsx?$/.test(file) && !['words.ts', 'catalog.ts'].includes(file))) {
    const visit = (node: ts.Node): void => {
      // Text between tags, and a text in code that reads like a sentence or a word for a person.
      if (ts.isJsxText(node) && /\p{L}/u.test(node.text)) found.push(`${file}: ${node.text.trim()}`);
      if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent) && !ts.isJsxAttribute(node.parent) && /^\p{Lu}\p{Ll}+|\p{L}+ \p{L}+/u.test(node.text)) found.push(`${file}: ${node.text}`);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  }
  expect(found).toEqual([]);
  // Each sentence that takes a value names it in braces, so that a translation can move it.
  expect(Object.entries(ENGLISH).filter(([, sentence]) => sentence.includes('{')).map(([key]) => key)).toEqual(['count', 'up', 'down', 'points', 'since', 'before']);
});

it('the stylesheet reads the page as the Basic Catalog does, and brings nothing from elsewhere', () => {
  const [data, basic] = [read('data.css'), readFileSync(resolve(SOURCE, '../../a2ui/src/basic/basic.css'), 'utf8')];
  expect(data).toMatch(/^\/\*[\s\S]*?\*\/\n@layer a2ui \{/);
  for (const refused of ['url(', '@import', '!important', 'animation', 'transition']) expect(data.replace(/\/\*[\s\S]*?\*\//g, ''), refused).not.toContain(refused);
  // A name that both resolve is resolved in the same words, so a table never has another grey than the text beside it.
  const resolved = (sheet: string, prefix: string): Map<string, string[]> => {
    const all = new Map<string, string[]>();
    for (const [, name, value] of sheet.matchAll(new RegExp(`--_${prefix}-([a-z]+): ([^;]+);`, 'g'))) all.set(name!, [...all.get(name!) ?? [], value!.replaceAll(`--_${prefix}-`, '--_')]);
    return all;
  };
  const [own, theirs] = [resolved(data, 'data'), resolved(basic, 'a2ui')];
  const shared = [...own.keys()].filter(name => theirs.has(name));
  expect(shared).toEqual(['bg', 'fg', 'muted', 'line', 'edge', 'focus', 'radius', 'stroke', 'm', 's', 'xs', 'l', 'scale', 'small', 'largest']);
  for (const name of shared) expect(own.get(name), name).toEqual(theirs.get(name));
  // Every selector starts at what the catalog draws.
  expect(data).toContain(':where(.a2ui-table, .a2ui-figure) {');
});

it("the README's first table is the one that a test of the crate runs, and its page is this package's", () => {
  const readme = readFileSync(resolve(SOURCE, '../README.md'), 'utf8');
  const [, rust = ''] = /```rust\n([\s\S]*?)```/.exec(readme) ?? [];
  const [, run = ''] = /\/\/ README\n([\s\S]*?) *\/\/ README\n/.exec(readFileSync(resolve(SOURCE, '../../../crates/forma-a2ui/tests/dataset.rs'), 'utf8')) ?? [];
  expect(rust.split('\n')).toHaveLength(11);
  // Where each name of the block is from, as the test of the crate imports it.
  const uses = [...readFileSync(resolve(SOURCE, '../../../crates/forma-a2ui/tests/dataset.rs'), 'utf8').matchAll(/^use (forma_a2ui(?:::[a-z]\w*?)*)::(?:\{(.+)\}|(\w+));$/gm)]
    .flatMap(([, module = '', several, one]) => (several ?? one ?? '').split(', ').map((name): [string, string] => [name, module]));
  const moduleOf = new Map(uses);
  const names = [...new Set(rust.match(/\b[A-Z]\w+(?=::)|\bpath(?=\()/g))];
  expect(names.sort()).toEqual(['Column', 'Dataset', 'Order', 'Surface', 'Table', 'path']);
  const after = readme.split('```rust\n')[1]!.split('```')[1]!.replaceAll(/\s+/g, ' ');
  const said = new Map([...after.matchAll(/((?:`\w+`(?:, | and )?)+) (?:is|are) of (?:the module )?`([\w:]+)`/g)].flatMap(([, list = '', module = '']) => [...list.matchAll(/`(\w+)`/g)].map(([, name = '']): [string, string] => [name, module])));
  expect(names.map(name => [name, said.get(name)])).toEqual(names.map(name => [name, moduleOf.get(name)]));
  expect(after).toContain('`forma_a2ui::data::CATALOG`');
  expect(run.split('\n').map(line => line.replace(/^ {4}/, ''))).toEqual(rust.split('\n'));
  const [, page = ''] = /```ts\n\/\/ page\.ts\n([\s\S]*?)```/.exec(readme) ?? [];
  expect(page.trim().split('\n').filter(line => line !== '')).toHaveLength(9);
  for (const name of ['dataCatalog', 'createDataCatalog', 'DATA_CATALOG_ID']) expect(read('index.ts'), name).toMatch(new RegExp(`export (?:const|function) ${name}\\b`));
});

it('the package imports what an application can import, and nothing else', () => {
  const imported = new Set<string>();
  for (const file of readdirSync(SOURCE, { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file))) {
    for (const { fileName } of ts.preProcessFile(read(file), true, true).importedFiles) if (!/^\.\.?\/[\w./-]+$/.test(fileName) || fileName.includes('../..')) imported.add(fileName);
  }
  expect([...imported].sort()).toEqual(['@getforma/a2ui', '@getforma/a2ui/define', '@getforma/core']);
  // And the two packages that it stands on know nothing of it.
  const { dependencies, peerDependencies } = JSON.parse(readFileSync(resolve(SOURCE, '../package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
  expect([dependencies, Object.keys(peerDependencies ?? {})]).toEqual([undefined, ['@getforma/a2ui', '@getforma/core']]);
  for (const other of ['a2ui', 'ag-ui']) {
    const files = readdirSync(resolve(SOURCE, `../../${other}/src`), { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file));
    expect(files.filter(file => readFileSync(resolve(SOURCE, `../../${other}/src`, file), 'utf8').includes('a2ui-data')), other).toEqual([]);
  }
});
