// The tests that the README shows, run as they stand there, for the catalog that the README declares.
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, expect, it, vi } from 'vitest';
import { writeExamples } from './examples.js';

const at = (file: string): string => resolve(import.meta.dirname, file).replaceAll('\\', '/');

/** What the compiler says of these files with the settings of an application. */
function errorsOf(files: string[]): string[] {
  const entries = Object.fromEntries(['basic', 'define', 'build', 'testing'].map(entry => [`@getforma/a2ui/${entry}`, [at(`../../src/${entry === 'build' ? 'build/index' : entry}.ts`)]]));
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, noEmit: true, types: ['node'], allowImportingTsExtensions: true, resolveJsonModule: true, jsx: ts.JsxEmit.React, jsxFactory: 'h',
    paths: { ...entries, '@getforma/a2ui/ag-ui': [at('../../src/ag-ui.ts')], '@getforma/ag-ui': [at('../../../ag-ui/src/index.ts')], '@getforma/ag-ui/testing': [at('../../../ag-ui/src/testing.ts')], '@getforma/a2ui': [at('../../src/index.ts')] },
  });
  return files.flatMap(file => ts.getPreEmitDiagnostics(program, program.getSourceFile(file))).map(({ file, messageText }) => `${file?.fileName.split('/').at(-1)}: ${ts.flattenDiagnosticMessageText(messageText, ' ')}`);
}

// Their tests are tests of this file. One of them loads its page while it runs, so the folder stays until the last is over.
const TESTS = ['total.test.ts', 'orders.test.ts', 'page.test.ts'];
const { folder, remove } = await writeExamples();
afterAll(remove);

it('the examples of the README compile in an application', () => {
  const files = [...TESTS, 'page.ts', 'stage.ts', 'total.spec.ts'].map(name => join(folder, name));
  expect(files.filter(file => !existsSync(file))).toEqual([]);
  expect(errorsOf(files)).toEqual([]);
  // And it would say so.
  writeFileSync(join(folder, 'wrong.ts'), "import { drawSurface } from '@getforma/a2ui/testing';\ndrawSurface().nothing;");
  expect(errorsOf([join(folder, 'wrong.ts')]).join()).toContain('Expected 2-3 arguments');
});

// They come last: what is slow between a test and the look at its timers would hide them.
for (const name of TESTS) {
  await import(/* @vite-ignore */ pathToFileURL(join(folder, name)).href);

  // As on a slow machine, where the document goes and the process stays. close-page.ts, which drops the timers of this
  // package's own tests, does so only after the last test of a file. An application has no such file.
  it(`${name} leaves nothing on the page that goes on without it`, async () => {
    const errors: unknown[] = [];
    const hear = (error: unknown): void => { errors.push(error); };
    process.on('uncaughtException', hear);
    vi.stubGlobal('document', undefined);
    vi.stubGlobal('Text', undefined);
    // The longest timer of a surface that nobody touches is one second: a control that has no name.
    await new Promise(resolve => setTimeout(resolve, 1_500));
    vi.unstubAllGlobals();
    process.off('uncaughtException', hear);
    expect(errors).toEqual([]);
  });
}
