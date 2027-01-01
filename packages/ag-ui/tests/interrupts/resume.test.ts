import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgUiClient, interrupts, resume, selectAnswerable, selectInterrupts, text, type AgUiClient, type ResumeEntry, type RunAgentInput } from '../../src/index.js';
import { FINISHED, STARTED, frame, message, server } from '../support.js';

const NOW = Date.parse('2027-01-15T08:00:00Z');
const asks = (...list: object[]) => ({ ...FINISHED, outcome: { type: 'interrupt', interrupts: list.map(each => ({ reason: 'approval', ...each })) } });
const SPRING = { id: 'spring', message: 'Delete it?', responseSchema: { type: 'object' } };
const AUTUMN = { id: 'autumn', expiresAt: '2027-01-15T10:01:00+02:00' };
const yes = (interruptId: string): ResumeEntry => ({ interruptId, status: 'resolved', payload: { approved: true } });
const no = (interruptId: string): ResumeEntry => ({ interruptId, status: 'cancelled' });

/** A client whose requests are answered with these streams in turn. */
function talk(...streams: unknown[][]): { client: AgUiClient; sent: RunAgentInput[] } {
  const sent: RunAgentInput[] = [];
  const client = createAgUiClient({
    url: '/run', families: [text(), interrupts()],
    fetch: (url, init) => {
      const source = server();
      source.send(frame(...streams[sent.length] ?? []));
      source.end();
      sent.push(JSON.parse(String(init?.body)) as RunAgentInput);
      return source.fetch(url, init);
    },
  });
  return { client, sent };
}
const ASKING = [STARTED, ...message('m1', 'This deletes two reports.'), asks(SPRING, AUTUMN)];
const DONE = [{ ...STARTED, runId: 'r2' }, ...message('m2', 'Done.'), { ...FINISHED, runId: 'r2' }];
const ids = (client: AgUiClient) => selectInterrupts(client.store).map(({ id }) => id);

async function asked(...then: unknown[][]) {
  const talking = talk(ASKING, ...then);
  const user = { id: 'u1', role: 'user' as const, content: 'Delete them' };
  expect(await talking.client.run({ threadId: 't', runId: 'r', messages: [user] })).toEqual({ status: 'finished' });
  expect(ids(talking.client)).toEqual(['spring', 'autumn']);
  return talking;
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

describe('what waits for an answer', () => {
  it('is in the store as the agent asked it, and says when it can no longer be answered', async () => {
    const { client } = await asked();
    const [spring, autumn] = selectInterrupts(client.store);
    expect(spring).toEqual({ ...SPRING, reason: 'approval', expired: false });
    expect(autumn?.expired).toBe(false);
    vi.setSystemTime(NOW + 59_999);
    expect(autumn?.expired).toBe(false);
    vi.setSystemTime(NOW + 60_000);
    expect(autumn?.expired).toBe(true);
    expect(spring?.expired).toBe(false);
  });

  it('is the same list until a run changes it', async () => {
    const { client } = await asked();
    expect(selectInterrupts(client.store)).toBe(selectInterrupts(client.store));
    const fresh = talk().client;
    expect(selectInterrupts(fresh.store)).toBe(selectInterrupts(fresh.store));
    expect(ids(fresh)).toEqual([]);
  });

  it('waits on when an error is reported late, and when a request gets no run', async () => {
    const { client, sent } = talk([...ASKING, { type: 'RUN_ERROR', message: 'the log is full' }], [{ type: 'RUN_ERROR', message: 'busy' }], DONE);
    expect((await client.run({ threadId: 't', runId: 'r', messages: [] })).status).toBe('failed');
    expect(ids(client)).toEqual(['spring', 'autumn']);
    const answer = () => resume(client.store, [yes('spring'), no('autumn')]);
    expect((await client.run({ threadId: 't', runId: 'busy', ...answer() })).status).toBe('failed');
    expect(ids(client)).toEqual(['spring', 'autumn']);
    expect((await client.run({ threadId: 't', runId: 'r2', ...answer() })).status).toBe('finished');
    expect(ids(client)).toEqual([]);
    expect(sent).toHaveLength(3);
  });

  it('may be answered again after its run broke off, until a run has finished, and not while one is open', async () => {
    const BROKEN = (runId: string) => [{ ...STARTED, runId }, { type: 'RUN_ERROR', message: 'the model did not answer' }];
    const { client } = await asked(BROKEN('r2'), BROKEN('r3'), [{ ...STARTED, runId: 'r4' }, { ...FINISHED, runId: 'r4' }]);
    const open = selectInterrupts(client.store);
    expect(selectAnswerable(client.store)).toBe(open);
    const during: number[] = [];
    client.store.subscribe(() => during.push(selectAnswerable(client.store).length));
    const answer = () => resume(client.store, [yes('spring'), no('autumn')]);
    await client.run({ threadId: 't', runId: 'r2', ...answer() });
    // Until the run has the answers, then not, then the same questions again.
    expect([during[0], during.includes(0), during.at(-1)]).toEqual([2, true, 2]);
    const again = selectAnswerable(client.store);
    expect([again, selectInterrupts(client.store)]).toEqual([open, []]);
    await client.run({ threadId: 't', runId: 'r3', ...answer() });
    expect(selectAnswerable(client.store)).toBe(again);
    await client.run({ threadId: 't', runId: 'r4', ...answer() });
    expect(selectAnswerable(client.store)).toEqual([]);
    expect(selectAnswerable(talk().client.store)).toEqual([]);
  });

  it('does not expire once a run had its answer, before that run broke off or after', async () => {
    const { client, sent } = await asked([{ ...STARTED, runId: 'r2' }, { type: 'RUN_ERROR', message: 'the model did not answer' }], DONE);
    const open = selectInterrupts(client.store)[1];
    const answer = resume(client.store, [yes('spring'), yes('autumn')]);
    await client.run({ threadId: 't', runId: 'r2', ...answer });
    vi.setSystemTime(NOW + 60_000);
    const { expiresAt, expired } = selectAnswerable(client.store)[1]!;
    expect([expiresAt, expired, open?.expired]).toEqual([AUTUMN.expiresAt, false, true]);
    expect(await client.run({ threadId: 't', runId: 'r3', ...answer })).toEqual({ status: 'finished' });
    expect(sent).toHaveLength(3);
  });

  it('is refused when two have one id, because one answer would count for both', async () => {
    const { client } = talk([STARTED, asks({ id: 'i', message: 'Delete the draft?' }, { id: 'i', message: 'Delete everything?' })]);
    const { status, failure } = await client.run({ threadId: 't', runId: 'r', messages: [] });
    expect({ status, ...failure }).toEqual({ status: 'rejected', kind: 'malformed', message: 'RUN_FINISHED/outcome/interrupts: two have the id i' });
    expect(ids(client)).toEqual([]);
  });
});

describe('the request that answers', () => {
  it('carries the conversation and every entry as it was given', async () => {
    const { client, sent } = await asked(DONE);
    const entries = [no('autumn'), { ...yes('spring'), metadata: { by: 'person' } }];
    expect(await client.run({ threadId: 't', runId: 'r2', ...resume(client.store, entries) })).toEqual({ status: 'finished' });
    expect(sent[1]).toEqual({
      threadId: 't', runId: 'r2', protocolVersion: '1.0', resume: entries,
      messages: [{ id: 'u1', role: 'user', content: 'Delete them' }, { id: 'm1', role: 'assistant', content: 'This deletes two reports.' }],
    });
    expect(ids(client)).toEqual([]);
  });

  /** Nothing is sent, the interrupts still wait, and the whole answer goes through with the same run id. */
  async function refused(entries: ResumeEntry[] | undefined, why: string): Promise<void> {
    const { client, sent } = await asked(DONE);
    const { status, failure } = await client.run({ threadId: 't', runId: 'r2', messages: client.store.conversation(), ...(entries && resume(client.store, entries)) });
    expect({ status, ...failure }).toEqual({ status: 'rejected', kind: 'malformed', message: `request/resume: interrupt ${why}` });
    expect(client.store.failure()).toEqual(failure);
    expect(sent).toHaveLength(1);
    expect(ids(client)).toEqual(['spring', 'autumn']);
    expect((await client.run({ threadId: 't', runId: 'r2', ...resume(client.store, [yes('spring'), no('autumn')]) })).status).toBe('finished');
    expect(sent).toHaveLength(2);
  }

  it('resume() without an entry for every interrupt sends nothing', async () => {
    await refused([yes('spring')], 'autumn has no entry');
    await refused([], 'spring has no entry');
    // A new message is no answer either.
    await refused(undefined, 'spring has no entry');
  });

  it('an entry for an interrupt of another run is refused', () => refused([yes('spring'), yes('autumn'), yes('winter')], 'winter is not pending'));

  it('an interrupt that was answered is not answered again', async () => {
    const { client, sent } = await asked(DONE);
    const answer = resume(client.store, [yes('spring'), yes('autumn')]);
    await client.run({ threadId: 't', runId: 'r2', ...answer });
    const { failure } = await client.run({ threadId: 't', runId: 'r3', ...answer });
    expect(failure?.message).toBe('request/resume: interrupt spring is not pending');
    expect(sent).toHaveLength(2);
  });

  it('the answers go out again when their run was cut or failed, and not once it has finished', async () => {
    const cut = DONE.slice(0, 2);
    const failed = [DONE[0], { type: 'RUN_ERROR', message: 'the model is gone' }];
    const { client, sent } = await asked(cut, failed, DONE);
    const entries = [yes('spring'), yes('autumn')];
    const answer = (runId: string, list = entries) => client.run({ threadId: 't', runId, ...resume(client.store, list) });
    expect((await answer('r2')).status).toBe('truncated');
    expect(ids(client)).toEqual([]);
    // Still all of them, once each, also after the time of one is over: the server has these answers.
    vi.setSystemTime(NOW + 60_000);
    expect((await answer('r3', [yes('spring')])).failure?.message).toBe('request/resume: interrupt autumn has no entry');
    expect((await answer('r3', [...entries, yes('winter')])).failure?.message).toBe('request/resume: interrupt winter is not pending');
    expect((await answer('r3')).status).toBe('failed');
    expect((await answer('r4')).status).toBe('finished');
    expect(sent.slice(1).map(each => each.resume)).toEqual([entries, entries, entries]);
    expect((await answer('r5')).failure?.message).toBe('request/resume: interrupt spring is not pending');
    expect(sent).toHaveLength(4);
  });

  it('a page that lost its run may say something new instead', async () => {
    const { client, sent } = await asked(DONE.slice(0, 1), DONE);
    await client.run({ threadId: 't', runId: 'r2', ...resume(client.store, [yes('spring'), yes('autumn')]) });
    expect(await client.run({ threadId: 't', runId: 'r3', messages: client.store.conversation() })).toEqual({ status: 'finished' });
    expect(sent[2]).not.toHaveProperty('resume');
  });

  it('two entries for one interrupt are refused', () => refused([yes('spring'), no('autumn'), no('spring')], 'spring has two entries'));

  it('an expired interrupt can be cancelled and not resolved', async () => {
    vi.setSystemTime(NOW + 60_000);
    await refused([yes('spring'), yes('autumn')], 'autumn has expired, so it can only be cancelled');
  });

  it('a page whose question is no longer open lets go of it when the server says so, and of no other', async () => {
    const answer = [yes('spring'), yes('autumn')];
    for (const [code, status, kept] of [
      ['INTERRUPT_ANSWERED', 409, 0], ['INTERRUPT_NOT_PENDING', 409, 0], ['INTERRUPT_EXPIRED', 409, 2], ['THREAD_BUSY', 409, 2], [undefined, 502, 2],
    ] as const) {
      const heard: number[] = [];
      const { client } = await asked(DONE);
      const refusing = server({ status, type: 'application/json' });
      refusing.send(JSON.stringify({ error: 'No.', code }));
      refusing.end();
      const second = createAgUiClient({ url: '/run', families: [text(), interrupts()], store: client.store, fetch: refusing.fetch });
      client.store.subscribe(() => heard.push(ids(client).length));
      expect((await second.run({ threadId: 't', runId: 'r2', ...resume(client.store, answer) })).failure?.code).toBe(code);
      expect(ids(client), code).toHaveLength(kept);
      expect(heard.at(-1), 'the subscribers see it').toBe(kept);
      // And the thread goes on, without an answer or with one.
      const next = kept ? resume(client.store, answer) : { messages: client.store.conversation() };
      expect(await client.run({ threadId: 't', runId: 'r3', ...next })).toEqual({ status: 'finished' });
    }
    // The words of an agent do not open the way past a question.
    const { client, sent } = await asked([{ type: 'RUN_ERROR', message: 'No.', code: 'INTERRUPT_ANSWERED' }]);
    await client.run({ threadId: 't', runId: 'r2', ...resume(client.store, answer) });
    expect(ids(client)).toEqual(['spring', 'autumn']);
    expect((await client.run({ threadId: 't', runId: 'r3', messages: [] })).status).toBe('rejected');
    expect(sent).toHaveLength(2);
  });

  it('an answer that the server left out is lost, and stands beside nothing that could be answered until the next run', async () => {
    const dropped = (kind: string, name = 'forma.input.dropped') => ({ type: 'CUSTOM', name, value: { version: 1, dropped: [{ kind, name: 'spring' }], more: 0 } });
    const answer = [yes('spring'), yes('autumn')];
    const shown = (client: AgUiClient) => selectAnswerable(client.store).map(({ id, lost, expired }) => [id, lost, expired]);
    const { client } = await asked([DONE[0], dropped('resumeEntry'), ...DONE.slice(1)], DONE.map(event => ({ ...(event as object), ...('runId' in (event as object) && { runId: 'r3' }) })));
    expect((await client.run({ threadId: 't', runId: 'r2', ...resume(client.store, answer) })).status).toBe('finished');
    expect([ids(client), shown(client)]).toEqual([[], [['spring', true, false], ['autumn', true, false]]]);
    // Nothing waits, so the page may say what it likes.
    expect((await client.run({ threadId: 't', runId: 'r3', messages: [] })).status).toBe('finished');
    expect(shown(client)).toEqual([]);
    // Something else that was left out, the same words of an agent, and what is no list at all, say nothing of an answer.
    for (const event of [dropped('message'), dropped('resumeEntry', 'other'), { type: 'CUSTOM', name: 'forma.input.dropped', value: null }, { type: 'CUSTOM', name: 'forma.input.dropped', value: { dropped: 'resumeEntry' } }, { type: 'CUSTOM', name: 'forma.input.dropped', value: { dropped: [null, 1] } }]) {
      const { client } = await asked([DONE[0], event, ...DONE.slice(1)]);
      expect((await client.run({ threadId: 't', runId: 'r2', ...resume(client.store, answer) })).status).toBe('finished');
      expect(shown(client), JSON.stringify(event)).toEqual([]);
    }
  });

  it('the thread may be asked for while a question is open, also when the answer to it was cut, and nothing else may be sent', async () => {
    const replay = { messages: [], forwardedProps: { forma: { replay: { version: 1 } } } };
    const { client, sent } = await asked([{ ...STARTED, runId: 'again' }, { ...asks(SPRING, AUTUMN), runId: 'again' }], [{ ...STARTED, runId: 'cut' }], [{ ...STARTED, runId: 'third' }, { ...asks(SPRING, AUTUMN), runId: 'third' }]);
    expect((await client.run({ threadId: 't', runId: 'again', ...replay })).status).toBe('finished');
    expect(ids(client)).toEqual(['spring', 'autumn']);
    expect((await client.run({ threadId: 't', runId: 'cut', ...resume(client.store, [yes('spring'), no('autumn')]) })).status).toBe('truncated');
    expect((await client.run({ threadId: 't', runId: 'third', ...replay })).status).toBe('finished');
    expect(ids(client)).toEqual(['spring', 'autumn']);
    expect((await client.run({ threadId: 't', runId: 'no', messages: [], forwardedProps: { forma: { a2ui: {} } } })).status).toBe('rejected');
    expect(sent).toHaveLength(4);
  });

  it('a page that has read no run leaves the judging to the server', async () => {
    const { client, sent } = talk(DONE);
    expect((await client.run({ threadId: 't', runId: 'r2', ...resume(client.store, [yes('kept elsewhere')]) })).status).toBe('finished');
    expect(sent[0]?.resume).toEqual([yes('kept elsewhere')]);
    const twice = talk(DONE);
    expect((await twice.client.run({ threadId: 't', runId: 'r2', ...resume(twice.client.store, [yes('i'), no('i')]) })).status).toBe('rejected');
    expect(twice.sent).toEqual([]);
  });
});
