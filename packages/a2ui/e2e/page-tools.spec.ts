// What reads and runs the calls of a page's tools is a file of its own, which a page asks for when the first call of
// its agent arrives (`tool-calls.ts` of `@getforma/ag-ui`). Here a page holds its conversation in one call, with one
// tool, and has the published files in the chunks that an application's bundler makes of them. Each test decides how
// the file comes: after 10 ms, after 3 s, or not at all.
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import { assertBuilt, expect, HERE, test } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';

interface App { told: string[]; ran: number; say(words: string): Promise<string> }
declare const app: App;

const SCRIPT = `
  import { createToolRegistry } from '@getforma/ag-ui';
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { conversation, pageTools, tellPerson } from '@getforma/a2ui/conversation';
  const app = globalThis.app = { told: [], ran: 0 };
  const registry = createToolRegistry();
  registry.register({ name: 'clock', description: 'The time of the page.', parameters: { type: 'object', properties: {}, additionalProperties: false } }, () => { app.ran += 1; return 'noon'; }, 'read-only');
  const say = tellPerson(document.querySelector('#notice'));
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: document.querySelector('[data-forma-place]'), tools: pageTools(registry), tell(outcome) { app.told.push(outcome.kind); say(outcome); } });
  app.say = async words => (await talk.say(words)).kind;`;

const DOCUMENT = '<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><main><div data-forma-place="list"><template data-forma-thread="list.1f"></template></div><p id="notice" role="status"></p></main><script type="module" src="/app/main.js"></script>';

type Coming = 10 | 3_000 | 'never';
/** What the agent does with the results of the tool: it is down, it is busy, it names a time, the network is gone, or it calls the tool again without end. */
type Results = 'down' | 'busy' | 'a time' | 'no network' | 'another call';
let files: Promise<Map<string, string>> | undefined;

test.describe('what runs the tools of a page', () => {
  test.beforeAll(assertBuilt);
  test.describe.configure({ timeout: 60_000 });

  /**
   * Opens the page. Its agent calls the tool when a person says "time", after a sentence when they say "book", and says a word to anything else and to the
   * result of the tool. Gives the files that the page asked for after its own script, by the start of their names,
   * and each request of a run that reached the agent.
   */
  async function open(page: Page, coming: { file: Coming; results?: Results }): Promise<{ asked: string[]; requests: { messages: { role: string; content?: unknown; toolCallId?: string }[]; tools: { name: string }[] }[] }> {
    files ??= build({
      stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
      conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
    }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));
    const built = await files;
    const asked: string[] = [];
    const requests: Awaited<ReturnType<typeof open>>['requests'] = [];
    await page.route(`${HERE}/agent`, route => {
      // After a request that got no answer the page asks without one whether the address redirects (D88). The network is still down.
      if (coming.results === 'no network' && !route.request().postData()) return route.abort('connectionfailed');
      const body = JSON.parse(route.request().postData() ?? '{}') as (typeof requests)[number] & { threadId: string; runId: string };
      requests.push(body);
      const { threadId, runId } = body;
      const last = body.messages.at(-1);
      const isBooking = last?.content === 'book';
      const refuse = (status: number, code: string, headers: Record<string, string> = {}) => route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify({ error: 'No.', code }) });
      if (last?.role === 'tool' || coming.results && last?.content === 'early') {
        if (coming.results === 'down') return refuse(503, 'STORE_FAILED');
        if (coming.results === 'busy') return refuse(409, 'THREAD_BUSY');
        if (coming.results === 'a time') return refuse(429, 'TOO_MANY_REQUESTS', { 'retry-after': '42' });
        if (coming.results === 'no network') return route.abort('connectionfailed');
      }
      const events = last?.role === 'user' && (isBooking || last.content === 'time') || last?.role === 'tool' && coming.results === 'another call'
        ? [...(isBooking ? [{ type: 'TEXT_MESSAGE_START', messageId: 'booked', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'booked', delta: 'Your table is booked.' }, { type: 'TEXT_MESSAGE_END', messageId: 'booked' }] : []), { type: 'TOOL_CALL_START', toolCallId: `call-${requests.length}`, toolCallName: 'clock' }, { type: 'TOOL_CALL_ARGS', toolCallId: `call-${requests.length}`, delta: '{}' }, { type: 'TOOL_CALL_END', toolCallId: `call-${requests.length}` }]
        : [{ type: 'TEXT_MESSAGE_START', messageId: `said-${requests.length}`, role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: `said-${requests.length}`, delta: 'Yes.' }, { type: 'TEXT_MESSAGE_END', messageId: `said-${requests.length}` }];
      return route.fulfill({ contentType: 'text/event-stream', body: [{ type: 'RUN_STARTED', threadId, runId }, ...events, { type: 'RUN_FINISHED', threadId, runId }].map(event => `data: ${JSON.stringify(event)}\n\n`).join('') });
    });
    await page.route(`${HERE}/app/**`, async route => {
      const name = new URL(route.request().url()).pathname.replace('/app/', '');
      if (name === '') return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: DOCUMENT });
      if (name !== 'main.js') asked.push(name.replace(/(?:-[A-Z0-9]{8})+\.js$/, ''));
      if (name.startsWith('tool-calls')) {
        if (coming.file === 'never') return route.fulfill({ status: 404, body: '' });
        await new Promise(done => setTimeout(done, coming.file as number));
      }
      return route.fulfill({ contentType: 'text/javascript', body: built.get(name) ?? '' }).catch(() => {});
    });
    await page.goto(`${HERE}/app/`);
    await page.waitForFunction(() => 'app' in globalThis);
    return { asked, requests };
  }

  test('is in none of the files that a page loads first, and a page whose agent never calls a tool never asks for it', async ({ page, problems }) => {
    const { asked, requests } = await open(page, { file: 10 });
    const built = await files!;
    const first = built.get('main.js') ?? '';
    const later = [...built].find(([name]) => name.startsWith('tool-calls-'))?.[1] ?? '';
    // What only the file has: how a call is read, what a person is asked, and which keyword of `parameters` cannot be checked.
    for (const word of ['tool-call-not-kept', 'the person did not allow it', 'cannot be checked']) expect([word, first.includes(word), later.includes(word)]).toEqual([word, false, true]);
    // It is all of its file, and the page is one file beside it: nothing that the two share is a file for every page.
    expect(later).not.toMatch(/\bimport\b/);
    expect([...built.keys()].filter(name => name.startsWith('chunk'))).toEqual([]);

    expect(await page.evaluate(() => app.say('hello'))).toBe('done');
    expect(await page.evaluate(() => app.say('and again'))).toBe('done');
    // The agent hears of the tool with every request, and the page has loaded nothing for it.
    expect(requests.map(({ tools }) => tools.map(({ name }) => name))).toEqual([['clock'], ['clock']]);
    expect([asked, await page.evaluate(() => app.ran), problems]).toEqual([[], 0, []]);
  });

  for (const coming of [10, 3_000] as const) {
    test(`that comes after ${coming} ms: the call that brought it is run once, and its result goes back to the agent`, async ({ page, problems }) => {
      const { asked, requests } = await open(page, { file: coming });
      expect(await page.evaluate(() => app.say('time'))).toBe('done');
      expect(await page.evaluate(() => app.ran)).toBe(1);
      // The second request carries the result, and nothing else went out in between.
      expect(requests.length).toBe(2);
      expect(requests[1]?.messages.filter(({ role }) => role === 'tool')).toEqual([{ id: 'call-1-result', role: 'tool', toolCallId: 'call-1', content: 'noon' }]);
      // The next call finds the file there.
      expect(await page.evaluate(() => app.say('time'))).toBe('done');
      expect([await page.evaluate(() => app.ran), asked, problems]).toEqual([2, ['tool-calls'], []]);
    });
  }

  const BEFORE: Record<Exclude<Results, 'another call'>, string> = {
    down: 'The assistant did not get that. Try again.Load the page again', busy: 'The assistant is still answering. Try again in a moment.',
    'a time': 'Not right now. Try again in 42 seconds.', 'no network': 'The assistant did not get that. Try again.',
  };
  for (const results of ['down', 'busy', 'a time', 'no network', 'another call'] as const) {
    test(`after a tool has run, and then ${results}: the person reads to look at the page first, and before the first round what they read before`, async ({ page, problems }) => {
      const { requests } = await open(page, { file: 10, results });
      // A browser says of a request that found no network when it likes, also after the test. What is thrown on the page is still heard.
      if (results === 'no network') page.removeAllListeners('console');
      if (results !== 'another call') {
        // The same end of a request before any tool: the agent has nothing of it.
        await page.evaluate(() => app.say('early'));
        await expect(page.locator('#notice')).toHaveText(BEFORE[results]);
        expect(await page.evaluate(() => app.ran)).toBe(0);
      }
      const sent = requests.length;
      expect(await page.evaluate(() => app.say('book'))).toBe(results === 'busy' || results === 'a time' ? 'busy' : 'failed');
      // The agent said that the table is booked, and the tool ran: whoever tries again books twice.
      await expect(page.locator('#notice')).toHaveText('The assistant could not finish. Look at the page before you try again.Load the page again');
      expect([await page.evaluate(() => app.ran), requests.length - sent]).toEqual(results === 'another call' ? [9, 9] : [1, 2]);
      // What the browser says of an answer that is an error.
      expect(problems.splice(0).filter(problem => !/4\d\d|503|Failed to load resource/.test(problem))).toEqual([]);
    });
  }

  for (const isOnline of [true, false]) {
    test(`that does not come after the agent has done something: the person reads to look at the page first, and not that nothing was sent, ${isOnline ? 'with' : 'without'} a network`, async ({ page, problems }) => {
      const { requests } = await open(page, { file: 'never' });
      if (!isOnline) await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { value: false }));
      expect(await page.evaluate(() => app.say('book'))).toBe('failed');
      // To load the page without a network would lose it, so the button is there only with one.
      await expect(page.locator('#notice')).toHaveText(`The assistant could not finish. Look at the page before you try again.${isOnline ? 'Load the page again' : ''}`);
      expect(requests.length).toBe(1);
      problems.length = 0;
    });
  }

  test('that does not come: the person is told, the tool does not run, the developer hears why, and the page can go on', async ({ page, problems }) => {
    const coming: { file: Coming } = { file: 'never' };
    const { asked, requests } = await open(page, coming);
    expect(await page.evaluate(() => app.say('time'))).toBe('failed');
    expect(await page.evaluate(() => [app.ran, app.told])).toEqual([0, ['sent', 'failed']]);
    expect([asked, requests.length]).toEqual([['tool-calls'], 1]);
    // The developer hears it as an error that nobody caught. The browser says of the file what it says of every file that is not there.
    expect(problems.filter(problem => problem.startsWith('uncaught:'))).toHaveLength(1);
    expect(problems.splice(0).filter(problem => !/^uncaught:|404|Failed to load resource|Loading failed for the module/.test(problem))).toEqual([]);
    // The door is open again: what needs no tool goes through.
    expect(await page.evaluate(() => app.say('hello'))).toBe('done');

    // The next call asks for the file again. A browser may keep an import that failed: then the person is told again.
    coming.file = 10;
    const again = await page.evaluate(() => app.say('time'));
    expect(['done', 'failed']).toContain(again);
    expect(await page.evaluate(() => app.ran)).toBe(again === 'done' ? 1 : 0);
    problems.length = 0;
  });
});
