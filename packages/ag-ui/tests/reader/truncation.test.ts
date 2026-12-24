import { describe, expect, it } from 'vitest';
import { createAgUiClient, steps, text } from '../../src/index.js';
import { FINISHED, REQUEST, STARTED, frame, message, respond, server } from '../support.js';

const ERROR = { type: 'RUN_ERROR', message: 'the first run failed' };
const FAMILIES = [text(), steps()];

describe('a cut stream', () => {
  it.each<[string, string[], number]>([
    ['nothing at all', [], 0],
    ['only comments', [': ping\n\n'], 0],
    ['an open run', [frame(STARTED)], 0],
    ['an open message', [frame(STARTED, { type: 'TEXT_MESSAGE_START', messageId: 'm' })], 0],
    ['the middle of an event', [frame(STARTED), 'data: {"type":"RUN_FINI'], 0],
    ['a last event without its blank line', [frame(STARTED), `data: ${JSON.stringify(FINISHED)}\n`], 0],
    ['an event that begins after RUN_FINISHED', [frame(STARTED, FINISHED), 'data: {"type":"RUN_ERROR"'], 1],
    ['a second run', [frame(STARTED, FINISHED, { ...STARTED, runId: 'r2' })], 1],
  ])('a stream that ends without its last event is reported as cut, never as finished: %s', async (_name, chunks, ends) => {
    const { result, events, client } = await respond(chunks, { families: FAMILIES });
    expect(result).toEqual({ status: 'truncated' });
    expect([client.store.status(), client.store.outcome(), client.store.failure()]).toEqual(['truncated', undefined, undefined]);
    // Each end the application saw is one the stream held.
    expect(events.filter(event => event.type === 'RUN_FINISHED')).toHaveLength(ends);
  });

  it('is cut at every byte but the last', async () => {
    const whole = new TextEncoder().encode(frame(STARTED, ...message('m', 'é😀'), FINISHED));
    for (let cut = 0; cut < whole.length; cut++) {
      expect((await respond([whole.subarray(0, cut)], { families: FAMILIES })).result, `cut at byte ${cut}`).toEqual({ status: 'truncated' });
    }
    expect((await respond([whole], { families: FAMILIES })).result).toEqual({ status: 'finished' });
  });

  it('does not carry the error of an earlier run as its own', async () => {
    const { result, client } = await respond([frame(STARTED, ERROR, { ...STARTED, runId: 'r2' })]);
    expect(result).toEqual({ status: 'truncated' });
    expect(client.store.failure()).toBeUndefined();
  });

  it('keeps what came before the cut', async () => {
    const { client } = await respond([frame(STARTED, { type: 'STEP_STARTED', stepName: 'query' }, ...message('m', 'so far')), 'data: {'], { families: FAMILIES });
    expect(client.store.conversation()).toEqual([{ id: 'm', role: 'assistant', content: 'so far' }]);
  });

  it('a connection that drops is a cut, unless the run had ended', async () => {
    for (const [sent, status] of [[frame(STARTED), 'truncated'], [`${frame(STARTED, FINISHED)}data: {`, 'truncated'], [frame(STARTED, FINISHED), 'finished']] as const) {
      const source = server();
      const settled = createAgUiClient({ url: '/run', families: [], fetch: source.fetch }).run(REQUEST, { onBytes: () => source.drop() });
      source.send(sent);
      expect(await settled, sent).toEqual({ status });
    }
  });

  it('an event stream without a body is cut', async () => {
    const fetch = () => Promise.resolve(new Response(null, { headers: { 'Content-Type': 'text/event-stream' } }));
    expect(await createAgUiClient({ url: '/run', families: [], fetch }).run(REQUEST)).toEqual({ status: 'truncated' });
  });

  it('stop() settles the run as aborted and adds no RUN_FINISHED', async () => {
    const source = server();
    const client = createAgUiClient({ url: '/run', families: FAMILIES, fetch: source.fetch });
    const types: string[] = [];
    source.send(frame(STARTED, ...message('m', 'a')));
    const result = await client.run(REQUEST, { onEvent: event => { types.push(event.type); if (event.type === 'TEXT_MESSAGE_CONTENT') client.stop(); } });
    expect(result).toEqual({ status: 'aborted' });
    expect(types).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT']);
    expect([client.store.status(), client.store.outcome()]).toEqual(['aborted', undefined]);
  });
});
