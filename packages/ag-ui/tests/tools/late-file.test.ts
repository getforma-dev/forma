// What reads and runs the calls of a page's tools is a file that a page loads with the first call of a stream
// (src/tool-calls.ts). Each test here starts from modules of its own, so that the file is not there, and decides
// itself when it comes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConsentRequest, Message, Tool, ToolCallView, ToolRegistryOptions } from '../../src/index.js';
import type { Answer } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED } from '../support.js';
import { answers, call, saysWhy } from './page.js';

const FILE = '../../src/tool-calls.js';
const CLOCK: Tool = { name: 'clock', description: 'The time of the page.', parameters: { type: 'object', properties: {}, additionalProperties: false } };
const ERASE: Tool = { name: 'erase', description: 'Erases the list.' };

/** How the file comes: after `arrive()`, or not at all while `gone` is set. */
async function start(options: ToolRegistryOptions = {}) {
  vi.resetModules();
  const coming = { gone: false, asked: 0 };
  let arrive = (): void => {};
  const held = new Promise<void>(resolve => { arrive = resolve; });
  vi.doMock(FILE, async () => {
    coming.asked += 1;
    if (coming.gone) throw new TypeError(NOT_FETCHED);
    await held;
    return vi.importActual(FILE);
  });
  const own = await import('../../src/index.js');
  const { scriptAgent } = await import('../../src/testing.js');
  const { TOOLS_PATIENCE, NOT_LOADED, later } = await import('../../src/families/tools.js');
  const asked: ConsentRequest[] = [];
  const registry = own.createToolRegistry({ consent: request => { asked.push(request); return true; }, ...options });
  const ran: unknown[] = [];
  registry.register(CLOCK, args => { ran.push(args); return 'noon'; }, 'read-only');
  registry.register(ERASE, args => { ran.push(args); return 'erased'; }, 'side-effects');
  /** Until every turn that the file's arrival takes is over. The test runner brings a module in several of them. */
  const settled = async (): Promise<void> => { for (let turn = 0; turn < 10; turn += 1) await new Promise(resolve => setImmediate(resolve)); };
  /** A page of one client, whose agent answers each request with the next list of events. */
  const page = (...responses: Answer[]) => {
    const agent = scriptAgent(...responses);
    const client = own.createAgUiClient({ url: '/run', families: [own.text(), own.tools(registry)], fetch: agent.fetch });
    let count = 0;
    return { client, requests: agent.requests, run: () => client.run({ ...REQUEST, runId: `r${count++}`, messages: client.store.conversation() }) };
  };
  return { own, registry, asked, ran, coming, page, settled, later, TOOLS_PATIENCE, NOT_LOADED, arrive: async () => { arrive(); await settled(); } };
}

/** A call as a page has it that made it by hand, or kept it from an earlier visit. */
const view = (id: string, name: string): ToolCallView => ({ id, type: 'function', function: { name, arguments: '{}' }, open: false, args: {} });
const answerTo = (id: string): Message => ({ id: `${id}-result`, role: 'tool', toolCallId: id, content: 'elsewhere' });
/** What the developer hears: the message of each error. The test runner wraps the one that its stand-in for the file throws. */
const reported = (): string[] => {
  const errors: string[] = [];
  vi.stubGlobal('reportError', (error: { message: string; cause?: { message: string } }) => errors.push(error.cause?.message ?? error.message));
  return errors;
};
const NOT_FETCHED = 'Failed to fetch dynamically imported module';

afterEach(() => {
  vi.doUnmock(FILE);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the file that reads and runs the calls of a page\'s tools', () => {
  it('is not asked for by a page whose agent never calls a tool, and such a page offers its tools all the same', async () => {
    const { own, registry, coming, page } = await start();
    const { client, requests, run } = page([STARTED, { type: 'TEXT_MESSAGE_START', messageId: 'm', role: 'assistant' }, { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'Noon.' }, { type: 'TEXT_MESSAGE_END', messageId: 'm' }, FINISHED], [STARTED, FINISHED]);
    expect((await run()).status).toBe('finished');
    expect((await run()).status).toBe('finished');
    expect(requests.map(each => each.tools)).toEqual([[CLOCK, ERASE], [CLOCK, ERASE]]);
    expect([own.selectToolCalls(client.store), own.selectPendingToolCalls(client.store), own.selectToolRecords(client.store), registry.results()]).toEqual([[], [], [], []]);
    expect(coming.asked).toBe(0);
  });

  it('is asked for by the first event of a call, the stream waits for it there, and the call is read and run once when it is here', async () => {
    const { own, registry, ran, coming, page, arrive, settled } = await start();
    const { client, requests, run } = page([STARTED, ...call('c', 'clock', '{}'), FINISHED], [STARTED, FINISHED]);
    let result: unknown;
    const running = run().then(settled => { result = settled; });
    await settled();
    // The run is open, and the page has nothing of the call yet.
    expect([coming.asked, result, client.store.status(), own.selectToolCalls(client.store)]).toEqual([1, undefined, 'running', []]);

    await arrive();
    await running;
    expect(result).toEqual({ status: 'finished' });
    const [pending] = own.selectPendingToolCalls(client.store);
    expect(pending).toMatchObject({ id: 'c', open: false, args: {}, function: { name: 'clock' } });
    await Promise.all([registry.run(pending!), registry.run(pending!)]);
    expect(ran).toEqual([{}]);
    await run();
    expect(answers(requests[1]?.messages)).toEqual([{ id: 'c-result', role: 'tool', toolCallId: 'c', content: 'noon' }]);
    expect(own.selectToolRecords(client.store)).toMatchObject([{ callId: 'c', name: 'clock', effect: 'read-only', ran: true }]);
    // Once in a page, whatever the number of calls and of requests.
    expect(coming.asked).toBe(1);
  });

  it('that does not come rejects the run and is reported, nothing of the call is kept, and the next call asks for it again', async () => {
    const { own, ran, coming, page, arrive } = await start();
    const errors = reported();
    coming.gone = true;
    const { client, run } = page([STARTED, ...call('c', 'clock', '{}'), FINISHED], [STARTED, ...call('d', 'clock', '{}'), FINISHED]);
    expect(await run()).toMatchObject({ status: 'rejected', failure: { kind: 'internal' } });
    expect(errors).toEqual([NOT_FETCHED]);
    expect([own.selectToolCalls(client.store), ran, coming.asked]).toEqual([[], [], 1]);

    coming.gone = false;
    const again = run();
    await arrive();
    expect(await again).toEqual({ status: 'finished' });
    expect(own.selectPendingToolCalls(client.store)).toMatchObject([{ id: 'd' }]);
    expect(coming.asked).toBe(2);
  });

  it('that takes longer than ten seconds ends the wait, and the run says what the page could not load', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { coming, page, TOOLS_PATIENCE, NOT_LOADED } = await start();
    const errors = reported();
    const { run } = page([STARTED, ...call('c', 'clock', '{}'), FINISHED]);
    const running = run();
    await vi.advanceTimersByTimeAsync(TOOLS_PATIENCE - 1);
    expect([coming.asked, errors]).toEqual([1, []]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await running).toEqual({ status: 'rejected', failure: { kind: 'internal', message: NOT_LOADED } });
    expect(errors).toEqual(['the page could not load what runs its tools']);
  });

  it('that comes after the ten seconds is still taken: the next call is read and run, and nobody asks for the file again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { own, registry, ran, coming, page, arrive, later, TOOLS_PATIENCE } = await start();
    reported();
    const { client, run } = page([STARTED, ...call('c', 'clock', '{}'), FINISHED], [STARTED, ...call('d', 'clock', '{}'), FINISHED]);
    const running = run();
    await vi.advanceTimersByTimeAsync(TOOLS_PATIENCE);
    expect((await running).status).toBe('rejected');
    await arrive();
    // The page has it without another call that asks for it.
    await vi.waitFor(() => expect(later()).toBeDefined());
    expect(await run()).toEqual({ status: 'finished' });
    await Promise.all(own.selectPendingToolCalls(client.store).map(registry.run));
    expect([ran, coming.asked]).toEqual([[{}], 1]);
  });

  it('is asked for by a result too, when that is the first event of a tool in the stream: for a call that a snapshot brought', async () => {
    const { own, coming, arrive } = await start();
    const { scriptAgent } = await import('../../src/testing.js');
    const held: Message = { id: 'a', role: 'assistant', toolCalls: [{ id: 'c', type: 'function', function: { name: 'search', arguments: '{}' } }] };
    const agent = scriptAgent([STARTED, { type: 'MESSAGES_SNAPSHOT', messages: [held] }, { type: 'TOOL_CALL_RESULT', messageId: 'r', toolCallId: 'c', content: 'found' }, FINISHED]);
    const all = own.createAgUiClient({ url: '/run', families: [own.snapshots(), own.tools()], fetch: agent.fetch });
    const running = all.run(REQUEST);
    await arrive();
    expect(await running).toEqual({ status: 'finished' });
    expect(own.selectToolCalls(all.store)).toMatchObject([{ id: 'c', open: false, result: { id: 'r', role: 'tool', toolCallId: 'c', content: 'found' } }]);
    expect(coming.asked).toBe(1);
  });

  it('that a run waits for does not keep the page from ending the run', async () => {
    // The ten seconds never pass here, so only `stop()` can end the wait.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { page, settled } = await start();
    const errors = reported();
    const { client, run } = page([STARTED, ...call('c', 'clock', '{}'), FINISHED]);
    let result: unknown;
    void run().then(ended => { result = ended; });
    await settled();
    client.stop();
    await settled();
    expect(result).toEqual({ status: 'aborted' });
    expect(errors).toEqual([]);
  });

  it('is not needed for the calls that a conversation holds already: they are shown with their arguments', async () => {
    const { own, coming } = await start();
    const { scriptAgent } = await import('../../src/testing.js');
    const held: Message = { id: 'a', role: 'assistant', toolCalls: [{ id: 'c', type: 'function', function: { name: 'clock', arguments: '{"zone":"UTC","__proto__":{"x":1}}' } }] };
    const agent = scriptAgent([STARTED, { type: 'MESSAGES_SNAPSHOT', messages: [held, answerTo('c')] }, FINISHED]);
    const all = own.createAgUiClient({ url: '/run', families: [own.snapshots(), own.tools()], fetch: agent.fetch });
    expect((await all.run(REQUEST)).status).toBe('finished');
    const [shown] = own.selectToolCalls(all.store);
    expect(shown).toEqual({ ...held.toolCalls![0], open: false, args: { zone: 'UTC' }, result: answerTo('c') });
    expect(Object.hasOwn(shown!.args as object, '__proto__')).toBe(false);
    expect(own.selectToolCalls(all.store)[0]).toBe(shown);
    expect([own.selectPendingToolCalls(all.store), coming.asked]).toEqual([[], 0]);
  });
});

describe('a call that is run by hand before the file is there', () => {
  it('asks for the file and runs once when it is here, and until then the registry says what is so', async () => {
    const { registry, ran, coming, arrive, settled } = await start();
    const first = registry.run(view('c', 'clock'));
    const second = registry.run(view('c', 'clock'));
    await settled();
    expect([coming.asked, ran, registry.results(), registry.records(), registry.definitions()]).toEqual([1, [], [], [], [CLOCK, ERASE]]);
    await arrive();
    await Promise.all([first, second]);
    expect(ran).toEqual([{}]);
    expect(registry.results()).toEqual([{ id: 'c-result', role: 'tool', toolCallId: 'c', content: 'noon' }]);
    expect(registry.records()).toMatchObject([{ callId: 'c', ran: true }]);
  });

  it('is turned down for good by closeConsent() that was said meanwhile, and a call that comes after that is asked about', async () => {
    const { registry, asked, ran, arrive } = await start();
    const closed = registry.run(view('c', 'erase'));
    registry.closeConsent();
    const open = registry.run(view('d', 'erase'));
    await arrive();
    await Promise.all([closed, open]);
    expect(asked.map(({ call }) => call.id)).toEqual(['d']);
    expect(ran).toEqual([{}]);
    expect(registry.results()).toEqual([saysWhy('c', 'the person did not allow it'), { id: 'd-result', role: 'tool', toolCallId: 'd', content: 'erased' }]);
    expect(registry.records()).toMatchObject([{ callId: 'c', answer: 'unanswered', ran: false }, { callId: 'd', answer: 'allowed', ran: true }]);
  });

  it('is done with when a request has answered it, and never runs', async () => {
    const { registry, ran, arrive } = await start();
    const waits = registry.run(view('c', 'clock'));
    registry.sent([answerTo('c')]);
    await arrive();
    await waits;
    await registry.run(view('c', 'clock'));
    expect([ran, registry.results(), registry.records()]).toEqual([[], [], []]);
  });

  it('is done with when a request has answered it also where the file then does not come: nothing is answered a second time', async () => {
    const { registry, ran, coming } = await start();
    const errors = reported();
    coming.gone = true;
    const waits = registry.run(view('c', 'clock'));
    registry.sent([answerTo('c')]);
    await waits;
    expect([ran, registry.results(), errors]).toEqual([[], [], [NOT_FETCHED]]);
  });

  it('a request that goes out while the file is still not there carries the answers that wait, and turns down for good what has to ask', async () => {
    const { registry, asked, ran, coming, page, arrive, NOT_LOADED } = await start();
    reported();
    coming.gone = true;
    await registry.run(view('c', 'clock'));
    coming.gone = false;
    const waits = registry.run(view('d', 'erase'));
    // The server refuses it, so no run starts that would close the question as well.
    const { refuse } = await import('../../src/testing.js');
    const { requests, run } = page(refuse(503, 'STORE_FAILED'));
    expect((await run()).status).toBe('rejected');
    expect(answers(requests[0]?.messages)).toEqual([saysWhy('c', NOT_LOADED)]);
    await arrive();
    await waits;
    expect([asked, ran]).toEqual([[], []]);
    // No run has started with the first answer, so both go with the next request.
    expect(registry.results()).toEqual([saysWhy('c', NOT_LOADED), saysWhy('d', 'the person did not allow it')]);
  });

  it('runs under a scope that was granted meanwhile, and asks when the scope was withdrawn again', async () => {
    const { registry, asked, ran, arrive } = await start({ consent: () => false });
    expect(() => registry.grant('none', 'always')).toThrow('there is no tool named none');
    registry.grant('erase', 'until the page closes');
    const under = registry.run(view('c', 'erase'));
    await arrive();
    await under;
    expect(registry.records()).toMatchObject([{ callId: 'c', scope: 'until the page closes', ran: true }]);
    registry.withdraw('erase');
    await registry.run(view('d', 'erase'));
    expect([asked, ran]).toEqual([[], [{}]]);
    expect(registry.results().at(-1)).toEqual(saysWhy('d', 'the person did not allow it'));
  });

  it('is answered as failed when the file does not come, the developer hears why, and the next call asks again and runs', async () => {
    const { registry, ran, coming, arrive, NOT_LOADED } = await start();
    const errors = reported();
    coming.gone = true;
    await Promise.all([registry.run(view('c', 'clock')), registry.run(view('d', 'clock'))]);
    expect(registry.results()).toEqual([saysWhy('c', NOT_LOADED), saysWhy('d', NOT_LOADED)]);
    expect(errors).toEqual([NOT_FETCHED, NOT_FETCHED]);
    expect([ran, coming.asked]).toEqual([[], 1]);

    coming.gone = false;
    const next = registry.run(view('e', 'clock'));
    await arrive();
    await next;
    expect([ran, coming.asked]).toEqual([[{}], 2]);
    // A request carries the answers that waited, and then they are gone.
    registry.sent(registry.results());
    expect(registry.results()).toEqual([]);
  });
});

describe('parameters that cannot be checked', () => {
  const BAD: Tool = { name: 'pick', description: '', parameters: { type: 'object', oneOf: [] } };

  it('are found with the first call of the tool where the file comes later: the call is answered as failed, the developer hears the keyword, and the tool never runs', async () => {
    const { registry, ran, page, arrive } = await start();
    const errors = reported();
    // A name that is taken and a missing consent are said at once, with or without the file.
    expect(() => registry.register(CLOCK, () => undefined, 'read-only')).toThrow('a tool named clock is registered already');
    registry.register(BAD, args => { ran.push(args); }, 'read-only');

    const { client, requests, run } = page([STARTED, ...call('c', 'pick', '{}'), ...call('d', 'pick', '{}'), FINISHED], [STARTED, FINISHED]);
    const running = run();
    await arrive();
    await running;
    const { selectPendingToolCalls } = await import('../../src/index.js');
    await Promise.all(selectPendingToolCalls(client.store).map(registry.run));
    await run();
    expect(answers(requests[1]?.messages)).toEqual([saysWhy('c', 'the page cannot check the arguments of this tool'), saysWhy('d', 'the page cannot check the arguments of this tool')]);
    // Once for the tool, not for each of its calls.
    expect(errors).toEqual(['parameters: the keyword oneOf cannot be checked']);
    expect(ran).toEqual([]);
    // With the file here, the next tool is told at once.
    expect(() => registry.register({ ...BAD, name: 'other' }, () => undefined, 'read-only')).toThrow('parameters: the keyword oneOf cannot be checked');
  });

  it('a registry without a consent callback refuses a tool that has to ask, at once and without the file', async () => {
    const { own, coming } = await start();
    expect(() => own.createToolRegistry().register(ERASE, () => undefined, 'side-effects')).toThrow('erase is not read-only, so the registry needs a consent callback');
    expect(coming.asked).toBe(0);
  });

  it('are said at once by a development build, which has the file from the start', async () => {
    vi.resetModules();
    const development = await import('../../src/development.js');
    const registry = development.createToolRegistry();
    expect(() => registry.register(BAD, () => undefined, 'read-only')).toThrow('parameters: the keyword oneOf cannot be checked');
    const ran: unknown[] = [];
    registry.register(CLOCK, args => { ran.push(args); return 'noon'; }, 'read-only');
    // No turn passes for a file: the call is taken on at once.
    void registry.run(view('c', 'clock'));
    await Promise.resolve();
    expect(ran).toEqual([{}]);
    // It is the same package otherwise: every name of the entry, and no other.
    const production = await import('../../src/index.js');
    expect(Object.keys(development).sort()).toEqual(Object.keys(production).sort());
  });
});
