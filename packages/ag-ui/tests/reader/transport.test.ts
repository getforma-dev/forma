import { describe, expect, it, vi } from 'vitest';
import { activities, createAgUiClient, state, type EventFamily, type Message, type RunAgentInput, type RunRequest } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, server, wire } from '../support.js';

const USER: Message = { id: 'u', role: 'user', content: 'hello' };
const CALLS: Message = { id: 'a', role: 'assistant', toolCalls: [{ id: 'c1', type: 'function', function: { name: 'f', arguments: '{}' } }, { id: 'c2', type: 'function', function: { name: 'f', arguments: '{}' } }] };
const result = (id: string, toolCallId: string): Message => ({ id, role: 'tool', toolCallId, content: 'done' });
const ACTIVITY: Message = { id: 'act', role: 'activity', activityType: 'x', content: {} };

/** A family that only offers something for the request. */
const offering = (name: string, input: Partial<RunAgentInput>): EventFamily => ({ name, types: [], init: () => undefined, reduce: () => undefined, input: () => input });

/** Sends one request and gives what the server got. */
async function send(request: object, families: EventFamily[] = []) {
  const replay = scriptAgent([STARTED, FINISHED]);
  const client = createAgUiClient({ url: '/run', families, fetch: replay.fetch });
  const seen: RunAgentInput[] = [];
  const settled = await client.run({ ...REQUEST, ...request } as RunRequest, { onRequest: input => seen.push(input) });
  return { settled, body: replay.requests[0], sent: replay.requests.length, seen, client };
}
const ids = (body: RunAgentInput | undefined) => body?.messages.map(({ id }) => id);

describe('the request', () => {
  it('the request accepts text/event-stream and no wildcard', async () => {
    const source = server();
    source.send(frame(STARTED, FINISHED));
    source.end();
    await createAgUiClient({ url: '/run', families: [], fetch: source.fetch }).run(REQUEST);
    const { url, init } = source.requests[0] ?? { url: '', init: {} };
    expect([url, init.method]).toEqual(['/run', 'POST']);
    expect(init.headers).toEqual({ Accept: 'text/event-stream', 'Content-Type': 'application/json' });
  });

  it('declares the version we speak, whatever the caller says', async () => {
    expect((await send({ protocolVersion: '9.9' })).body).toEqual({ ...REQUEST, protocolVersion: '1.0' });
  });

  it('text with half a surrogate pair goes out as text that every server reads, and other text as it is', async () => {
    const source = server();
    source.send(frame(STARTED, FINISHED));
    source.end();
    const good = 'a \u{1F600} \\ud83d \\\\ud83d " \n \u001f \ufffd';
    const client = createAgUiClient({ url: '/run', families: [], fetch: source.fetch });
    await client.run({ ...REQUEST, messages: [{ ...USER, content: `half \ud83d` }], state: { ['\udc00']: [good, 'x\ud800y', '\ud800\ud83d\ude00'] } } as RunRequest);
    const body = String(source.requests[0]?.init.body);
    expect(body).not.toMatch(/(?<!\\)(\\\\)*\\ud/);
    const { messages, state: sent } = JSON.parse(body) as RunAgentInput;
    expect(messages).toEqual([{ ...USER, content: 'half \ufffd' }]);
    expect(sent).toEqual({ '\ufffd': [good, 'x\ufffdy', '\ufffd\u{1F600}'] });
    // What the conversation keeps is what was sent.
    expect(client.store.conversation()).toEqual(messages);
  });

  it('each run sends a run id of its own', async () => {
    const replay = scriptAgent([STARTED, FINISHED], [STARTED, FINISHED], [STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [], fetch: replay.fetch });
    await client.run(REQUEST);
    expect(await client.run(REQUEST)).toEqual({ status: 'rejected', failure: { kind: 'malformed', message: 'request/runId: it was used before on this thread' } });
    expect((await client.run({ ...REQUEST, runId: 'r2' })).status).toBe('finished');
    expect(replay.requests.map(({ threadId, runId }) => [threadId, runId])).toEqual([['t', 'r'], ['t', 'r2']]);
  });

  it('one client serves one thread: the state and the messages of one never go out with another', async () => {
    const replay = scriptAgent([STARTED, { type: 'STATE_SNAPSHOT', snapshot: { secret: 't' } }, FINISHED], [STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [state()], fetch: replay.fetch });
    await client.run({ ...REQUEST, messages: [USER] });
    expect(await client.run({ ...REQUEST, threadId: 't2', runId: 'r2' })).toEqual({ status: 'rejected', failure: { kind: 'malformed', message: 'request/threadId: this client serves another thread' } });
    expect((await client.run({ ...REQUEST, runId: 'r2' })).status).toBe('finished');
    expect(replay.requests.map(({ threadId }) => threadId)).toEqual(['t', 't']);
    expect(client.store.conversation()).toEqual([USER]);
  });

  it('a request that was refused before it was sent settles no thread and uses no run id', async () => {
    const replay = scriptAgent([STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [], fetch: replay.fetch });
    await client.run({ ...REQUEST, threadId: 'wrong', state: null });
    expect((await client.run(REQUEST)).status).toBe('finished');
  });

  it('an unknown member is removed from the request with a warning', async () => {
    const { settled, body, seen, client } = await send({
      future: 1, messages: [{ ...USER, open: true }, { id: 'x', role: 'narrator' }, { id: 'p', role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'hologram' }, { type: 'image', source: { type: 'telepathy' } }] }],
    });
    expect(settled.status).toBe('finished');
    expect(body?.messages).toEqual([USER, { id: 'p', role: 'user', content: [{ type: 'text', text: 'a' }] }]);
    expect(body).not.toHaveProperty('future');
    expect(seen).toEqual([body]);
    expect(client.store.warnings()).toEqual([
      'stripped:request/messages/0/open', 'stripped:request/messages/1', 'stripped:request/messages/2/content/1',
      'stripped:request/messages/2/content/2/source', 'stripped:request/future', 'stripped:request/messages/2/content/2',
    ]);
  });

  it.each<[string, object, string]>([
    ['a wrong type', { messages: [{ ...USER, content: 7 }] }, 'request/messages/0/content: type'],
    ['a missing field', { threadId: undefined }, 'request/threadId: missing'],
    ['null state', { state: null }, 'request/state: type, expected not null'],
    ['no messages', { messages: undefined }, 'request/messages: missing'],
    ['messages that are no list', { messages: 'hello' }, 'request/messages: type, expected array'],
    ['a message that is null', { messages: [null] }, 'request/messages/0: type, expected object'],
    ['tool calls that are no list', { messages: [{ ...CALLS, toolCalls: {} }] }, 'request/messages/0/toolCalls: type, expected array'],
  ])('a malformed known field sends nothing: %s', async (_name, change, problem) => {
    const { settled, sent, seen, client } = await send(change, [offering('tools', { messages: [result('r1', 'c1')] })]);
    expect([sent, seen.length]).toEqual([0, 0]);
    expect(settled).toEqual({ status: 'rejected', failure: { kind: 'malformed', message: problem } });
    expect(client.store.conversation()).toEqual([]);
  });

  it('half of a character that a cut left behind goes out as U+FFFD, wherever it stands, and the rest as it was', async () => {
    // What a server with a strict JSON parser would refuse, with every request that carries it.
    const [half, other] = ['\u{1F600}'.slice(0, 1), '\u{1F600}'.slice(1)];
    const texts = [`cut ${half}`, `${other} cut`, `${other}${half}`, 'whole \u{1F600}', 'the text \\ud83d', '\\\\ud83d', '"\n\u0000\ufffd'];
    const source = server();
    source.send(frame(STARTED, FINISHED));
    source.end();
    const request = {
      ...REQUEST, messages: texts.map((content, index) => ({ id: `u${index}`, role: 'user' as const, content })),
      resume: [{ interruptId: 'i', status: 'resolved' as const, payload: { [half]: [half] } }],
    };
    expect((await createAgUiClient({ url: '/run', families: [], fetch: source.fetch }).run(request)).status).toBe('finished');
    const body = String(source.requests[0]?.init.body);
    const sent = JSON.parse(body) as RunAgentInput;
    expect(sent.messages.map(({ content }) => content)).toEqual(['cut \ufffd', '\ufffd cut', '\ufffd\ufffd', ...texts.slice(3)]);
    expect(sent.resume?.[0]?.payload).toEqual({ '\ufffd': ['\ufffd'] });
    expect(body.isWellFormed() && !/(?<!\\)(\\\\)*\\ud[89a-f]/.test(body)).toBe(true);
  });

  it('a request nested too deep sends nothing', async () => {
    const { settled, sent } = await send({ forwardedProps: JSON.parse('['.repeat(64) + ']'.repeat(64)) as unknown });
    expect([sent, settled.failure?.limit]).toEqual([0, 'maxJsonDepth']);
  });

  it('no activity message is ever sent', async () => {
    const { body } = await send({ messages: [ACTIVITY, USER] }, [activities(), offering('more', { messages: [{ ...ACTIVITY, id: 'act2' } as Message] })]);
    expect(body?.messages).toEqual([USER]);
  });

  it('a hook that changes the request it is shown does not change what is sent', async () => {
    const replay = scriptAgent([STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [], fetch: replay.fetch });
    await client.run({ ...REQUEST, messages: [USER] }, { onRequest: input => { input.messages.length = 0; input.threadId = 'other'; } });
    expect(replay.requests[0]).toMatchObject({ threadId: 't', messages: [USER] });
    expect(client.store.conversation()).toEqual([USER]);
  });
});

describe('what the families offer', () => {
  it('fills only what the caller left out, first family first', async () => {
    const families = [offering('one', { state: { from: 'one' }, tools: [] }), offering('two', { state: { from: 'two' }, context: [] })];
    expect((await send({}, families)).body).toEqual({ ...REQUEST, protocolVersion: '1.0', state: { from: 'one' }, tools: [], context: [] });
    expect((await send({ state: 0, context: undefined }, families)).body).toMatchObject({ state: 0, context: [] });
  });

  it('a tool result goes after its call and the results already there, and any other message at the end', async () => {
    const offered = offering('tools', { messages: [result('r2', 'c2'), result('lost', 'no-such-call'), { id: 's', role: 'system', content: 'x' }] });
    const { body } = await send({ messages: [USER, CALLS, result('r1', 'c1'), { ...USER, id: 'u2' }] }, [offered]);
    expect(ids(body)).toEqual(['u', 'a', 'r1', 'r2', 'u2', 'lost', 's']);
  });

  it('a message whose id is there already is not added', async () => {
    const { body } = await send({ messages: [USER] }, [offering('x', { messages: [{ ...USER, content: 'another' } as Message, CALLS, CALLS] })]);
    expect(body?.messages).toEqual([USER, CALLS]);
  });
});

describe('what the page sent joins the conversation', () => {
  it('when the run starts, before the first message of the answer', async () => {
    const source = server();
    const client = createAgUiClient({ url: '/run', families: [activities()], fetch: source.fetch });
    const settled = client.run({ ...REQUEST, messages: [USER] }, { onRequest: () => expect(client.store.conversation()).toEqual([]) });
    source.send(frame(STARTED, { type: 'ACTIVITY_SNAPSHOT', messageId: 'act', activityType: 'x', content: {} }, FINISHED));
    source.end();
    await settled;
    expect(client.store.conversation()).toEqual([USER, ACTIVITY]);
  });

  it('only what the store does not hold, a tool result beside its call, and activities stay in place', async () => {
    const replay = scriptAgent([STARTED, FINISHED], [STARTED, FINISHED, STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [], fetch: replay.fetch });
    await client.run({ ...REQUEST, messages: [USER, CALLS, { ...USER, id: 'u2' }] });
    await client.run({ ...REQUEST, runId: 'r2', messages: [...client.store.conversation(), result('r1', 'c1'), { ...USER, id: 'u3' }] });
    expect(client.store.conversation().map(({ id }) => id)).toEqual(['u', 'a', 'r1', 'u2', 'u3']);
  });

  it('once for a response: a later run in it may have dropped the message', async () => {
    const dropAll: EventFamily<undefined> = { name: 'drop', types: ['CUSTOM'], init: () => undefined, reduce: (_event, { conversation }) => conversation.replace([]) };
    const client = createAgUiClient({ url: '/run', families: [dropAll], fetch: scriptAgent([STARTED, { type: 'CUSTOM', name: 'drop', value: 1 }, FINISHED, STARTED, FINISHED]).fetch });
    await client.run({ ...REQUEST, messages: [USER] });
    expect(client.store.conversation()).toEqual([]);
  });

  it.each<[string, unknown[]]>([['a stream that never starts a run', []], ['a run that fails before it begins', [{ type: 'RUN_ERROR', message: 'busy' }]]])(
    'a request that fails before that changes nothing: %s', async (_name, stream) => {
      const replay = scriptAgent(wire(...stream), [STARTED, FINISHED]);
      const client = createAgUiClient({ url: '/run', families: [], fetch: replay.fetch });
      await client.run({ ...REQUEST, messages: [USER] });
      expect(client.store.conversation()).toEqual([]);
      // The application sends the message again.
      await client.run({ ...REQUEST, runId: 'r2', messages: [USER] });
      expect(client.store.conversation()).toEqual([USER]);
    });
});

it('a run that fails tells the page what the server said beside the message', async () => {
  const run = (...stream: unknown[]) => createAgUiClient({ url: '/run', families: [], fetch: scriptAgent(wire(...stream)).fetch }).run(REQUEST);
  const metadata = { 'reports.limit': 5, 'reports.isFinal': true };
  expect((await run(STARTED, { type: 'RUN_ERROR', message: 'That was the last one.', code: 'LIMIT', metadata })).failure).toEqual({ kind: 'run-error', message: 'That was the last one.', code: 'LIMIT', metadata });
  expect((await run(STARTED, { type: 'RUN_ERROR', message: 'no' })).failure).toEqual({ kind: 'run-error', message: 'no' });
});

describe('a server that does not stream', () => {
  const answer = (body: BodyInit | null, init: ResponseInit) =>
    createAgUiClient({ url: '/run', families: [], fetch: () => Promise.resolve(new Response(body, init)) }).run(REQUEST);
  const JSON_TYPE = { 'Content-Type': 'application/json' };

  it.each<[string, BodyInit | null, ResponseInit, object]>([
    ['its reason and code', '{"error":"no such action","code":"ACTION"}', { status: 422, headers: JSON_TYPE }, { status: 422, message: 'no such action', code: 'ACTION' }],
    ['an error page', '<h1>bad gateway</h1>', { status: 502 }, { status: 502, message: 'HTTP 502' }],
    ['members of a wrong type', '{"error":{"a":1},"code":5}', { status: 400, headers: JSON_TYPE }, { status: 400, message: 'HTTP 400' }],
    ['null', 'null', { status: 400, headers: JSON_TYPE }, { status: 400, message: 'HTTP 400' }],
    ['an error status with an event stream', frame(STARTED, FINISHED), { status: 500, headers: { 'Content-Type': 'text/event-stream' } }, { status: 500, message: 'HTTP 500' }],
    ['another content type', '{"ok":true}', { status: 200, headers: JSON_TYPE }, { status: 200, message: 'the response is not text/event-stream' }],
    ['no content type', new Uint8Array(3), { status: 200 }, { status: 200, message: 'the response is not text/event-stream' }],
    ['a type that only begins alike', '', { headers: { 'Content-Type': 'text/event-stream-not' } }, { status: 200, message: 'the response is not text/event-stream' }],
  ])('is a rejected run with %s', async (_name, body, init, failure) => {
    expect(await answer(body, init)).toEqual({ status: 'rejected', failure: { kind: 'http', ...failure } });
  });

  it('an answer that was redirected and is no run says so by its code, a code of the server stands, and a run that was redirected is read', async () => {
    // What a browser gives after it has followed a redirect: the answer of the last address, which knows that it was not the first.
    const redirected = (body: BodyInit | null, init: ResponseInit) => {
      const response = new Response(body, init);
      Object.defineProperty(response, 'redirected', { value: true });
      return createAgUiClient({ url: '/run', families: [], fetch: () => Promise.resolve(response) }).run(REQUEST);
    };
    const PAGE = { 'Content-Type': 'text/html; charset=utf-8' };
    // The page of a sign-in, as the 302 of a session that has ended brings it.
    expect(await redirected('<h1>Sign in</h1>', { status: 200, headers: PAGE })).toEqual({ status: 'rejected', failure: { kind: 'http', status: 200, message: 'the response is not text/event-stream', code: 'REDIRECTED' } });
    expect(await redirected('<h1>Sign in</h1>', { status: 401, headers: PAGE })).toEqual({ status: 'rejected', failure: { kind: 'http', status: 401, message: 'HTTP 401', code: 'REDIRECTED' } });
    expect(await redirected('{"error":"sign in first","code":"NO_OWNER"}', { status: 401, headers: JSON_TYPE })).toEqual({ status: 'rejected', failure: { kind: 'http', status: 401, message: 'sign in first', code: 'NO_OWNER' } });
    expect(await redirected(frame(STARTED, FINISHED), { headers: { 'Content-Type': 'text/event-stream' } })).toEqual({ status: 'finished' });
    // Where the request was sent on to, somebody says that this person may not: with or without a page.
    expect((await redirected('<h1>Sign in</h1>', { status: 403, headers: PAGE })).failure).toEqual({ kind: 'http', status: 403, message: 'HTTP 403', code: 'REDIRECTED' });
    expect((await redirected(null, { status: 401 })).failure).toEqual({ kind: 'http', status: 401, message: 'HTTP 401', code: 'REDIRECTED' });
    // An agent's route that has moved, and is not there, takes no POST, or is busy or down where it is now: nobody is signed out.
    for (const status of [404, 405, 410, 422, 429, 500, 502, 503]) expect((await redirected('<h1>Not here</h1>', { status, headers: PAGE })).failure, String(status)).toEqual({ kind: 'http', status, message: `HTTP ${status}` });
    // And without a redirect no answer has the code, whatever it is.
    expect(await answer('<h1>Sign in</h1>', { status: 200, headers: PAGE })).toEqual({ status: 'rejected', failure: { kind: 'http', status: 200, message: 'the response is not text/event-stream' } });
    expect(await answer(null, { status: 401 })).toEqual({ status: 'rejected', failure: { kind: 'http', status: 401, message: 'HTTP 401' } });
  });

  it.each<[string, string, number | undefined]>([
    ['a number of seconds', '120', 120],
    ['now', '0', 0],
    ['a date', new Date(Date.UTC(2026, 11, 25, 12, 5)).toUTCString(), 300],
    ['a date that is over', 'Sun, 06 Nov 1994 08:49:37 GMT', 0],
    ['twenty days', '1728000', 1_728_000],
    ['a year, which no timer can wait', '31536000', undefined],
    ['more digits than a number has', '9'.repeat(400), undefined],
    ['the last date there is', 'Fri, 31 Dec 9999 23:59:59 GMT', undefined],
    ['less than nothing', '-5', undefined],
    ['a number of another form', '1e9', undefined],
    ['a part of a second', '1.5', undefined],
    ['a date without a zone', 'Fri Dec 25 12:05:00 2026', undefined],
    ['a date of another form', '2026-12-25T12:05:00Z', undefined],
    ['a day that is none', 'Fri, 99 Dec 2026 12:05:00 GMT', undefined],
    ['words', 'five minutes', undefined],
    ['nothing', '', undefined],
    ['two of them', '120, 60', undefined],
    ['two dates', 'Fri, 25 Dec 2026 12:05:00 GMT, Fri, 25 Dec 2026 12:06:00 GMT', undefined],
  ])('says when to ask again, by Retry-After: %s', async (_name, header, retryAfter) => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 12) });
    try {
      const { failure } = await answer('{"error":"Too many today."}', { status: 429, headers: { ...JSON_TYPE, 'Retry-After': header, 'X-Reason': 'private' } });
      expect(failure).toStrictEqual({ kind: 'http', status: 429, message: 'Too many today.', ...(retryAfter !== undefined && { retryAfter }) });
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes the content type with a parameter and in any case', async () => {
    expect(await answer(frame(STARTED, FINISHED), { headers: { 'Content-Type': 'Text/Event-Stream; charset=utf-8' } })).toEqual({ status: 'finished' });
  });

  it('a request that fails is a network failure, and the client is free again', async () => {
    let calls = 0;
    const replay = scriptAgent([STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [], fetch: (url, init) => { if (calls++ === 0) throw new TypeError('offline'); return replay.fetch(url, init); } });
    expect(await client.run(REQUEST)).toEqual({ status: 'rejected', failure: { kind: 'network', message: 'offline' } });
    expect(await client.run({ ...REQUEST, runId: 'r2' })).toEqual({ status: 'finished' });
  });
});
