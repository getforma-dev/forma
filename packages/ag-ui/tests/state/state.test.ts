import { describe, expect, it } from 'vitest';
import { createAgUiClient, selectState, state } from '../../src/index.js';
import { replayFetch } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, respond } from '../support.js';

const snapshot = (value: unknown) => ({ type: 'STATE_SNAPSHOT', snapshot: value });
const delta = (...operations: unknown[]) => ({ type: 'STATE_DELTA', delta: operations });

describe('the run state', () => {
  it('goes back with the next request, except when there is none or it is null', async () => {
    const replay = replayFetch([STARTED, FINISHED], [STARTED, snapshot(0), FINISHED], [STARTED, snapshot(null), FINISHED], [STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [state()], fetch: replay.fetch });
    for (const runId of ['1', '2', '3', '4']) expect((await client.run({ ...REQUEST, runId })).status).toBe('finished');
    expect(replay.requests.map(request => ('state' in request ? request.state : 'absent'))).toEqual(['absent', 'absent', 0, 'absent']);
  });

  it('a change without a snapshot before it starts from the empty object', async () => {
    const { client } = await respond([frame(STARTED, delta({ op: 'add', path: '/a', value: 1 }), FINISHED)], { families: [state()] });
    expect(selectState(client.store)).toEqual({ a: 1 });
  });

  it('a patch that passes a cap ends the run, and the state is what it was', async () => {
    const read = (limits: object, ...operations: unknown[]) => respond([frame(STARTED, snapshot({ a: [1, 2] }), delta(...operations), FINISHED)], { families: [state()], limits });
    const copy = { op: 'copy', from: '/a', path: '/b' };
    for (const [limit, size, operations] of [['maxPatchOperations', 2, [copy, copy]], ['maxPatchedValues', 7, [copy]], ['maxJsonDepth', 4, [{ op: 'copy', from: '/a', path: '/a/0' }, { op: 'copy', from: '/a/0', path: '/a/0/0' }]]] as const) {
      expect((await read({ [limit]: size }, ...operations)).result, limit).toEqual({ status: 'finished' });
      const over = await read({ [limit]: size - 1 }, ...operations);
      expect(over.result.failure, limit).toMatchObject({ kind: 'limit', limit });
      expect(selectState(over.client.store)).toEqual({ a: [1, 2] });
    }
  });
});
