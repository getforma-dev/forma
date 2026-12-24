import { expect, it } from 'vitest';
import { createAgUiClient } from '../src/index.js';
import { replayFetch } from '../src/testing.js';
import { FINISHED, REQUEST, STARTED } from './support.js';

it('replayFetch answers each request with its own events and keeps what was sent', async () => {
  const replay = replayFetch([STARTED, FINISHED], [{ type: 'RUN_ERROR', message: 'second' }]);
  const client = createAgUiClient({ url: '/run', families: [], fetch: replay.fetch });
  expect((await client.run(REQUEST)).status).toBe('finished');
  expect((await client.run({ ...REQUEST, runId: 'r2' })).failure?.message).toBe('second');
  expect((await client.run({ ...REQUEST, runId: 'r3' })).failure).toEqual({ kind: 'network', message: 'replayFetch has 2 responses and got one more request' });
  expect(replay.requests.map(({ runId }) => runId)).toEqual(['r', 'r2']);
});
