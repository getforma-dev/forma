import { describe, expect, it } from 'vitest';
import { createAgUiClient, selectState, state } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { FINISHED, REQUEST, STARTED, frame, respond, wire } from '../support.js';

const snapshot = (value: unknown) => ({ type: 'STATE_SNAPSHOT', snapshot: value });
const delta = (...operations: unknown[]) => ({ type: 'STATE_DELTA', delta: operations });

describe('the run state', () => {
  it('goes back with the next request, except when there is none or it is null', async () => {
    const replay = scriptAgent([STARTED, FINISHED], [STARTED, snapshot(0), FINISHED], [STARTED, snapshot(null), FINISHED], [STARTED, FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [state()], fetch: replay.fetch });
    for (const runId of ['1', '2', '3', '4']) expect((await client.run({ ...REQUEST, runId })).status).toBe('finished');
    expect(replay.requests.map(request => ('state' in request ? request.state : 'absent'))).toEqual(['absent', 'absent', 0, 'absent']);
  });

  it('a change without a snapshot before it starts from the empty object', async () => {
    const { client } = await respond([frame(STARTED, delta({ op: 'add', path: '/a', value: 1 }), FINISHED)], { families: [state()] });
    expect(selectState(client.store)).toEqual({ a: 1 });
  });

  it('the changes of a run build on the state its request carried', async () => {
    const replace = delta({ op: 'replace', path: '/n', value: 2 });
    const replay = scriptAgent([STARTED, replace, FINISHED], [STARTED, FINISHED, STARTED, delta({ op: 'add', path: '/m', value: 3 }), FINISHED], wire());
    const client = createAgUiClient({ url: '/run', families: [state()], fetch: replay.fetch });
    const given = { n: 1 };
    await client.run({ ...REQUEST, state: given });
    expect([selectState(client.store), client.store.warnings(), given]).toEqual([{ n: 2 }, [], { n: 1 }]);
    // The next request carries it back, and it outlives the first run of a response.
    await client.run({ ...REQUEST, runId: 'r2' });
    expect([replay.requests[1]?.state, selectState(client.store)]).toEqual([{ n: 2 }, { n: 2, m: 3 }]);
    // A request that starts no run changes nothing.
    await client.run({ ...REQUEST, runId: 'r3', state: { n: 9 } });
    expect(selectState(client.store)).toEqual({ n: 2, m: 3 });
  });

  it('that says the same stays the same object, from run to run and over a snapshot, and one that differs is taken', async () => {
    const plan = { plan: { a: 1 }, n: 0 };
    const other = { plan: { a: 1 }, n: 1 };
    const replay = scriptAgent([STARTED, snapshot(plan), FINISHED], [STARTED, FINISHED], [STARTED, snapshot({ n: 0, plan: { a: 1 } }), FINISHED], [STARTED, FINISHED], [STARTED, snapshot(plan), FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [state()], fetch: replay.fetch });
    const held: unknown[] = [];
    for (const [index, more] of [{}, {}, {}, { state: other }, {}].entries()) {
      await client.run({ ...REQUEST, runId: String(index), ...more });
      held.push(selectState(client.store));
    }
    expect([held[1] === held[0], held[2] === held[0]]).toEqual([true, true]);
    expect([held[0], held[3], held[4]]).toEqual([plan, other, plan]);
  });

  it('after a null state the request carries none, so its run starts from the empty object', async () => {
    const replay = scriptAgent([STARTED, snapshot(null), FINISHED], [STARTED, delta({ op: 'add', path: '/a', value: 1 }), FINISHED]);
    const client = createAgUiClient({ url: '/run', families: [state()], fetch: replay.fetch });
    await client.run(REQUEST);
    await client.run({ ...REQUEST, runId: 'r2' });
    expect([selectState(client.store), client.store.warnings()]).toEqual([{ a: 1 }, []]);
  });

  it('a patched state is never too deep for the next request to carry', async () => {
    const nested = (levels: number): unknown => (levels === 0 ? 0 : [nested(levels - 1)]);
    const holders = Array.from({ length: 9 }, (_, index) => ({ op: 'add', path: '/a'.repeat(index + 1), value: {} }));
    // Ten objects around the value, and the request around them.
    for (const [levels, first] of [[53, 'finished'], [54, 'rejected']] as const) {
      const replay = scriptAgent([STARTED, delta(...holders, { op: 'add', path: '/a'.repeat(10), value: nested(levels) }), FINISHED], [STARTED, FINISHED]);
      const client = createAgUiClient({ url: '/run', families: [state()], fetch: replay.fetch });
      expect([(await client.run(REQUEST)).status, (await client.run({ ...REQUEST, runId: 'r2' })).status], String(levels)).toEqual([first, 'finished']);
    }
  });

  it('a patch that passes a cap ends the run, and the state is what it was', async () => {
    const read = (limits: object, ...operations: unknown[]) => respond([frame(STARTED, snapshot({ a: [1, 2] }), delta(...operations), FINISHED)], { families: [state()], limits });
    const copy = { op: 'copy', from: '/a', path: '/b' };
    for (const [limit, size, operations] of [['maxPatchOperations', 2, [copy, copy]], ['maxPatchedValues', 7, [copy]], ['maxJsonDepth', 5, [{ op: 'copy', from: '/a', path: '/a/0' }, { op: 'copy', from: '/a/0', path: '/a/0/0' }]]] as const) {
      expect((await read({ [limit]: size }, ...operations)).result, limit).toEqual({ status: 'finished' });
      const over = await read({ [limit]: size - 1 }, ...operations);
      expect(over.result.failure, limit).toMatchObject({ kind: 'limit', limit });
      expect(selectState(over.client.store)).toEqual({ a: [1, 2] });
    }
  });
});
