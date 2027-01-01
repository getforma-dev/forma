import { describe, expect, it } from 'vitest';
import { selectToolCalls, tools } from '../../src/index.js';
import { FINISHED, STARTED, frame, respond } from '../support.js';

const START = { type: 'TOOL_CALL_START', toolCallId: 'c', toolCallName: 'f' };
const ARGS = { type: 'TOOL_CALL_ARGS', toolCallId: 'c', delta: '1' };
const END = { type: 'TOOL_CALL_END', toolCallId: 'c' };
const RESULT = { type: 'TOOL_CALL_RESULT', messageId: 'r', toolCallId: 'c', content: 'x' };
const run = (...events: unknown[]) => respond([frame(STARTED, ...events)], { families: [tools()] });
const ruleOf = async (...events: unknown[]) => (await run(...events)).result.failure?.rule;

describe('the order of tool calls', () => {
  it('a tool call still open at RUN_FINISHED fails the run', async () => {
    const { result, events } = await run(START, ARGS, FINISHED);
    expect(result).toEqual({ status: 'rejected', failure: { kind: 'protocol', rule: 'open-at-finish', message: 'RUN_FINISHED: tool call c is still open' } });
    expect(events.at(-1)).toEqual(ARGS);
    expect((await run(START, ARGS, END, FINISHED)).result.status).toBe('finished');
  });

  it('a tool call opened twice, or continued or ended when it is not open, fails the run', async () => {
    expect(await ruleOf(START, START)).toBe('already-open');
    for (const event of [ARGS, END]) {
      expect(await ruleOf(event)).toBe('not-open');
      expect(await ruleOf(START, END, event)).toBe('not-open');
      expect(await ruleOf(START, { ...event, toolCallId: 'other' })).toBe('not-open');
    }
  });

  it('calls overlap, one may open again once closed, and a result opens nothing', async () => {
    const other = { toolCallId: 'd' };
    const { result, client } = await run(START, { ...START, ...other }, ARGS, { ...ARGS, ...other }, END, RESULT, { ...END, ...other }, START, ARGS, END, FINISHED);
    expect(result.status).toBe('finished');
    expect(selectToolCalls(client.store).map(call => call.args)).toEqual([11, 1]);
    expect(await ruleOf(START, END, RESULT, ARGS)).toBe('not-open');
  });

  it('a new run begins with no call open', async () => {
    expect((await run(START, { type: 'RUN_ERROR', message: 'x' }, STARTED, FINISHED)).result.status).toBe('finished');
  });
});
