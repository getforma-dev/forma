// The page of the README: it compiles as an application would have it, and it does what the text says.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { afterEach, expect, it, vi } from 'vitest';
import * as agUi from '../../../ag-ui/src/index.js';
import * as bridging from '../../src/ag-ui.js';
import * as basic from '../../src/basic.js';
import * as a2ui from '../../src/index.js';
import { append, components, create, data, label, snapshot, type Fields } from './support.js';

const at = (file: string): string => resolve(__dirname, file);
const section = readFileSync(at('../../README.md'), 'utf8').split('## Carry it on AG-UI')[1]!.split('\n## ')[0]!;
const CODE = /```ts\n([\s\S]*?)```/.exec(section)![1]!;

function errorsOf(code: string): string[] {
  const files = new Map([[at('snippet.ts'), `${code}\nexport {};`]]);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, skipLibCheck: true, noEmit: true, types: [],
    paths: { '@getforma/ag-ui': [at('../../../ag-ui/src/index.ts')], '@getforma/a2ui': [at('../../src/index.ts')], '@getforma/a2ui/basic': [at('../../src/basic.ts')], '@getforma/a2ui/ag-ui': [at('../../src/ag-ui.ts')] },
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

it('the page of the README compiles against the two packages', () => {
  expect(errorsOf(CODE)).toEqual([]);
  expect(errorsOf(CODE.replace('bridge.settled(result);', 'bridge.settle(result);')).join()).toMatch(/'settle' does not exist/);
}, 60_000);

it('the lines for a reload and for the history compile in that page', () => {
  const next = readFileSync(at('../../README.md'), 'utf8').split('## When the page is loaded again')[1]!.split('\n## ')[0]!;
  const lines = [...next.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code]) => code!);
  expect(lines).toHaveLength(2);
  const page = CODE.replace('await run(); // the first paint\n', lines.join('')).replace('import { activities,', 'import { selectState, activities,');
  expect(page).toContain('replay: true');
  expect(errorsOf(page)).toEqual([]);
}, 60_000);

afterEach(() => vi.unstubAllGlobals());

it('the page of the README paints, takes changes, sends a press once and undoes', async () => {
  const requests: agUi.RunAgentInput[] = [];
  const answers: Fields[][] = [
    [snapshot([create('s', { sendDataModel: true }), components([label('root', { '@path': '/n' })]), data('/', { n: 1 })])],
    [append([data('/n', 2)])], [append([data('/n', 1)])],
  ];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const input = JSON.parse(String(init.body)) as agUi.RunAgentInput;
    const { threadId, runId } = input;
    const events = [{ type: 'RUN_STARTED', threadId, runId }, ...answers[requests.push(input) - 1]!, { type: 'RUN_FINISHED', threadId, runId }];
    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const { outputText } = ts.transpileModule(CODE.replace(/^import .*$/gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  document.body.innerHTML = '<main></main>';
  const names = { ...agUi, ...a2ui, ...basic, ...bridging } as Fields;
  const used = Object.keys(names).filter(name => new RegExp(`\\b${name}\\b`).test(outputText) && !new RegExp(`const ${name}\\b`).test(outputText));
  const start = new Function(...used, `return (async () => { ${outputText}; return { run, processor, bridge }; })();`) as (...values: unknown[]) => Promise<{
    run(asks?: bridging.BridgeRequest, more?: Partial<agUi.RunRequest>): Promise<agUi.RunResult | undefined>; processor: a2ui.MessageProcessor; bridge: bridging.SurfaceBridge;
  }>;
  const { run, processor, bridge } = await start(...used.map(name => names[name]));
  const model = processor.surface('s')!.dataModel;
  const words = (): string | null => document.querySelector('main')!.textContent;
  expect([model.get('/'), bridge.trusted()]).toEqual([{ n: 1 }, true]);
  expect(words()).toContain('1');

  const press = { name: 'go', surfaceId: 's', sourceComponentId: 'root', timestamp: '2026-12-23T10:00:00Z', context: {} };
  processor.surface('s')!.dispatch(press);
  // The page is busy, so the second one is not sent, now or later.
  processor.surface('s')!.dispatch(press);
  await vi.waitFor(() => expect(model.get('/')).toEqual({ n: 2 }));
  await vi.waitFor(() => expect(bridge.trusted()).toBe(true));
  expect(words()).toContain('2');
  expect(requests.map(({ forwardedProps }) => Object.keys(forwardedProps as Fields))).toEqual([['forma'], ['a2uiAction', 'forma']]);

  await run({ paint: true, shows: { n: 2 } }, { state: { n: 1 } });
  expect(model.get('/')).toEqual({ n: 1 });
  expect(requests[2]).toMatchObject({ state: { n: 1 }, forwardedProps: { forma: { paint: { version: 1 }, surface: { version: 1, surfaceId: 's', shows: { n: 2 } } } } });
});
