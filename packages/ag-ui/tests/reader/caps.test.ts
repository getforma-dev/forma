import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgUiClient, selectMessages, selectState, state, text, type Limits, type RunResult } from '../../src/index.js';
import { resolveLimits } from '../../src/limits.js';
import { FINISHED, REQUEST, STARTED, byteLength, frame, message, respond, server } from '../support.js';

const nested = (depth: number): unknown => (depth === 0 ? 0 : [nested(depth - 1)]);

/** Lets `ms` pass before the server finishes the run, silent or with a comment every second. */
async function finishAfter(ms: number, limits: Partial<Limits>, silent: boolean): Promise<RunResult> {
  const source = server();
  const settled = createAgUiClient({ url: '/run', families: [], fetch: source.fetch, limits }).run(REQUEST);
  source.send(frame(STARTED));
  await vi.advanceTimersByTimeAsync(0);
  for (let left = ms; left > 0; left -= 1000) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 1000));
    if (!silent && left > 1000) source.send(': ping\n');
    // The comment is read before more time passes.
    await vi.advanceTimersByTimeAsync(0);
  }
  source.send(frame(FINISHED));
  source.end();
  await vi.advanceTimersByTimeAsync(0);
  return settled;
}

// Characters of two to four bytes, so that a count of characters would let too much through.
const LINE = `data: ${JSON.stringify({ type: 'CUSTOM', name: 'wide', value: 'é€😀'.repeat(20) })}`;
const TWO_LINES = ['{"type":"CUSTOM","name":"two lines",', `"value":"${'é€😀'.repeat(20)}"}`];
const WHOLE = `: hi\n${frame(STARTED, ...message('m', 'é€😀'), FINISHED)}`;

describe('caps', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  // The stream of each row needs exactly `size` of its cap. It runs with the cap at `size`, then one lower.
  const read = (...chunks: string[]) => (limits: Partial<Limits>) => respond(chunks, { families: [state()], limits }).then(({ result }) => result);
  it.each<[string, 'limit' | 'timeout', keyof Limits, number, (limits: Partial<Limits>) => Promise<RunResult>]>([
    ['line', 'limit', 'maxLineBytes', byteLength(LINE), read(frame(STARTED), LINE.slice(0, 50), `${LINE.slice(50)}\n\n${frame(FINISHED)}`)],
    ['event', 'limit', 'maxEventBytes', byteLength(TWO_LINES.join('\n')), read(`${frame(STARTED)}data: ${TWO_LINES[0]}\ndata: ${TWO_LINES[1]}\n\n${frame(FINISHED)}`)],
    ['buffered', 'limit', 'maxBufferedBytes', byteLength(`${TWO_LINES[0]}data: ${TWO_LINES[1]}`), read(`${frame(STARTED)}data: ${TWO_LINES[0]}\n`, `data: ${TWO_LINES[1]}`, `\n\n${frame(FINISHED)}`)],
    ['response bytes', 'limit', 'maxResponseBytes', byteLength(WHOLE), read(WHOLE.slice(0, 30), WHOLE.slice(30))],
    ['events', 'limit', 'maxResponseEvents', 5, read(WHOLE)],
    ['JSON depth inside a state snapshot', 'limit', 'maxJsonDepth', 10, read(frame(STARTED, { type: 'STATE_SNAPSHOT', snapshot: nested(9) }, FINISHED))],
    ['silence', 'timeout', 'idleTimeoutMs', 4000, limits => finishAfter(4000, limits, true)],
    ['response time', 'timeout', 'responseTimeoutMs', 9000, limits => finishAfter(9000, limits, false)],
  ])('cap %s: one over ends the run with %s, and exactly at the cap passes', async (_cap, kind, limit, size, attempt) => {
    expect(await attempt({ [limit]: size })).toEqual({ status: 'finished' });
    expect(await attempt({ [limit]: size - 1 })).toEqual({
      status: kind === 'limit' ? 'rejected' : 'truncated', failure: { kind, limit, message: `over ${limit} (${size - 1})` },
    });
  });

  it('small events that arrive in one large chunk are not held, so they pass every cap on what is', async () => {
    const chunk = frame(STARTED, ...Array.from({ length: 3000 }, () => ({ type: 'RAW', event: 'x'.repeat(1000) })), FINISHED);
    expect(byteLength(chunk)).toBeGreaterThan(resolveLimits().maxBufferedBytes);
    const { result, events } = await respond([chunk]);
    expect([result, events.length]).toEqual([{ status: 'finished' }, 3002]);
  });

  it('many small runs in one response do not reset the caps', async () => {
    const runs = Array.from({ length: 10 }, (_, index) => frame({ ...STARTED, runId: `r${index}` }, { ...FINISHED, runId: `r${index}` }));
    const bytes = byteLength(runs.join(''));
    expect((await respond(runs, { limits: { maxResponseEvents: 20, maxResponseBytes: bytes } })).result.status).toBe('finished');
    const events = await respond(runs, { limits: { maxResponseEvents: 19 } });
    expect([events.result.failure?.limit, events.events.length]).toEqual(['maxResponseEvents', 19]);
    const overBytes = await respond(runs, { limits: { maxResponseBytes: bytes - 1 } });
    expect([overBytes.result.failure?.limit, overBytes.events.length]).toEqual(['maxResponseBytes', 18]);
  });

  it('comments keep a run alive, and they do not keep it alive past the whole time', async () => {
    expect(await finishAfter(20_000, { idleTimeoutMs: 1500 }, false)).toEqual({ status: 'finished' });
    expect((await finishAfter(20_000, { idleTimeoutMs: 1500, responseTimeoutMs: 15_000 }, false)).failure?.limit).toBe('responseTimeoutMs');
  });
});

describe('a hostile stream, with the caps as they come', () => {
  /** A server that answers every read with this chunk, for ever. */
  async function endless(chunk: Uint8Array) {
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { sent += chunk.length; controller.enqueue(chunk); },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    const client = createAgUiClient({
      url: '/run', families: [],
      fetch: () => Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })),
    });
    const result = await client.run(REQUEST);
    return { status: result.status, limit: result.failure?.limit, sent, cancelled };
  }
  const CHUNK = 65_536;

  it('endless comments reach the cap on the response, and the reader stops reading', async () => {
    expect(await endless(new TextEncoder().encode(`:${' '.repeat(CHUNK - 2)}\n`)))
      .toEqual({ status: 'rejected', limit: 'maxResponseBytes', sent: 16_777_216 + CHUNK, cancelled: true });
  });

  it('a line that never ends reaches the cap on a line, as data and as a comment', async () => {
    for (const byte of ['x', ':']) {
      expect(await endless(new TextEncoder().encode(byte.repeat(CHUNK))))
        .toEqual({ status: 'rejected', limit: 'maxLineBytes', sent: 1_048_576 + CHUNK, cancelled: true });
    }
  });

  it('an event that never ends reaches the cap on an event', async () => {
    const result = await endless(new TextEncoder().encode(`data: ${'x'.repeat(CHUNK - 7)}\n`));
    expect(result).toMatchObject({ status: 'rejected', limit: 'maxEventBytes', cancelled: true });
    expect(result.sent).toBeLessThan(1_048_576 + 3 * CHUNK);
  });

  it('an event that is nothing but nesting is refused, and what came before it stands', async () => {
    const deep = '['.repeat(400_000) + ']'.repeat(400_000);
    const { result, client, events } = await respond([
      frame(STARTED, { type: 'STATE_SNAPSHOT', snapshot: { kept: true } }), `data: {"type":"STATE_SNAPSHOT","snapshot":${deep}}\n\n`,
    ], { families: [state()] });
    expect(result.failure).toEqual({ kind: 'limit', limit: 'maxJsonDepth', message: 'over maxJsonDepth (64)' });
    expect(selectState(client.store)).toEqual({ kept: true });
    expect(events).toHaveLength(2);
  });

  it('the events before the byte that passes a cap are kept, also in the same chunk', async () => {
    const { result, client } = await respond([`${frame(STARTED, ...message('m', 'kept'))}data: ${'x'.repeat(500)}`], { families: [text()], limits: { maxLineBytes: 200 } });
    expect(result.failure?.limit).toBe('maxLineBytes');
    expect(selectMessages(client.store)).toMatchObject([{ content: 'kept', open: false }]);
  });

  it('an error body that never ends is not read past the cap on an event', async () => {
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({ pull(controller) { reads++; controller.enqueue(new Uint8Array(CHUNK)); } }, { highWaterMark: 0 });
    const result = await createAgUiClient({ url: '/run', families: [], fetch: () => Promise.resolve(new Response(body, { status: 500 })) }).run(REQUEST);
    expect(result).toEqual({ status: 'rejected', failure: { kind: 'http', status: 500, message: 'HTTP 500' } });
    expect(reads).toBe(17);
  });
});

describe('the numbers', () => {
  const SECURITY = readFileSync(new URL('../../../../docs/design/agent-ui/SECURITY.md', import.meta.url), 'utf8');

  it.each<[string, Partial<Limits>]>([
    ['Line of a stream | 1,048,576 bytes | Reader', { maxLineBytes: 1_048_576 }],
    ['One event (joined `data:` lines) | 1,048,576 bytes | Reader', { maxEventBytes: 1_048_576 }],
    ['Bytes held for an event that is not complete | 2,097,152 bytes | Reader', { maxBufferedBytes: 2_097_152 }],
    ['Bytes in one response, comments included | 16,777,216 bytes | Reader', { maxResponseBytes: 16_777_216 }],
    ['Events in one response | 10,000 | Reader', { maxResponseEvents: 10_000 }],
    ['Silence, and whole response | 30 s, 300 s | Reader', { idleTimeoutMs: 30_000, responseTimeoutMs: 300_000 }],
    ['Operations in one patch | 1,000 | Reader', { maxPatchOperations: 1_000 }],
    ["Size of state, or of one activity's content, after a patch | 100,000 JSON values | Reader", { maxPatchedValues: 100_000 }],
    ['Metadata keys gathered on one message or tool call | 1,000 | Reader', { maxMetadataKeys: 1_000 }],
    ['JSON depth outside A2UI: state, patch values, request body | 64 | Reader', { maxJsonDepth: 64 }],
    ['Diagnostics kept by one run store | 100, one warning for each kind | Reader', { maxDiagnostics: 100 }],
  ])('are those of the threat model: %s', (row, numbers) => {
    expect(SECURITY).toContain(`| ${row}`);
    expect(resolveLimits()).toMatchObject(numbers);
  });

  it('an application changes one number and keeps the rest', () => {
    expect(resolveLimits({ maxResponseEvents: 5 })).toEqual({ ...resolveLimits(), maxResponseEvents: 5 });
  });

  it.each([0, -1, 1.5, Infinity, NaN, undefined, '9'])('an application cannot remove a cap with %s', value => {
    for (const name of Object.keys(resolveLimits())) {
      expect(() => createAgUiClient({ url: '/run', families: [], limits: { [name]: value } }), name).toThrow(`limits.${name} must be a positive whole number`);
    }
  });

  it('a time longer than a timer can take is refused, because the timer would fire at once', () => {
    expect(() => resolveLimits({ idleTimeoutMs: 2 ** 31 })).toThrow('limits.idleTimeoutMs');
  });
});
