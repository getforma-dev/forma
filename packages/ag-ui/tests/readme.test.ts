import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, expect, it, vi } from 'vitest';
import * as agUi from '../src/index.js';
import { namedExamples } from '../../../scripts/agent-ui-readme.mjs';
import { refuse, scriptAgent, type ScriptedAgent } from '../src/testing.js';
import { FINISHED, STARTED, message } from './support.js';
import { answers, call } from './tools/page.js';

/** With forward slashes, as the compiler names every file, on Windows too. */
const path = (file: string): string => fileURLToPath(new URL(file, import.meta.url)).replaceAll('\\', '/');
const readme = readFileSync(path('../README.md'), 'utf8');
// The README has the smallest page. The chat, with its tools and its dialog, is in the page for work by hand, where
// `yours.js` stands for what an application brings.
const named = namedExamples(readFileSync(path('../../../docs/agent-ui/by-hand-page.md'), 'utf8'));
const OURS = ['words.ts', 'summary.ts', 'said.ts', 'tools.ts', 'decide.ts', 'chat.ts', 'answer-with.ts'];
const YOURS = readFileSync(path('../../../e2e/agent-ui/guides/by-hand-page/yours.ts'), 'utf8');
const snippets = [...[...readme.matchAll(/^```ts\n(.*?)^```$/gms)].map(([, code]) => code ?? ''), ...OURS.map(name => named.get(name) ?? ''), `// yours.ts\n${YOURS}`];

/** What the page around a snippet has. A snippet that makes one of these itself hides it. */
const AROUND = `
import type * as agUi from '@getforma/ag-ui';
declare global {
  const client: agUi.AgUiClient;
  const threadId: string;
  const question: string;
  const draw: (messages: readonly agUi.TextMessage[]) => void;
}`;

/** The errors of each snippet, compiled as a module of an application with strict settings. One that has a file name is that file, so that another can import it. */
function errorsOf(sources: readonly string[]): string[] {
  const files = new Map([[path('./readme-around.ts'), AROUND], ...sources.map((code, index): [string, string] => [path(`./${/^\/\/ (\S+\.ts)\n/.exec(code)?.[1] ?? `readme-${index}.ts`}`), `${code}\nexport {};`])]);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, skipLibCheck: true, noEmit: true, types: ['node'],
    paths: { '@getforma/ag-ui': [path('../src/index.ts')], '@getforma/ag-ui/forma': [path('../src/forma.ts')], '@getforma/ag-ui/testing': [path('../src/testing.ts')] },
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = file => files.has(file) || fileExists(file);
  host.readFile = file => files.get(file) ?? readFile(file);
  host.getSourceFile = (file, ...rest) => {
    const code = files.get(file);
    return code === undefined ? getSourceFile(file, ...rest) : ts.createSourceFile(file, code, ts.ScriptTarget.ES2022, true);
  };
  const program = ts.createProgram([...files.keys()], options, host);
  return [...files.keys()].flatMap(file => ts.getPreEmitDiagnostics(program, program.getSourceFile(file)))
    .map(({ file, start = 0, messageText }) => `${file?.fileName.split('/').at(-1)}:${(file?.getLineAndCharacterOfPosition(start).line ?? 0) + 1} ${ts.flattenDiagnosticMessageText(messageText, ' ')}`);
}

it('the snippet of the README, and every script of the page for work by hand that needs this package alone, compile against the package', () => {
  expect(readme.match(/^```ts$/gm)).toHaveLength(1);
  expect(snippets.filter(code => code === '')).toEqual([]);
  expect(snippets.length).toBe(OURS.length + 2);
  expect(errorsOf(snippets)).toEqual([]);
}, 60_000);

it('red: a snippet that names something the package does not have', () => {
  expect(errorsOf(["import { text } from '@getforma/ag-ui';\ntext().nothing;"])).toEqual([expect.stringMatching(/^readme-0\.ts:2 Property 'nothing' does not exist/)]);
}, 60_000);

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

type Decide = (open: readonly agUi.PendingInterrupt[]) => Promise<agUi.ResumeEntry[]>;
interface Chat { say(content: string): Promise<agUi.RunResult>; tryAgain(): Promise<agUi.RunResult> }

/** A script of the page for work by hand, run as it stands there, with what it imports. */
function load<T>(name: string, modules: Record<string, unknown>): T {
  const { outputText } = ts.transpileModule(named.get(name) ?? '', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exported = {} as T;
  new Function('exports', 'require', outputText)(exported, (module: string) => {
    if (!Object.hasOwn(modules, module)) throw new Error(`${name} imports ${module}`);
    return modules[module];
  });
  return exported;
}

/** The chat of that page, with its registry, in which the person allows every call once. `decide` and `api` are the test's. */
function openChat(fetch: typeof globalThis.fetch, decide: Decide, api: object = {}): Chat {
  vi.stubGlobal('fetch', fetch);
  const tools = load('tools.ts', { '@getforma/ag-ui': agUi, './yours.js': { api, confirmDialog: async () => 'once' } });
  return load<Chat>('chat.ts', { '@getforma/ag-ui': agUi, './tools.js': tools, './decide.js': { decide } });
}

const asks = (more: object = {}) => ({ ...FINISHED, outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval', ...more }] } });
const refusal = (code: string) => refuse(409, code);
const lost = () => { throw new TypeError('the connection was lost'); };

/** Says yes while there is time, as the `decide` of that page does for a person who always agrees. */
const agrees: Decide = async open => open.map(({ id, expired }) => (expired
  ? { interruptId: id, status: 'cancelled' } : { interruptId: id, status: 'resolved', payload: { approved: true } }));

/** The status of each answer that a request had for the agent's questions. */
const statusesOf = ({ requests }: ScriptedAgent) => requests.map(({ resume }) => resume?.map(({ status }) => status));

it('the chat of the page for work by hand runs a page tool, answers a question and tries again', async () => {
  const replay = scriptAgent(
    [STARTED, ...call('c', 'book', '{"seats":2}'), FINISHED],
    // The connection is lost after the result arrived.
    [STARTED],
    [STARTED, ...message('m1', 'Booked.'), asks()],
    [STARTED, ...message('m2', 'Deleted.'), FINISHED],
  );
  const book = vi.fn(async () => ({ seat: '12A' }));
  const chat = openChat(replay.fetch, agrees, { book });

  expect(await chat.tryAgain()).toEqual({ status: 'finished' });
  expect(replay.requests).toEqual([]);
  expect((await chat.say('Two seats, and delete the report')).status).toBe('truncated');
  expect(await chat.tryAgain()).toEqual({ status: 'finished' });
  expect(book.mock.calls).toEqual([[{ seats: 2 }]]);
  expect(replay.requests.map(({ messages, resume }) => [messages.length, answers(messages).map(({ content }) => content), resume?.length])).toEqual([
    [1, [], undefined], [3, ['{"seat":"12A"}'], undefined], [3, ['{"seat":"12A"}'], undefined], [4, ['{"seat":"12A"}'], 1],
  ]);
  expect(new Set(replay.requests.map(({ runId }) => runId)).size).toBe(4);
});

it('the chat of the page for work by hand gets out when an answer was lost and the time is over', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const expiresAt = new Date(Date.now() + 600_000).toISOString();
  // Either the server never got the yes, or it took it and the page heard nothing.
  for (const [answer, statuses] of [
    [[STARTED, ...message('m1', 'The report stays.'), FINISHED], [undefined, ['resolved'], ['cancelled'], undefined]],
    [() => refusal('INTERRUPT_ANSWERED'), [undefined, ['resolved'], ['cancelled'], undefined]],
  ] as const) {
    vi.setSystemTime(Date.parse(expiresAt) - 600_000);
    const server = scriptAgent([STARTED, asks({ expiresAt })], lost, answer, [STARTED, ...message('m2', 'Hello.'), FINISHED]);
    const chat = openChat(server.fetch, agrees);
    expect((await chat.say('Delete the report')).status).toBe('rejected');
    vi.setSystemTime(Date.parse(expiresAt) + 60_000);
    // The yes cannot go out any more, so nothing is sent, and the next press asks the person again.
    expect((await chat.tryAgain()).failure?.message).toContain('has expired, so it can only be cancelled');
    expect(server.requests).toHaveLength(2);
    expect((await chat.tryAgain()).failure?.code).toBe(typeof answer === 'function' ? 'INTERRUPT_ANSWERED' : undefined);
    expect(await chat.say('Hello?')).toEqual({ status: 'finished' });
    expect(statusesOf(server)).toEqual(statuses);
  }
});

it('the chat of the page for work by hand asks again when the server refuses an answer that the clock of the page allows', async () => {
  const server = scriptAgent([STARTED, asks()], () => refusal('INTERRUPT_EXPIRED'), [STARTED, ...message('m1', 'The report stays.'), FINISHED]);
  const said = ['resolved', 'cancelled'] as const;
  let asked = 0;
  const chat = openChat(server.fetch, async open => open.map(({ id }) => ({ interruptId: id, status: said[asked++] ?? 'cancelled' })));
  expect((await chat.say('Delete the report')).failure?.code).toBe('INTERRUPT_EXPIRED');
  expect(await chat.tryAgain()).toEqual({ status: 'finished' });
  expect(statusesOf(server)).toEqual([undefined, ['resolved'], ['cancelled']]);
});

it('the chat of the page for work by hand sends what waited behind a question that another tab answered, without the answers', async () => {
  const gone = () => refusal('INTERRUPT_ANSWERED');
  const reply = [STARTED, ...message('m2', 'Hello.'), FINISHED];
  const kinds = ({ messages }: agUi.RunAgentInput) => messages.map(({ role }) => role);

  // The question was there before the message, so the message has no reply yet.
  const words = scriptAgent([STARTED, asks()], gone, reply);
  const chat = openChat(words.fetch, agrees);
  expect((await chat.say('Book two seats')).failure?.code).toBe('INTERRUPT_ANSWERED');
  expect(await chat.tryAgain()).toEqual({ status: 'finished' });
  expect(statusesOf(words)).toEqual([undefined, ['resolved'], undefined]);
  expect(words.requests.map(kinds)).toEqual([['user'], ['user'], ['user']]);

  // The same for the result of a page tool.
  const result = scriptAgent([STARTED, ...call('c', 'book', '{"seats":2}'), FINISHED], [STARTED, asks()], gone, reply);
  const booking = openChat(result.fetch, agrees, { book: async () => ({ seat: '12A' }) });
  expect((await booking.say('Book two seats')).failure?.code).toBe('INTERRUPT_ANSWERED');
  expect(await booking.tryAgain()).toEqual({ status: 'finished' });
  expect(statusesOf(result)).toEqual([undefined, undefined, ['resolved'], undefined]);
  expect(kinds(result.requests[3] as agUi.RunAgentInput)).toEqual(['user', 'assistant', 'tool']);

  // The agent had replied, so nothing waits and nothing is sent.
  const replied = scriptAgent([STARTED, ...message('m1', 'That needs your approval.'), asks()], gone);
  const settled = openChat(replied.fetch, agrees);
  expect((await settled.say('Delete the report')).failure?.code).toBe('INTERRUPT_ANSWERED');
  expect(await settled.tryAgain()).toEqual({ status: 'finished' });
  expect(replied.requests).toHaveLength(2);
});
