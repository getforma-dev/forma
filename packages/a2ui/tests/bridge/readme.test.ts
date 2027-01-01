// The page of the README: it compiles as an application would have it, and it does what the text says.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as agUi from '../../../ag-ui/src/index.js';
import { cut, hang, refuse, scriptAgent, type Answer } from '../../../ag-ui/src/testing.js';
import * as adopt from '../../src/adopt.js';
import * as bridging from '../../src/ag-ui.js';
import * as basic from '../../src/basic.js';
import * as a2ui from '../../src/index.js';
import { append, components, create, data, label, snapshot, type Fields } from './support.js';

// With forward slashes, as the compiler names every file, on Windows too.
const at = (file: string): string => resolve(__dirname, file).replaceAll('\\', '/');
const section = readFileSync(at('../../README.md'), 'utf8').split('## Carry it on AG-UI')[1]!.split('\n## ')[0]!;
const CODE = /```ts\n([\s\S]*?)```/.exec(section)![1]!;
/** The page that arrives drawn. */
const DRAWN = /```ts\n([\s\S]*?)```/.exec(readFileSync(at('../../README.md'), 'utf8').split('## A page that arrives drawn')[1]!)![1]!;

function errorsOf(code: string): string[] {
  const files = new Map([[at('snippet.ts'), `${code}\nexport {};`]]);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, skipLibCheck: true, noEmit: true, types: [],
    paths: { '@getforma/ag-ui': [at('../../../ag-ui/src/index.ts')], '@getforma/ag-ui/forma': [at('../../../ag-ui/src/forma.ts')], '@getforma/a2ui': [at('../../src/index.ts')], '@getforma/a2ui/basic': [at('../../src/basic.ts')], '@getforma/a2ui/adopt': [at('../../src/adopt.ts')], '@getforma/a2ui/ag-ui': [at('../../src/ag-ui.ts')], '@getforma/a2ui/approvals': [at('../../src/approvals.ts')], '@getforma/a2ui/inspector': [at('../../src/inspector.ts')] },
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

it('the lines for the inspector take the place of the one that draws, and compile', () => {
  const [panel, player] = [...readFileSync(at('../../README.md'), 'utf8').split('## See what the agent sent')[1]!.split('\n## ')[0]!.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code]) => code!);
  const [imports, lines] = [panel!, player!].map(code => [code.match(/^import .*$/gm)!.join('\n'), code.replace(/^import .*$/gm, '')]).reduce(([a, b], [c, d]) => [`${a}\n${c}`, `${b}${d}`]);
  const draws = /^export const views = renderSurfaces\(.*\n/m;
  expect(CODE).toMatch(draws);
  const page = CODE.replace(draws, '').replace(/^(?=const bridge)/m, () => `${lines}\ndeclare const text: string;\n`).replace(/^(?=const threadId)/m, () => `${imports}\n`).replace("state, text, type", 'state, text as words, type').replace('text(), activities()', 'words(), activities()');
  expect(errorsOf(page)).toEqual([]);
  expect(errorsOf(page.replace('views, client, options', 'view, client, options')).join()).toMatch(/view/);
}, 60_000);

it('the page that arrives drawn compiles, and holds its three duties', () => {
  expect(errorsOf(DRAWN)).toEqual([]);
  // The paint for the bridge, the state for the first request, and the request for what could not be taken over.
  for (const duty of ['bridge.served(paint)', '{ state: drawnFrom }', 'run({ paint: true })']) expect(DRAWN).toContain(duty);
  expect(errorsOf(DRAWN.replace('surfaces.served.find', 'surfaces.refused.find')).join()).toMatch(/'refused' does not exist/);
}, 60_000);

it('the lines for a question of the agent compile in that page', () => {
  const asks = /```ts\n([\s\S]*?)```/.exec(readFileSync(at('../../README.md'), 'utf8').split('## When the agent asks')[1]!)![1]!;
  const page = CODE.replace('state()] });', 'state(), interrupts()] });').replace(/^(?=const threadId)/m, asks.match(/^import .*$/gm)!.join('\n') + '\n') + asks.replace(/^import .*$/gm, '');
  expect(page).toContain('interrupts()] });');
  expect(errorsOf(page)).toEqual([]);
  expect(errorsOf(page.replace('answer: entries => run', 'answers: entries => run')).join()).toMatch(/'answers' does not exist/);
}, 60_000);

it('the lines for a press while a question is open take the place of the first ones, and compile', () => {
  const [, first, presses] = [...readFileSync(at('../../README.md'), 'utf8').split('## When the agent asks')[1]!.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code]) => code!).flatMap((code, index) => (index === 0 ? ['', code] : [code]));
  const before = 'processor.onAction(action => void run({ action }));\n';
  expect(CODE).toContain(before);
  const page = CODE.replace('state()] });', 'state(), interrupts()] });').replace(before, presses!.replace(/^import .*$/gm, ''))
    .replace(/^(?=const threadId)/m, `${[...first!.match(/^import .*$/gm)!, ...presses!.match(/^import .*$/gm)!].join('\n')}\n`);
  expect(page).toContain('selectInterrupts(client.store).length');
  expect(errorsOf(page)).toEqual([]);
}, 60_000);

it('a component of your own is declared by the lines of the README, and written by them', () => {
  const own = readFileSync(at('../../README.md'), 'utf8').split('## Components of your own')[1]!.split('\n## ')[0]!;
  const files = Object.fromEntries([...own.matchAll(/```tsx?\n\/\/ ([\w.]+)[^\n]*\n([\s\S]*?)```/g)].map(([, name, code]) => [name!, code!]));
  expect(Object.keys(files)).toEqual(['catalog.ts', 'Total.tsx', 'write.ts']);
  // Outside of the repository: Node takes the types out of no file in `node_modules`. The two entries come from their source.
  const folder = mkdtempSync(join(tmpdir(), 'forma-readme-'));
  try {
    for (const [name, code] of Object.entries(files)) writeFileSync(`${folder}/${name}`, code.replace(/'@getforma\/a2ui\/(define|build)'/, (_, entry: string) => JSON.stringify(pathToFileURL(at(entry === 'define' ? '../../src/define.ts' : '../../src/build/index.ts')).href)));
    execFileSync(process.execPath, [`${folder}/write.ts`], { cwd: at('../..') });
    expect(readdirSync(`${folder}/generated`)).toContain('page.ts');
    expect(readFileSync(`${folder}/generated/types.ts`, 'utf8')).toMatch(/interface TotalProps \{[\s\S]*label: string;[\s\S]*amount\?: string;/);
    expect(readFileSync(`${folder}/generated/page.ts`, 'utf8')).toContain("import { Total } from '../Total");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);

const next = readFileSync(at('../../README.md'), 'utf8').split('## When the page is loaded again')[1]!.split('\n## ')[0]!;
const lines = [...next.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, code]) => code!);
const FIRST = 'await run(); // the first paint\n';

it('the lines for a reload and for the history compile in that page', () => {
  expect(lines).toHaveLength(2);
  const page = CODE.replace(FIRST, lines.join('')).replace('import { activities,', 'import { selectState, activities,');
  expect(page).toContain('replay: true');
  expect(errorsOf(page)).toEqual([]);
}, 60_000);

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

interface Page {
  run(asks?: bridging.BridgeRequest, more?: Partial<agUi.RunRequest>): Promise<agUi.RunResult | undefined>;
  processor: a2ui.MessageProcessor;
  bridge: bridging.SurfaceBridge;
}

/** The page, run as it stands in the README. */
function open(code: string, body = '<main></main>'): Promise<Page> {
  const { outputText } = ts.transpileModule(code.replace(/^import .*$/gm, '').replace(/^export (?=const )/gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  document.body.innerHTML = body;
  const names = { ...agUi, ...adopt, ...a2ui, ...basic, ...bridging } as Fields;
  const used = Object.keys(names).filter(name => new RegExp(`\\b${name}\\b`).test(outputText) && !new RegExp(`const ${name}\\b`).test(outputText));
  const start = new Function(...used, `return (async () => { ${outputText}; return { run, processor, bridge }; })();`) as (...values: unknown[]) => Promise<Page>;
  return start(...used.map(name => names[name]));
}

const painted = (n: number): Fields => snapshot([create('s', { sendDataModel: true }), components([label('root', { '@path': '/n' })]), data('/', { n })]);

it.each([
  ['a run of five minutes in another tab', 300_000, 0],
  ['another tab that has used up the requests of the minute', 0, 60],
])('a page of the README that is opened during %s waits for it, and leaves requests for the others', async (_name, busyFor, before) => {
  vi.useFakeTimers();
  const begun = Date.now();
  // The server's own rules: 60 requests in any minute, of which each one counts that is not refused for this, and one run at a time.
  const counted: number[] = Array.from({ length: before }, () => begun);
  const recent = (): number => counted.filter(at => Date.now() - at < 60_000).length;
  const asked: Fields[] = [];
  let most = 0;
  const serve: Answer = ({ forwardedProps }) => {
    agent.answer(serve);
    if (recent() >= 60) return refuse(429, 'TOO_MANY_REQUESTS');
    counted.push(Date.now());
    if (before === 0) most = Math.max(most, recent());
    if (Date.now() - begun < busyFor) return refuse(409, 'THREAD_BUSY');
    asked.push((forwardedProps as Fields).forma as Fields);
    return [painted(1)];
  };
  const agent = scriptAgent(serve);
  vi.stubGlobal('fetch', agent.fetch);
  const opening = open(CODE.replace(FIRST, lines[0]!));
  await vi.advanceTimersByTimeAsync(Math.max(busyFor, 60_000) + 6_000);
  const { processor, bridge } = await opening;
  expect(asked).toEqual([expect.objectContaining({ replay: { version: 1 } })]);
  expect([processor.surface('s')?.dataModel.get('/'), bridge.trusted()]).toEqual([{ n: 1 }, true]);
  expect(most).toBeLessThanOrEqual(20);
});

it('the page of the README paints, takes changes, sends a press once and undoes', async () => {
  const { fetch, requests } = scriptAgent([painted(1)], [append([data('/n', 2)])], [append([data('/n', 1)])]);
  vi.stubGlobal('fetch', fetch);
  const { run, processor, bridge } = await open(CODE);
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

describe('the page of the README that arrives drawn while a run is open', () => {
  /** What the server wrote: the list as it was before the run, and the mark. The page draws the surface itself, from the block. */
  const block = { v: 1, messages: [create('s', { sendDataModel: true, components: [label('root', { '@path': '/n' })], dataModel: { n: 1 } })], messageId: 'a2ui-surface-s', shows: { n: 1 } };
  const BEHIND = `<main data-thread="t" data-behind><section class="a2ui-surface" data-a2ui-surface="s"><div class="a2ui-surface-content"></div><script type="application/json">${JSON.stringify(block)}</script></section></main>`;
  const press = { name: 'go', surfaceId: 's', sourceComponentId: 'root', timestamp: '2026-12-23T10:00:00Z', context: {} };
  const asks = (requests: readonly Fields[]): string[] => requests.map(({ forwardedProps }) => {
    const { a2uiAction, forma } = forwardedProps as { a2uiAction?: unknown; forma: Fields };
    return a2uiAction !== undefined ? 'press' : forma.replay ? 'replay' : forma.paint ? 'paint' : 'other';
  });
  const thread = (n: number): Fields[] => [{ type: 'STATE_SNAPSHOT', snapshot: { n } }, painted(n)];

  it.each<[string, Answer]>([['a server that is away', () => refuse(502, 'BAD_GATEWAY')], ['an answer that breaks off', [cut]]])('sends nothing of its old state after %s', async (_name, answer) => {
    const agent = scriptAgent(answer, thread(3) as never);
    vi.stubGlobal('fetch', agent.fetch);
    const { processor } = await open(DRAWN, BEHIND);
    expect(processor.surface('s')!.dataModel.get('/')).toEqual({ n: 1 });
    await vi.waitFor(() => expect(document.body.textContent).toContain('Load the page again.'));
    processor.surface('s')!.dispatch(press);
    await new Promise(done => setTimeout(done, 20));
    expect(asks(agent.requests as never)).toEqual(['replay']);
  });

  it('goes on from what the run did, and only then sends a press', async () => {
    const agent = scriptAgent(refuse(409, 'THREAD_BUSY'), thread(2) as never, thread(3) as never);
    vi.stubGlobal('fetch', agent.fetch);
    const { processor } = await open(DRAWN, BEHIND);
    processor.surface('s')!.dispatch(press);
    await vi.waitFor(() => expect(processor.surface('s')!.dataModel.get('/')).toEqual({ n: 2 }));
    await vi.waitFor(() => {
      processor.surface('s')!.dispatch(press);
      expect(asks(agent.requests as never)).toEqual(['replay', 'replay', 'press']);
    });
    expect(agent.requests[2]).toMatchObject({ state: { n: 2 } });
    expect(document.body.textContent).not.toContain('Load the page again.');
  });

  it('asks for no paint while a question is open, also when a surface is missing', async () => {
    const question = { type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'q', reason: 'confirmation', message: 'Clear the list?' }] } };
    const agent = scriptAgent([question] as never, thread(3) as never);
    vi.stubGlobal('fetch', agent.fetch);
    await open(DRAWN, BEHIND.replace('"v":1', '"v":2'));
    await vi.waitFor(() => expect(agent.requests).toHaveLength(1));
    await new Promise(done => setTimeout(done, 20));
    expect(asks(agent.requests as never)).toEqual(['replay']);
  });

  it('starts the rest of the page although the agent never answers', async () => {
    const agent = scriptAgent([hang]);
    vi.stubGlobal('fetch', agent.fetch);
    // The script of the page is over, so whatever imports it goes on. The client gives up by itself only after 30 s.
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the page waits for the agent')), 2_000));
    const { processor } = await Promise.race([open(DRAWN, BEHIND), late]);
    expect(processor.surface('s')!.dataModel.get('/')).toEqual({ n: 1 });
    await vi.waitFor(() => expect(asks(agent.requests as never)).toEqual(['replay']));
  });
});

it('the page of the README that is loaded again paints nothing when the thread did not come', async () => {
  const agent = scriptAgent(refuse(502, 'BAD_GATEWAY'), [painted(1)]);
  vi.stubGlobal('fetch', agent.fetch);
  const { bridge } = await open(CODE.replace(FIRST, lines[0]!));
  expect([agent.requests.length, bridge.trusted()]).toEqual([1, false]);
});
