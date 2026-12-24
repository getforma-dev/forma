import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

// With forward slashes, as the compiler names every file, on Windows too.
const ENGINE = resolve(__dirname, '../../src/engine').replaceAll('\\', '/');
const files = readdirSync(ENGINE).filter(file => file.endsWith('.ts')).map(file => `${ENGINE}/${file}`);
/** What the engine may take from the framework: signals and their owners, and nothing that draws. */
const REACTIVE = new Set(['batch', 'createComputed', 'createEffect', 'createMemo', 'createRoot', 'createSignal', 'onCleanup', 'runWithOwner', 'untrack']);

/** The imports of one file that break the direction `generated <- engine`. */
function wrongImports(code: string): string[] {
  const found: string[] = [];
  const source = ts.createSourceFile('file.ts', code, ts.ScriptTarget.Latest, true);
  const refuse = (specifier: string, names: readonly string[] | undefined): void => {
    if (specifier === '@getforma/core') found.push(...(names ?? ['*']).filter(name => !REACTIVE.has(name)));
    // The Basic Catalog's own types and table are for basic/.
    else if (!/^\.\/[\w-]+\.js$|^\.\.\/generated\/(?!basic-)[\w-]+\.js$|^\.\.\/\.\.\/\.\.\/shared\/check\.js$/.test(specifier)) found.push(specifier);
  };
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      refuse(node.moduleSpecifier.text, named && (ts.isNamedImports(named) || ts.isNamedExports(named)) ? named.elements.map(element => (element.propertyName ?? element.name).text) : undefined);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) refuse(node.arguments[0]?.getText().slice(1, -1) ?? '', undefined);
    else if (ts.isImportTypeNode(node)) refuse(node.argument.getText().slice(1, -1), undefined);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

it('engine/ imports its own modules, the generated tables, the checker and signals, and nothing else', () => {
  expect(files.length).toBeGreaterThan(8);
  for (const file of files) expect(wrongImports(readFileSync(file, 'utf8')), file).toEqual([]);
});

it('the import rule goes red', () => {
  const wrong = {
    "import { h } from '@getforma/core';": 'h', "import * as core from '@getforma/core';": '*', "import { mount } from '../renderer/kernel.js';": '../renderer/kernel.js',
    "import type { TextCall } from '../generated/basic-types.js';": '../generated/basic-types.js', "export { x } from '../basic/index.js';": '../basic/index.js',
    "const late = import('@getforma/ag-ui');": '@getforma/ag-ui', "type Late = import('../renderer/types.js').Late;": '../renderer/types.js', "import '../define.js';": '../define.js',
  };
  for (const [code, name] of Object.entries(wrong)) expect(wrongImports(code), code).toEqual([name]);
});

/** What the compiler says about the engine where no DOM type exists. */
function withoutDom(extra?: string): string[] {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts'], types: [],
    strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, noEmit: true,
  };
  const host = ts.createCompilerHost(options);
  const probe = `${ENGINE}/probe.ts`;
  const { getSourceFile, fileExists } = host;
  if (extra !== undefined) {
    host.getSourceFile = (name, ...rest) => (name === probe ? ts.createSourceFile(name, extra, ts.ScriptTarget.ES2022) : getSourceFile.call(host, name, ...rest));
    host.fileExists = name => name === probe || fileExists.call(host, name);
  }
  return ts.getPreEmitDiagnostics(ts.createProgram(extra === undefined ? files : [...files, probe], options, host))
    .filter(({ file }) => file?.fileName.startsWith(ENGINE)).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, ' '));
}

it('the compiler refuses to change a value that a read gave', () => {
  const read = "import { DataModel } from './data-model.js'; import type { Json } from './json.js'; const model = new DataModel(); const value = model.get('/l');";
  const wrong = {
    'as a list': `${read} if (value !== undefined && value !== null && typeof value === 'object' && 'sort' in value) (value as readonly Json[]).sort();`,
    'handed on as a list': `${read} export const list: Json[] | undefined = value as readonly Json[] | undefined;`,
    'as an object': `${read} (value as Extract<Json, { readonly [key: string]: Json }>).x = 1;`,
    'as a subscriber': `${read} model.subscribe('/l', changed => { const list: Json[] | undefined = changed as Exclude<typeof changed, null | string | number | boolean | { readonly [key: string]: Json }>; list?.sort(); });`,
  };
  for (const [name, code] of Object.entries(wrong)) expect(withoutDom(code).join(), name).toMatch(/readonly|only permits reading/);
  // What is written may be the caller's own, mutable list.
  expect(withoutDom(`${read} const mine: number[] = [3, 1]; model.set('/l', mine); mine.sort();`)).toEqual([]);
}, 60_000);

it('engine/ compiles where there is no DOM', () => {
  expect(withoutDom()).toEqual([]);
  expect(withoutDom('export const node = document.createElement("p");').join()).toContain("'document'");
}, 30_000);
