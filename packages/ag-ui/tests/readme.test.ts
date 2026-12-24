import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, expect, it, vi } from 'vitest';
import * as agUi from '../src/index.js';
import { replayFetch } from '../src/testing.js';
import { FINISHED, STARTED, message } from './support.js';
import { answers, call } from './tools/page.js';

const path = (file: string): string => fileURLToPath(new URL(file, import.meta.url));
const snippets = [...readFileSync(path('../README.md'), 'utf8').matchAll(/^```ts\n(.*?)^```$/gms)].map(([, code]) => code ?? '');

/** What the page around a snippet has. A snippet that makes one of these itself hides it. */
const AROUND = `
import type * as agUi from '@getforma/ag-ui';
declare global {
  const client: agUi.AgUiClient;
  const threadId: string;
  const question: string;
  const draw: (messages: readonly agUi.TextMessage[]) => void;
  const book: agUi.Tool;
  const api: { book(args: unknown): Promise<{ seat: string }> };
  const askThePerson: (request: agUi.ConsentRequest) => Promise<boolean>;
  const confirmDialog: (options: { title: string; details: unknown; signal: AbortSignal }) => Promise<'once' | 'always' | 'no'>;
  const approvalDialog: (question: string) => Promise<boolean>;
  const decide: (open: readonly agUi.PendingInterrupt[]) => Promise<agUi.ResumeEntry[]>;
}`;

/** The errors of each snippet, compiled as a module of an application with strict settings. */
function errorsOf(sources: readonly string[]): string[] {
  const files = new Map([[path('./readme-around.ts'), AROUND], ...sources.map((code, index): [string, string] => [path(`./readme-${index}.ts`), `${code}\nexport {};`])]);
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'],
    strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, skipLibCheck: true, noEmit: true, types: [],
    paths: { '@getforma/ag-ui': [path('../src/index.ts')], '@getforma/ag-ui/forma': [path('../src/forma.ts')] },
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

it('every snippet of the README compiles against the package', () => {
  expect(snippets.length).toBeGreaterThanOrEqual(5);
  expect(errorsOf(snippets)).toEqual([]);
}, 60_000);

it('red: a snippet that names something the package does not have', () => {
  expect(errorsOf(["import { text } from '@getforma/ag-ui';\ntext().nothing;"])).toEqual([expect.stringMatching(/^readme-0\.ts:2 Property 'nothing' does not exist/)]);
}, 60_000);

afterEach(() => { vi.unstubAllGlobals(); });

it('the chat of the README runs a page tool, answers a question and tries again', async () => {
  const chat = snippets.find(code => code.includes('tryAgain')) ?? '';
  const { outputText } = ts.transpileModule(chat, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const replay = replayFetch(
    [STARTED, ...call('c', 'book', '{"seats":2}'), FINISHED],
    // The connection is lost after the result arrived.
    [STARTED],
    [STARTED, ...message('m1', 'Booked.'), { ...FINISHED, outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval' }] } }],
    [STARTED, ...message('m2', 'Deleted.'), FINISHED],
  );
  vi.stubGlobal('fetch', replay.fetch);
  const book = vi.fn(async () => ({ seat: '12A' }));
  const decide = async (open: readonly agUi.PendingInterrupt[]) => open.map(({ id }) => ({ interruptId: id, status: 'resolved', payload: { approved: true } }));
  const exported = {} as { say(content: string): Promise<agUi.RunResult>; tryAgain(): Promise<agUi.RunResult | undefined> };
  new Function('exports', 'require', 'askThePerson', 'api', 'decide', outputText)(exported, () => agUi, async () => true, { book }, decide);

  expect(await exported.tryAgain()).toBeUndefined();
  expect((await exported.say('Two seats, and delete the report')).status).toBe('truncated');
  expect(await exported.tryAgain()).toEqual({ status: 'finished' });
  expect(book.mock.calls).toEqual([[{ seats: 2 }]]);
  expect(replay.requests.map(({ messages, resume }) => [messages.length, answers(messages).map(({ content }) => content), resume?.length])).toEqual([
    [1, [], undefined], [3, ['{"seat":"12A"}'], undefined], [3, ['{"seat":"12A"}'], undefined], [4, ['{"seat":"12A"}'], 1],
  ]);
  expect(new Set(replay.requests.map(({ runId }) => runId)).size).toBe(4);
});
