// The page for work by hand, docs/agent-ui/by-hand-page.md: its scripts compile as an application would have them, with
// the settings of a strict one and against the source, and they do what the text says.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as core from '@getforma/core';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as agUi from '../../../ag-ui/src/index.js';
import { cut, hang, refuse, scriptAgent, type Answer } from '../../../ag-ui/src/testing.js';
import { namedExamples } from '../../../../scripts/agent-ui-readme.mjs';
import * as adopt from '../../src/adopt.js';
import * as bridging from '../../src/ag-ui.js';
import * as basic from '../../src/basic.js';
import * as a2ui from '../../src/index.js';
import { append, components, create, data, label, snapshot, status, type Fields } from './support.js';

// With forward slashes, as the compiler names every file, on Windows too.
const at = (file: string): string => resolve(__dirname, file).replaceAll('\\', '/');
const GUIDE = readFileSync(at('../../../../docs/agent-ui/by-hand-page.md'), 'utf8');
const named = namedExamples(GUIDE);
const script = (name: string): string => {
  const code = named.get(name);
  if (code === undefined) throw new Error(`the page for work by hand has no script ${name}`);
  return code;
};
/** The page with a bridge. */
const CODE = script('page.ts');
/** The page that arrives drawn. */
const DRAWN = script('drawn.ts');

/** What the compiler says of these scripts, each under its name, so that one imports another as the page shows it. */
function errorsOf(scripts: Readonly<Record<string, string>>): string[] {
  const files = new Map(Object.entries(scripts).map(([name, code]) => [at(name), `${code}\nexport {};`]));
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

it('the page with a bridge compiles against the two packages, and shows the question in place of a press while one is open', () => {
  expect(errorsOf({ 'page.ts': CODE })).toEqual([]);
  expect(errorsOf({ 'page.ts': CODE.replace('bridge.settled(result);', 'bridge.settle(result);') }).join()).toMatch(/'settle' does not exist/);
  // The family is named, and a press is held back by what it holds.
  expect(CODE).toContain('state(), interrupts()] });');
  expect(CODE).toMatch(/if \(selectInterrupts\(client\.store\)\.length > 0\) .*\n +else void run\(\{ action \}\);/);
}, 60_000);

it('the lines for the inspector name the parts of that page, and a recording is played as the page says', () => {
  const panel = script('panel.ts');
  expect(errorsOf({ 'page.ts': CODE, 'panel.ts': panel })).toEqual([]);
  expect(errorsOf({ 'page.ts': CODE, 'panel.ts': panel.replace('views, client, options', 'view, client, options') }).join()).toMatch(/view/);
  // The player is a row of the table there. Its calls compile as the row writes them.
  const row = GUIDE.split('\n').find(line => line.startsWith('| `replay` |')) ?? '';
  for (const call of ['`replay(readRecording(text), element, { catalogs })`', '`await player.go(player.length)`']) expect(row).toContain(call);
  const player = "import { basicCatalog } from '@getforma/a2ui/basic';\nimport { readRecording, replay } from '@getforma/a2ui/inspector';\ndeclare const text: string;\ndeclare const element: HTMLElement;\nconst catalogs = [basicCatalog];\nconst player = replay(readRecording(text), element, { catalogs });\nawait player.go(player.length);\n";
  expect(errorsOf({ 'player.ts': player })).toEqual([]);
  expect(errorsOf({ 'player.ts': player.replace('player.length', 'player.size') }).join()).toMatch(/'size' does not exist/);
}, 60_000);

it('the page that arrives drawn compiles, and holds its three duties', () => {
  expect(errorsOf({ 'drawn.ts': DRAWN })).toEqual([]);
  // The paint for the bridge, the state for the first request, and the request for what could not be taken over.
  for (const duty of ['bridge.served(paint)', '{ state: drawnFrom }', 'run({ paint: true })']) expect(DRAWN).toContain(duty);
  expect(errorsOf({ 'drawn.ts': DRAWN.replace('surfaces.served.find', 'surfaces.refused.find') }).join()).toMatch(/'refused' does not exist/);
}, 60_000);

it('the lines for a question of the agent compile beside that page', () => {
  const asks = script('questions.ts');
  expect(asks).toContain("from './page.js'");
  expect(errorsOf({ 'page.ts': CODE, 'questions.ts': asks })).toEqual([]);
  expect(errorsOf({ 'page.ts': CODE, 'questions.ts': asks.replace('answer: entries => run', 'answers: entries => run') }).join()).toMatch(/'answers' does not exist/);
}, 60_000);

const FIRST = 'await run(); // the first paint\n';
/** What a script says without its imports and its exports, to stand in another one. */
const lines = (name: string): string => script(name).replace(/^import .*$/gm, '').replace(/^export (?=(?:const|async function|function) )/gm, '');
/** The page that was loaded again: the last line that the text gives it, with the function of `reload.ts` before it. */
const LAST = 'await openThread(run, bridge);';
const RELOADED = CODE.replace(FIRST, () => `${lines('reload.ts')}\n${LAST}\n`);

it('the lines for a reload and for the history compile beside that page', () => {
  expect(CODE).toContain(FIRST);
  expect(GUIDE).toContain(`its last line is\nthen \`${LAST}\``);
  expect(script('reload.ts')).toContain('replay: true');
  expect(errorsOf({ 'page.ts': CODE.replace(FIRST, `${LAST}\n`).replace(/^(?=const threadId)/m, "import { openThread } from './reload.js';\n"), 'reload.ts': script('reload.ts'), 'history.ts': script('history.ts') })).toEqual([]);
}, 60_000);

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

interface Page {
  run(asks?: bridging.BridgeRequest, more?: Partial<agUi.RunRequest>): Promise<agUi.RunResult | undefined>;
  processor: a2ui.MessageProcessor;
  bridge: bridging.SurfaceBridge;
}

/** The page, run as it stands in the guide. */
function open(code: string, body = '<main></main>'): Promise<Page> {
  const { outputText } = ts.transpileModule(code.replace(/^import .*$/gm, '').replace(/^export (?=(?:const|async function|function) )/gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  document.body.innerHTML = body;
  const names = { createSignal: core.createSignal, ...agUi, ...adopt, ...a2ui, ...basic, ...bridging } as Fields;
  const used = Object.keys(names).filter(name => new RegExp(`\\b${name}\\b`).test(outputText) && !new RegExp(`const ${name}\\b`).test(outputText));
  const start = new Function(...used, `return (async () => { ${outputText}; return { run, processor, bridge }; })();`) as (...values: unknown[]) => Promise<Page>;
  return start(...used.map(name => names[name]));
}

const painted = (n: number): Fields => snapshot([create('s', { sendDataModel: true }), components([label('root', { '@path': '/n' })]), data('/', { n })]);

it.each([
  ['a run of five minutes in another tab', 300_000, 0],
  ['another tab that has used up the requests of the minute', 0, 60],
])('a page that is loaded again during %s waits for it, and leaves requests for the others', async (_name, busyFor, before) => {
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
  const opening = open(RELOADED);
  await vi.advanceTimersByTimeAsync(Math.max(busyFor, 60_000) + 6_000);
  const { processor, bridge } = await opening;
  expect(asked).toEqual([expect.objectContaining({ replay: { version: 1 } })]);
  expect([processor.surface('s')?.dataModel.get('/'), bridge.trusted()]).toEqual([{ n: 1 }, true]);
  expect(most).toBeLessThanOrEqual(20);
});

it('a page that was loaded again reads in `run` that the last answer was cut, and not behind the loop, which asks for the screen next', async () => {
  const [, when = ''] = /Ask for it in `run`, right behind `client\.run`:\s+`(if \(.*\))`/.exec(GUIDE) ?? [];
  const RUNS = 'const result = await client.run(request, bridge.hooks(client.store));\n';
  const reads = (code: string): string => code.replace(RUNS, () => `${RUNS}${when} globalThis.hears('cut');\n`).replace(`${LAST}\n`, () => `${LAST}\nglobalThis.hears(client.store.outcome()?.type);\n`);
  expect(CODE).toContain(RUNS);
  const ends = (type: string): Fields => ({ type: 'RUN_FINISHED', outcome: { type } });
  for (const [last, heard] of [['cancelled', ['cut', 'success']], ['success', ['success']]] as const) {
    const { fetch, requests } = scriptAgent([ends(last)], [painted(1), ends('success')]);
    vi.stubGlobal('fetch', fetch);
    const hears = vi.fn();
    vi.stubGlobal('hears', hears);
    const { processor } = await open(reads(RELOADED));
    expect(requests.map(({ forwardedProps }) => Object.keys((forwardedProps as { forma: Fields }).forma)[0])).toEqual(['replay', 'paint']);
    expect([hears.mock.calls.flat(), processor.surface('s')?.dataModel.get('/')]).toEqual([heard, { n: 1 }]);
  }
});

it('the page with a bridge paints, takes changes, sends a press once and undoes', async () => {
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

it('the lines for one status line compile beside that page, and say what failed until the next question', async () => {
  const statuses = script('statuses.ts');
  expect(errorsOf({ 'page.ts': CODE, 'statuses.ts': statuses })).toEqual([]);
  expect(errorsOf({ 'page.ts': CODE, 'statuses.ts': statuses.replace('setEarlier(bridge.statuses())', 'setEarlier(bridge.status())') }).join()).toMatch(/'status' does not exist/);

  const building = status({ status: 'building' }, 'b');
  vi.stubGlobal('fetch', scriptAgent([status({ status: 'failed' })], [], [building, { ...painted(1), messageId: 'b' }]).fetch);
  // The function of the script is called by the page, before each question.
  const { run } = await open(`${CODE}\n${lines('statuses.ts')}\nglobalThis.startQuestion = startQuestion;`);
  const { startQuestion } = globalThis as unknown as { startQuestion(): void };
  const says = (): string => document.querySelector('.a2ui-status-text')!.textContent ?? '';
  // What failed in the first paint is said, and stays while nothing else is asked.
  expect(says()).not.toBe('');
  await run();
  expect(says()).not.toBe('');
  startQuestion();
  expect(says()).toBe('');
  const seen: string[] = [];
  const watch = new MutationObserver(() => seen.push(says()));
  watch.observe(document.querySelector('.a2ui-status-text')!, { childList: true, characterData: true, subtree: true });
  await run();
  watch.disconnect();
  // The surface is there, and the old failure does not come back.
  expect([says(), document.querySelector('main')!.textContent]).toEqual(['', expect.stringContaining('1')]);
  delete (globalThis as { startQuestion?: unknown }).startQuestion;
}, 60_000);

it('what a person typed after a press that was not sent may be taken by the answer to the one before, as the row says', async () => {
  const row = GUIDE.split('\n').find(line => line.startsWith('| What a person types meanwhile |')) ?? '';
  expect(row).toContain('the answer to an earlier press may still take them. So may it after a press that you did not send because a run was open.');
  const form = [
    { id: 'root', component: 'Column', children: ['name', 'add'] }, { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } },
    { id: 'add', component: 'Button', child: 'add_label', action: { event: { name: 'add', context: { name: { '@path': '/name' } } } } }, label('add_label', 'Add'),
  ];
  /** Types two things, with a press after the first, which the agent answers by emptying the field. Gives what the field holds when the person has left it. */
  const typed = async (isPressedAgain: boolean): Promise<string> => {
    let answer: () => void = () => {};
    const waits = new Promise<void>(resolve => { answer = resolve; });
    vi.stubGlobal('fetch', scriptAgent([snapshot([create('s', { sendDataModel: true, components: form, dataModel: { name: '' } })])], async function* () { await waits; yield append([data('/name', '')]); } as Answer).fetch);
    const { processor } = await open(CODE);
    const field = document.querySelector('input')!;
    const press = document.querySelector<HTMLButtonElement>('main button')!;
    const type = (words: string): void => { field.focus(); field.value = words; field.dispatchEvent(new Event('input', { bubbles: true })); };
    type('Eggs');
    press.click();
    type('Milk');
    if (isPressedAgain) press.click();
    answer();
    const { dataModel } = processor.surface('s')!;
    await vi.waitFor(() => expect(dataModel.get('/name')).toBe(''));
    // They leave the field. What is theirs goes into the data then, and what was sent gives way to the agent's value.
    field.blur();
    await vi.waitFor(() => expect(dataModel.get('/name')).toBe(field.value));
    return field.value;
  };
  expect([await typed(false), await typed(true)]).toEqual(['Milk', '']);
});

describe('the page that arrives drawn while a run is open', () => {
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

/** The two loops of the guide: the page that asks for its thread, and the one that a server drew. */
const LOOPS: [name: string, code: string, body?: string][] = [
  ['reload.ts', RELOADED],
  ['drawn.ts', DRAWN, '<main data-thread="t" data-behind></main>'],
];
describe.each(LOOPS)('the loop of %s', (name, code, body) => {
  const forma = (requests: readonly Fields[]): string[] => requests.map(({ forwardedProps }) => ((forwardedProps as Fields).forma as Fields).replay !== undefined ? 'thread' : 'screen');
  const BUSY = (): Response => refuse(409, 'THREAD_BUSY');
  const CHANGED = (): Response => refuse(409, 'THREAD_CHANGED');
  /** A thread that has words and no surface yet, so the page needs its screen. */
  const THREAD = [{ type: 'STATE_SNAPSHOT', snapshot: { n: 1 } }, { type: 'MESSAGES_SNAPSHOT', messages: [{ id: 'u', role: 'user', content: 'Hi' }] }] as never;
  const opened = async (...answers: Answer[]) => {
    vi.useFakeTimers();
    const agent = scriptAgent(...answers);
    vi.stubGlobal('fetch', agent.fetch);
    const opening = open(code, body);
    await vi.advanceTimersByTimeAsync(60_000);
    return { ...await opening, asked: forma(agent.requests as never) };
  };

  it('asks for the screen again while the run of another tab is open', async () => {
    const { asked, processor } = await opened(THREAD, BUSY, BUSY, [painted(1)]);
    expect([asked, processor.surface('s')?.dataModel.get('/')]).toEqual([['thread', 'screen', 'screen', 'screen'], { n: 1 }]);
  });

  it('begins again with the thread when somebody wrote to it in between, and gives up the fifth time', async () => {
    const { asked, processor } = await opened(THREAD, CHANGED, THREAD, [painted(2)]);
    expect([asked, processor.surface('s')?.dataModel.get('/')]).toEqual([['thread', 'screen', 'thread', 'screen'], { n: 2 }]);
    const always = await opened(...Array.from({ length: 7 }, () => [THREAD, CHANGED]).flat());
    expect(always.asked).toEqual(Array.from({ length: 5 }, () => ['thread', 'screen']).flat());
    if (name === 'drawn.ts') expect(document.body.textContent).toContain('Load the page again.');
  });
});

it('the page that is loaded again paints nothing when the thread did not come', async () => {
  const agent = scriptAgent(refuse(502, 'BAD_GATEWAY'), [painted(1)]);
  vi.stubGlobal('fetch', agent.fetch);
  const { bridge } = await open(RELOADED);
  expect([agent.requests.length, bridge.trusted()]).toEqual([1, false]);
});
