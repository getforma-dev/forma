// The tests that the README shows, run as they stand there, for the catalog that the README declares.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { withExamples } from './examples.js';

const at = (file: string): string => resolve(import.meta.dirname, file).replaceAll('\\', '/');

/** What the compiler says of these files with the settings of an application. */
function errorsOf(files: string[]): string[] {
  const entries = Object.fromEntries(['basic', 'define', 'build', 'testing'].map(entry => [`@getforma/a2ui/${entry}`, [at(`../../src/${entry === 'build' ? 'build/index' : entry}.ts`)]]));
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, noEmit: true, types: ['node'], allowImportingTsExtensions: true, resolveJsonModule: true, jsx: ts.JsxEmit.React, jsxFactory: 'h',
    paths: { ...entries, '@getforma/a2ui': [at('../../src/index.ts')] },
  });
  return files.flatMap(file => ts.getPreEmitDiagnostics(program, program.getSourceFile(file))).map(({ file, messageText }) => `${file?.fileName.split('/').at(-1)}: ${ts.flattenDiagnosticMessageText(messageText, ' ')}`);
}

const checked = await withExamples(async folder => {
  await import(/* @vite-ignore */ join(folder, 'total.test.ts'));
  const files = ['total.test.ts', 'stage.ts', 'total.spec.ts'].map(name => join(folder, name));
  expect(files.map(existsSync)).toEqual([true, true, true]);
  return errorsOf(files);
});

it('the examples of the README compile in an application', () => { expect(checked).toEqual([]); });
