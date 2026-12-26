// @vitest-environment node
// Every component of the Basic Catalog must also be one that a server can draw, and so must those of an application. So
// each view is compiled here as a server's build compiles it, those of the example catalogs too, and a view that leaves
// the compiler's admitted subset fails in this test.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { collectDiagnostics, generateRealIr } from '@getforma/compiler';
import { afterAll, describe, expect, it } from 'vitest';
import { A2UI_BASIC_SCHEMA, BASIC_COMPONENT } from '../../src/generated/basic-schema.js';
import { basicCatalog } from '../../src/basic.js';

const FOLDERS = { basic: '../../src/basic', reports: '../fixtures/reports', controls: '../fixtures/controls', workshop: '../fixtures/workshop' };
const folderOf = (name: keyof typeof FOLDERS): string => resolve(import.meta.dirname, FOLDERS[name]);
/** One component in each file, under the file's name. */
const viewsIn = (folder: string): string[] => readdirSync(folder).filter(file => file.endsWith('.tsx')).map(file => file.slice(0, -4)).sort();
const VIEWS = viewsIn(folderOf('basic'));
// In the package, because the compiler follows only a relative path, and on Windows there is none to a temporary folder on
// another drive. In `node_modules`, because the check takes any other new file here for a changed input.
const modules = resolve(import.meta.dirname, '../../node_modules');
mkdirSync(modules, { recursive: true });
const scratch = mkdtempSync(join(modules, '.forma-fmir-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Compiles one component as the root of a page. Gives what the compiler refuses, and the size of the module. */
function compile(file: string, name: string): { refused: string[]; bytes: number } {
  const entry = join(scratch, `${name}.tsx`);
  writeFileSync(entry, `import { h, mount } from '@getforma/core';\nimport { ${name} } from './${relative(scratch, file).replaceAll('\\', '/')}';\nmount(() => ${name}({}), '#app');\n`);
  try {
    const { result, diagnostics } = collectDiagnostics(() => generateRealIr(entry));
    return { refused: diagnostics.map(({ code, message }) => `${code} ${message}`), bytes: result?.binary.length ?? 0 };
  } catch (error) {
    return { refused: [(error as Error).message], bytes: 0 };
  }
}

describe('each component compiles for a server', () => {
  for (const catalog of ['basic', 'reports', 'controls', 'workshop'] as const) for (const name of viewsIn(folderOf(catalog))) it(`${catalog}: ${name}`, () => {
    const { refused, bytes } = compile(join(folderOf(catalog), name), name);
    expect(refused).toEqual([]);
    expect(bytes).toBeGreaterThan(100);
  });

  it('and a component outside the subset is refused', () => {
    const file = join(scratch, 'outside');
    const cases = {
      Computes: "return <p class={'a-' + props.text}>{() => props.text}</p>;", Guards: 'return <p>{() => (props.rows ?? []).length}</p>;', TakesAFunction: 'return <button type="button" onClick={props.press}>{() => props.text}</button>;',
    };
    writeFileSync(`${file}.tsx`, `import { h } from '@getforma/core';\n${Object.entries(cases).map(([name, body]) => `export function ${name}(props: { text: string; rows?: string[]; press: () => void }) { ${body} }`).join('\n')}\n`);
    for (const name of Object.keys(cases)) expect(compile(file, name).refused, name).not.toEqual([]);
  });
});

it('the catalog has the 18 components of the standard, and draws each one that has a view', () => {
  expect(VIEWS).toEqual(expect.arrayContaining(['Button', 'Card', 'Column', 'List', 'Row', 'Text']));
  expect(Object.keys(basicCatalog.components)).toEqual(Object.keys(A2UI_BASIC_SCHEMA[BASIC_COMPONENT]!.m!));
  expect(Object.entries(basicCatalog.components).filter(([, { impl }]) => impl !== undefined).map(([name]) => name).sort()).toEqual(VIEWS);
});
