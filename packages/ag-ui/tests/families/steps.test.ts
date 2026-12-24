import { describe, expect, it } from 'vitest';
import { createAgUiClient, selectSteps, steps } from '../../src/index.js';
import { replayFetch } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED } from '../support.js';

const start = (stepName: string, more = {}) => ({ type: 'STEP_STARTED', stepName, ...more });
const finish = (stepName: string) => ({ type: 'STEP_FINISHED', stepName });

async function stepsAfter(...responses: unknown[][]) {
  const client = createAgUiClient({ url: '/run', families: [steps()], fetch: replayFetch(...responses).fetch });
  for (const [index] of responses.entries()) await client.run({ ...REQUEST, runId: `r${index}` });
  return selectSteps(client.store);
}

describe('steps', () => {
  it('lists each step of the run in the order it started, with its metadata', async () => {
    expect(await stepsAfter([STARTED, start('a', { metadata: { target: 'x' } }), start('b'), finish('a')])).toEqual([{ name: 'a', open: false, metadata: { target: 'x' } }, { name: 'b', open: true }]);
  });

  it('a name used again is a step of its own', async () => {
    expect(await stepsAfter([STARTED, start('a'), finish('a'), start('a')])).toEqual([{ name: 'a', open: false }, { name: 'a', open: true }]);
  });

  it('an error closes them, and a new run or a new request begins without any', async () => {
    const failed = [STARTED, start('a'), { type: 'RUN_ERROR', message: 'x' }];
    expect(await stepsAfter(failed)).toEqual([{ name: 'a', open: false }]);
    expect(await stepsAfter([...failed, STARTED, start('b')])).toEqual([{ name: 'b', open: true }]);
    expect(await stepsAfter([STARTED, start('a'), finish('a'), FINISHED], [])).toEqual([]);
  });
});
