import { describe, expect, it } from 'vitest';
import { createAgUiClient, selectSteps, steps } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, respond, wire } from '../support.js';

const start = (stepName: string, more = {}) => ({ type: 'STEP_STARTED', stepName, ...more });
const finish = (stepName: string, more = {}) => ({ type: 'STEP_FINISHED', stepName, ...more });

async function stepsAfter(...responses: unknown[][]) {
  const client = createAgUiClient({ url: '/run', families: [steps()], fetch: scriptAgent(...responses).fetch });
  for (const [index] of responses.entries()) await client.run({ ...REQUEST, runId: `r${index}` });
  return selectSteps(client.store);
}

describe('steps', () => {
  it('lists each step of the run in the order it started, with its metadata', async () => {
    expect(await stepsAfter([STARTED, start('a', { metadata: { target: 'x' } }), start('b'), finish('a')])).toEqual([{ name: 'a', open: false, metadata: { target: 'x' } }, { name: 'b', open: true }]);
  });

  it('the agent and each subagent may have a step of one name open, and each closes its own', async () => {
    const [s1, s2, unnamed] = ['s1', 's2', ''].map(subagentRunId => ({ subagentRunId }));
    const open = [STARTED, start('tools'), start('tools', s1), start('tools', s2), start('tools', unnamed)];
    expect(await stepsAfter([...open, finish('tools', s1), finish('tools', unnamed)])).toEqual([
      { name: 'tools', open: true }, { name: 'tools', subagentRunId: 's1', open: false }, { name: 'tools', subagentRunId: 's2', open: true }, { name: 'tools', subagentRunId: '', open: false },
    ]);
    const settle = async (...events: unknown[]) => (await respond([frame(...events, FINISHED)], { families: [steps()] })).result;
    expect(await settle(...open, ...[s1, {}, unnamed, s2].map(owner => finish('tools', owner)))).toEqual({ status: 'finished' });
    expect((await settle(STARTED, start('tools'), finish('tools', s1))).failure?.rule).toBe('not-open');
    expect((await settle(STARTED, start('tools', s1), start('tools', s1))).failure?.rule).toBe('already-open');
    expect((await settle(STARTED, start('tools', s1))).failure?.rule).toBe('open-at-finish');
  });

  it('a name used again is a step of its own', async () => {
    expect(await stepsAfter([STARTED, start('a'), finish('a'), start('a')])).toEqual([{ name: 'a', open: false }, { name: 'a', open: true }]);
  });

  it('an error closes them, and a new run or a new request begins without any', async () => {
    const failed = [STARTED, start('a'), { type: 'RUN_ERROR', message: 'x' }];
    expect(await stepsAfter(failed)).toEqual([{ name: 'a', open: false, unfinished: true }]);
    expect(await stepsAfter([...failed, STARTED, start('b')])).toEqual([{ name: 'b', open: true }]);
    expect(await stepsAfter([STARTED, start('a'), finish('a'), FINISHED], wire())).toEqual([]);
  });

  it('a step that was open when the run failed says so, and no other step does', async () => {
    const events = [STARTED, start('done'), finish('done'), start('writing', { metadata: { file: 1 } }), start('writing', { subagentRunId: 's' })];
    const [done, writing, theirs] = [{ name: 'done', open: false }, { name: 'writing', metadata: { file: 1 } }, { name: 'writing', subagentRunId: 's' }];
    expect(await stepsAfter([...events, { type: 'RUN_ERROR', message: 'x' }])).toStrictEqual([done, { ...writing, open: false, unfinished: true }, { ...theirs, open: false, unfinished: true }]);
    // A stream that was cut says nothing of the run, so there they are open.
    expect(await stepsAfter(events)).toStrictEqual([done, { ...writing, open: true }, { ...theirs, open: true }]);
    // An error after the end of a run finds them all finished.
    expect(await stepsAfter([STARTED, start('done'), finish('done'), FINISHED, { type: 'RUN_ERROR', message: 'late' }])).toStrictEqual([done]);
  });
});
