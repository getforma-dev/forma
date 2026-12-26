// The first screen of the README: the page that it shows compiles as an application would have it, and whoever reads
// that screen has the names for both halves of a conversation.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

// With forward slashes, as the compiler names every file, on Windows too.
const at = (file: string): string => resolve(__dirname, file).replaceAll('\\', '/');
const readme = readFileSync(at('../../README.md'), 'utf8');
const section = readme.split('## A conversation, in one call')[1]!.split('\n## ')[0]!;
const CODE = /```ts\n([\s\S]*?)```/.exec(section)![1]!;

function errorsOf(code: string): string[] {
  const files = new Map([[at('snippet.ts'), `${code}\nexport {};`]]);
  const entry = (name: string): string[] => [at(`../../src/${name}.ts`)];
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, skipLibCheck: true, noEmit: true, types: [],
    paths: { '@getforma/ag-ui': [at('../../../ag-ui/src/index.ts')], '@getforma/a2ui': entry('index'), '@getforma/a2ui/basic': entry('basic'), '@getforma/a2ui/adopt': entry('adopt'), '@getforma/a2ui/conversation': entry('conversation') },
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = file => files.has(file) || fileExists(file);
  host.readFile = file => files.get(file) ?? readFile(file);
  host.getSourceFile = (file, ...rest) => {
    const text = files.get(file);
    return text === undefined ? getSourceFile(file, ...rest) : ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  return [...files.keys()].flatMap(file => ts.getPreEmitDiagnostics(program, program.getSourceFile(file))).map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, ' '));
}

it('the page of the first screen compiles against the two packages, and not without what it has to say', () => {
  expect(errorsOf(CODE)).toEqual([]);
  // A page cannot leave out where the person is told, or where the surfaces stand.
  expect(errorsOf(CODE.replace(/^ {2}tell: .*\n/m, '')).join()).toMatch(/Property 'tell' is missing/);
  expect(errorsOf(CODE.replace(/^ {2}place: .*\n/m, '')).join()).toMatch(/Property 'place' is missing/);
  expect(errorsOf(CODE.replace(".kind === 'done'", " === true")).join()).toMatch(/no overlap/);
}, 60_000);

it('the first screen names what a reader needs for the page, and the README comes to the parts after it', () => {
  const first = readme.split('\n| Entry | What it is | Today |')[0]!;
  expect(first.indexOf('## A conversation, in one call')).toBeGreaterThan(0);
  expect(readme.indexOf('## A conversation, in one call')).toBeLessThan(readme.indexOf('| `@getforma/a2ui/engine`'));
  for (const name of ['conversation({', 'tellPerson(', 'askPerson(', 'askYesOrNo(', 'hydrate', 'data-forma-place', 'talk.say(', 'talk.answer(', 'talk.send(', 'outcome.kind', 'selectMessages(talk.client.store)', 'pageTools(registry)', 'renderInterrupts(', 'placeOf', 'threadId', 'fetch', 'talk.dispose()', 'forma-a2ui']) expect(first, name).toContain(name);
});
