import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

// The generated types against the vendored schema fixtures, through the TypeScript compiler:
// each fixture document becomes one line, `const d: <its definition> = <the document>;`.
const FIXTURES = new URL('../../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures/', import.meta.url);
// The compiler names every file with forward slashes, on Windows too.
const VIRTUAL = fileURLToPath(new URL('./fixtures-as-typed-constants.ts', import.meta.url)).replaceAll('\\', '/');

interface Fixture { name: string; definition: string; text: string; keyword?: string; faulty?: unknown }

/** The value a JSON Pointer names. */
const valueAt = (document: unknown, pointer: string): unknown => pointer.split('/').slice(1)
  .reduce<unknown>((value, part) => (value as Record<string, unknown> | undefined)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')], document);

function fixtures(kind: 'valid' | 'invalid'): Fixture[] {
  return readdirSync(FIXTURES, { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(({ name: definition }) => {
    const folder = new URL(`${definition}/${kind}/`, FIXTURES);
    if (!existsSync(folder)) return [];
    return readdirSync(folder).sort().filter(file => file.endsWith('.json') && !file.endsWith('.expect.json')).map(file => {
      const document = JSON.parse(readFileSync(new URL(file, folder), 'utf8')) as unknown;
      const fixture: Fixture = { name: `${definition}/${kind}/${file}`, definition, text: JSON.stringify(document) };
      if (kind === 'invalid') {
        const expectation = JSON.parse(readFileSync(new URL(file.replace(/\.json$/, '.expect.json'), folder), 'utf8')) as { keyword: string; instanceLocation: string };
        fixture.keyword = expectation.keyword;
        fixture.faulty = valueAt(document, expectation.instanceLocation);
      }
      return fixture;
    });
  });
}

/** The fixtures the compiler refuses, by name. Line n of the compiled file is fixture n - 1. */
function refused(list: Fixture[]): Set<string> {
  const source = ["import type * as T from '../src/generated/types.js';", ...list.map((fixture, index) => `export const d${index}: T.${fixture.definition} = ${fixture.text};`)].join('\n');
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noUncheckedIndexedAccess: true, noEmit: true, skipLibCheck: true, types: [],
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = file => file === VIRTUAL || fileExists(file);
  host.readFile = file => (file === VIRTUAL ? source : readFile(file));
  host.getSourceFile = (file, ...rest) => (file === VIRTUAL ? ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true) : getSourceFile(file, ...rest));
  const program = ts.createProgram([VIRTUAL], options, host);
  const virtual = program.getSourceFile(VIRTUAL);
  const names = new Set<string>();
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    // A fault outside the fixture lines (the import, the types themselves) is a failure of the test, not a verdict.
    expect(diagnostic.file?.fileName, ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')).toBe(VIRTUAL);
    const line = virtual?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line ?? 0;
    const fixture = list[line - 1];
    expect(fixture, ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')).toBeDefined();
    if (fixture) names.add(fixture.name);
  }
  return names;
}

it('every valid schema fixture is a value of its generated type', () => {
  const valid = fixtures('valid');
  expect(valid.length).toBeGreaterThan(100);
  expect([...refused(valid)]).toEqual([]);
}, 60_000);

it('an invalid schema fixture is not, unless its fault is one a type cannot carry', () => {
  const invalid = fixtures('invalid');
  // A range, a pattern, a shortest list and a number that must be whole are the check table's to find.
  const untyped = (fixture: Fixture): boolean => ['minimum', 'maximum', 'pattern', 'minItems'].includes(fixture.keyword ?? '')
    || (fixture.keyword === 'type' && typeof fixture.faulty === 'number' && !Number.isInteger(fixture.faulty));
  const typed = invalid.filter(fixture => !untyped(fixture));
  expect(typed.length).toBeGreaterThan(50);
  const names = refused(invalid);
  expect(typed.filter(fixture => !names.has(fixture.name)).map(fixture => fixture.name)).toEqual([]);
  expect(invalid.filter(fixture => untyped(fixture) && names.has(fixture.name)).map(fixture => fixture.name)).toEqual([]);
}, 60_000);
