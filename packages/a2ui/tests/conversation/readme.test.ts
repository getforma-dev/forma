// The README of the package: the page that it shows compiles as an application would have it, and its tables name every
// entry of the package and everything that `conversation` takes and gives, each with a guide that is there.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { namedExamples } from '../../../../scripts/agent-ui-readme.mjs';

// With forward slashes, as the compiler names every file, on Windows too.
const at = (file: string): string => resolve(__dirname, file).replaceAll('\\', '/');
const readme = readFileSync(at('../../README.md'), 'utf8');
const section = readme.split('## The smallest that works')[1]!.split('\n## ')[0]!;
const CODE = /```ts\n([\s\S]*?)```/.exec(section)![1]!;

function errorsOf(code: string): string[] {
  const files = new Map([[at('snippet.ts'), `${code}\nexport {};`]]);
  const entry = (name: string): string[] => [at(`../../src/${name}.ts`)];
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, skipLibCheck: true, noEmit: true, types: [],
    paths: { '@getforma/ag-ui': [at('../../../ag-ui/src/index.ts')], '@getforma/a2ui': entry('index'), '@getforma/a2ui/basic': entry('basic'), '@getforma/a2ui/adopt': entry('adopt'), '@getforma/a2ui/conversation': entry('conversation'), '@getforma/a2ui/define': entry('define') },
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
  // And what became of a sentence is no yes or no.
  expect(errorsOf(`${CODE}\nexport const isDone = (await talk.say('Milk')).kind === 'done';`)).toEqual([]);
  expect(errorsOf(`${CODE}\nexport const isDone = (await talk.say('Milk')) === true;`).join()).toMatch(/no overlap/);
}, 60_000);

it('the README is the page of the package: short, with a row for every entry and for every member of a conversation, each with a guide that is there', () => {
  expect(readme.split('\n').length).toBeLessThanOrEqual(150);
  expect(readme).toMatch(/\*\*Experimental, and not published yet\.\*\*/);
  expect(readme).toMatch(/A2UI 1\.0.*AG-UI 1\.0/s);
  const rows = readme.split('\n').filter(line => line.startsWith('| `'));
  const rowOf = (name: string): string => rows.find(row => row.split(' | ')[0]!.includes(`\`${name}\``)) ?? '';
  // Every entry that the package gives to an application.
  const { exports } = JSON.parse(readFileSync(at('../../package.json'), 'utf8')) as { exports: Record<string, unknown> };
  const entries = Object.keys(exports).filter(entry => entry !== './package.json').map(entry => `@getforma/a2ui${entry.slice(1)}`);
  expect(entries.length).toBeGreaterThanOrEqual(13);
  expect(entries.filter(entry => !rowOf(entry).includes(']('))).toEqual([]);
  // Everything that `conversation` takes, and everything that it gives: the members of the two types.
  const types = readFileSync(at('../../src/conversation/index.ts'), 'utf8');
  const membersOf = (name: string): string[] => [...new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`).exec(types)![1]!.matchAll(/^ {2}(?:readonly )?(\w+)\??[:(]/gm)].map(([, member]) => member!);
  const [taken, given] = [membersOf('ConversationOptions'), membersOf('Conversation')];
  expect(taken).toEqual(expect.arrayContaining(['url', 'tell', 'hydrate', 'fetch']));
  expect(given).toEqual(expect.arrayContaining(['say', 'opened', 'dispose', 'bridge']));
  expect(taken.filter(member => !rowOf(member).includes(']('))).toEqual([]);
  expect(given.filter(member => !rows.some(row => row.split(' | ')[0]!.includes('`talk.' + member)))).toEqual([]);
  for (const name of ['tellPerson(', 'askPerson(', 'askYesOrNo(', 'pageTools(registry)']) expect(rows.join('\n'), name).toContain(name);
  // scripts/agent-ui-guides.test.mjs follows every link of this file, to its file and to its heading.
});

/** A script of the page for work by hand. */
const byHand = (name: string): string => namedExamples(readFileSync(at('../../../../docs/agent-ui/by-hand-page.md'), 'utf8')).get(name)!;

it('the first lines for a page with the parts in hand compile with the message that is there to try them', () => {
  const parts = byHand('surface.ts');
  expect(parts).toContain('processor.onReport(report =>');
  expect(parts).toMatch(/processor\.processMessages\(\[\{ version: '1\.0', createSurface: /);
  expect(errorsOf(parts)).toEqual([]);
  expect(errorsOf(parts.replace('processor.complete();', 'processor.completed();')).join()).toMatch(/'completed' does not exist/);
}, 60_000);
