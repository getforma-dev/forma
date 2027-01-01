import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { steps, text, type SequenceRule } from '../../src/index.js';
import { FINISHED, STARTED, frame, message, respond } from '../support.js';

const ERROR = { type: 'RUN_ERROR', message: 'it failed', code: 'E1' };
const START = { type: 'TEXT_MESSAGE_START', messageId: 'm' };
const CONTENT = { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'x' };
const END = { type: 'TEXT_MESSAGE_END', messageId: 'm' };
const STEP = { type: 'STEP_STARTED', stepName: 's' };
const STEP_END = { type: 'STEP_FINISHED', stepName: 's' };

/** What the chunk that opens an item needs. The schema leaves it out, so upstream's smallest chunk opens nothing. */
const OPENER: Record<string, object> = { TEXT_MESSAGE_CHUNK: { messageId: 'c' }, TOOL_CALL_CHUNK: { toolCallId: 'c', toolCallName: 'f' } };
/** One valid event of every type, from upstream's schema fixtures. */
const FIXTURES = new URL('../../../../spec/vendor/ag-ui/upstream/spec/1.0/fixtures/', import.meta.url);
const EVERY_EVENT = readdirSync(FIXTURES).filter(name => name.endsWith('Event') && existsSync(new URL(`${name}/valid/`, FIXTURES))).map(name => {
  const file = readdirSync(new URL(`${name}/valid/`, FIXTURES)).sort()[0];
  const event = JSON.parse(readFileSync(new URL(`${name}/valid/${file}`, FIXTURES), 'utf8')) as { type: string };
  return { ...event, ...OPENER[event.type] };
});

const run = (...events: unknown[]) => respond([frame(...events)], { families: [text(), steps()] });
async function ruleOf(...events: unknown[]): Promise<SequenceRule | undefined> {
  const { result } = await run(...events);
  expect([result.status, result.failure?.kind]).toEqual(['rejected', 'protocol']);
  return result.failure?.rule;
}

describe('the order of a response', () => {
  it('after RUN_FINISHED only RUN_ERROR or a new RUN_STARTED reaches application code', async () => {
    expect(new Set(EVERY_EVENT.map(({ type }) => type)).size).toBe(31);
    for (const event of EVERY_EVENT) {
      const { events, result } = await run(STARTED, FINISHED, event);
      const passes = event.type === 'RUN_ERROR' || event.type === 'RUN_STARTED';
      expect(events.map(({ type }) => type), event.type).toEqual(['RUN_STARTED', 'RUN_FINISHED', ...(passes ? [event.type] : [])]);
      if (!passes) expect(result.failure?.rule, event.type).toBe('event-after-close');
    }
  });

  it('after RUN_ERROR only a new RUN_STARTED does, whether or not a run had begun', async () => {
    for (const before of [[STARTED, ERROR], [ERROR], [STARTED, FINISHED, ERROR]]) for (const event of EVERY_EVENT) {
      const { events } = await run(...before, event);
      expect(events.length - before.length, event.type).toBe(event.type === 'RUN_STARTED' ? 1 : 0);
    }
  });

  it('a stream begins with RUN_STARTED or RUN_ERROR', async () => {
    for (const event of EVERY_EVENT) {
      const { events, result } = await run(event);
      const begins = event.type === 'RUN_STARTED' || event.type === 'RUN_ERROR';
      expect([events.length, result.failure?.rule], event.type).toEqual(begins ? [1, undefined] : [0, 'first-event']);
    }
  });

  it('a run inside a run fails it', async () => {
    expect(await ruleOf(STARTED, { ...STARTED, runId: 'r2' })).toBe('nested-run');
  });

  it('a step or message opened twice fails the run', async () => {
    expect(await ruleOf(STARTED, START, START)).toBe('already-open');
    expect(await ruleOf(STARTED, STEP, STEP)).toBe('already-open');
  });

  it('a step or message that is not open can not go on or end', async () => {
    for (const event of [CONTENT, END, STEP_END]) expect(await ruleOf(STARTED, event), event.type).toBe('not-open');
    expect(await ruleOf(STARTED, START, END, CONTENT)).toBe('not-open');
    expect(await ruleOf(STARTED, STEP, STEP_END, STEP_END)).toBe('not-open');
  });

  it('a step or message still open at RUN_FINISHED fails the run', async () => {
    expect(await ruleOf(STARTED, START, CONTENT, FINISHED)).toBe('open-at-finish');
    expect(await ruleOf(STARTED, STEP, FINISHED)).toBe('open-at-finish');
  });

  it('steps and messages overlap freely, and either may open again once closed', async () => {
    const { result } = await run(STARTED, STEP, START, { ...STEP, stepName: 't' }, STEP_END, { ...START, messageId: 'n' }, CONTENT, END, STEP, STEP_END,
      { ...END, messageId: 'n' }, { ...STEP_END, stepName: 't' }, START, END, FINISHED);
    expect(result).toEqual({ status: 'finished' });
  });

  it('a new run starts with nothing open after one that failed half way', async () => {
    const { result } = await run(STARTED, START, STEP, ERROR, STARTED, START, END, STEP, STEP_END, FINISHED);
    expect(result).toEqual({ status: 'finished' });
  });

  it('a refused event changes nothing in the store', async () => {
    const { client, events } = await run(STARTED, ...message('m', 'kept'), CONTENT);
    expect(client.store.conversation()).toEqual([{ id: 'm', role: 'assistant', content: 'kept' }]);
    expect(events).toHaveLength(4);
  });
});

describe('how a run settles', () => {
  it('RUN_ERROR after RUN_FINISHED turns the finished run into a failed one', async () => {
    const { result, client } = await run(STARTED, { ...FINISHED, result: 1 }, ERROR);
    expect(result).toEqual({ status: 'failed', failure: { kind: 'run-error', message: 'it failed', code: 'E1' } });
    expect(client.store.outcome()).toBeUndefined();
  });

  it('the last run decides, and the error of a run replayed before it reaches the application as an event', async () => {
    const outcome = { type: 'interrupt', interrupts: [{ id: 'i', reason: 'approval' }] };
    const { result, client, events } = await run({ ...STARTED, runId: 'h1' }, ERROR, STARTED, { ...FINISHED, result: 5, outcome });
    expect(result).toEqual({ status: 'finished', result: 5 });
    expect([client.store.outcome(), client.store.failure()]).toEqual([outcome, undefined]);
    expect(events[1]).toEqual(ERROR);
    expect((await run({ ...STARTED, runId: 'h1' }, { ...FINISHED, runId: 'h1', result: 5 }, STARTED, ERROR)).result).toEqual({ status: 'failed', failure: { kind: 'run-error', message: 'it failed', code: 'E1' } });
    // Nor does a run without a result pass on the result of the run before it.
    expect((await run({ ...STARTED, runId: 'h1' }, { ...FINISHED, runId: 'h1', result: 5 }, STARTED, FINISHED)).result).toEqual({ status: 'finished' });
  });

  it('a reported failure settles as failed and a broken stream as rejected', async () => {
    expect((await run(STARTED, ERROR)).result).toEqual({ status: 'failed', failure: { kind: 'run-error', message: 'it failed', code: 'E1' } });
    const broken = await run(STARTED, ERROR, END);
    expect(broken.result.status).toBe('rejected');
    expect(broken.result.failure).toEqual({ kind: 'protocol', rule: 'event-after-close', message: 'TEXT_MESSAGE_END: the run was closed by RUN_ERROR' });
  });

  it('a cancelled run settles with its own outcome', async () => {
    const { result, client } = await run(STARTED, { ...FINISHED, outcome: { type: 'cancelled' } });
    expect(result).toEqual({ status: 'finished' });
    expect(client.store.outcome()).toEqual({ type: 'cancelled' });
  });

  it('an outcome that is absent, or of a kind we do not know, means success', async () => {
    for (const event of [FINISHED, { ...FINISHED, outcome: { type: 'paused' } }]) {
      expect((await run(STARTED, event)).client.store.outcome()).toEqual({ type: 'success' });
    }
  });

  it('the result of the last run comes back with the settled run', async () => {
    expect((await run(STARTED, { ...FINISHED, result: { n: 1 } }, STARTED, { ...FINISHED, result: { n: 2 } })).result).toEqual({ status: 'finished', result: { n: 2 } });
  });
});
