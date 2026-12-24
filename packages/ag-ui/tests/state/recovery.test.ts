import { expect, it } from 'vitest';
import { selectState, state } from '../../src/index.js';
import { FINISHED, STARTED, frame, respond } from '../support.js';

const delta = (...operations: unknown[]) => ({ type: 'STATE_DELTA', delta: operations });

it('a snapshot after a skipped patch is adopted, and later patches apply to it', async () => {
  const skipped = delta({ op: 'add', path: '/b', value: 1 }, { op: 'remove', path: '/missing' });
  const { client, result } = await respond([frame(STARTED, { type: 'STATE_SNAPSHOT', snapshot: { a: 1 } }, skipped, { type: 'STATE_SNAPSHOT', snapshot: { c: [1] } }, delta({ op: 'add', path: '/c/-', value: 2 }), FINISHED)], { families: [state()] });
  expect(result.status).toBe('finished');
  expect(selectState(client.store)).toEqual({ c: [1, 2] });
  expect(client.store.warnings()).toEqual(['patch-not-applied:STATE_DELTA: /missing does not resolve']);
});
