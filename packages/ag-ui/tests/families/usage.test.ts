import { describe, expect, it } from 'vitest';
import { createAgUiClient, selectUsage, usage, type TokenUsage } from '../../src/index.js';
import { replayFetch } from '../../src/testing.js';
import { worked } from '../processor-time.js';
import { FINISHED, REQUEST, STARTED, frame, respond } from '../support.js';

const finished = (...entries: TokenUsage[]) => ({ ...FINISHED, usage: entries });
const failed = (...entries: TokenUsage[]) => ({ type: 'RUN_ERROR', message: 'no', usage: entries });
const read = async (...events: unknown[]) => selectUsage((await respond([frame(STARTED, ...events)], { families: [usage()] })).client.store);

const LARGE: TokenUsage = { provider: 'acme', model: 'large', inputTokens: 1_000, cachedInputTokens: 600, cacheWriteInputTokens: 100, outputTokens: 200, reasoningTokens: 150, totalTokens: 1_200 };
const SMALL: TokenUsage = { provider: 'acme', model: 'small', inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 5, reasoningTokens: 0, totalTokens: 15 };

describe('token usage', () => {
  it('of a run is readable after it finished, for each provider and model and in total, and the parts are never added to it', async () => {
    expect(await read(finished(LARGE, SMALL))).toEqual({
      entries: [LARGE, SMALL],
      total: { inputTokens: 1_010, cachedInputTokens: 600, cacheWriteInputTokens: 100, outputTokens: 205, reasoningTokens: 150, totalTokens: 1_215 },
    });
  });

  it('a count the producer left out stays absent in the totals', async () => {
    const { reasoningTokens: _left, ...unknown } = SMALL;
    const counted = await read(finished(LARGE, unknown));
    expect(counted?.entries).toEqual([LARGE, unknown]);
    expect(counted?.total).toEqual({ inputTokens: 1_010, cachedInputTokens: 600, cacheWriteInputTokens: 100, outputTokens: 205, totalTokens: 1_215 });
    // A zero is a count.
    expect((await read(finished(SMALL)))?.total.reasoningTokens).toBe(0);
  });

  it('works out a total that was left out, but only from both of its parts', async () => {
    expect(await read(finished({ model: 'a', inputTokens: 3, outputTokens: 4 }))).toEqual({ entries: [{ model: 'a', inputTokens: 3, outputTokens: 4, totalTokens: 7 }], total: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } });
    expect(await read(finished({ model: 'a', inputTokens: 3 }))).toEqual({ entries: [{ model: 'a', inputTokens: 3 }], total: { inputTokens: 3 } });
  });

  it('adds up two entries of one provider and model, and keeps apart what only looks alike', async () => {
    const entry = (provider: string | undefined, model: string | undefined, totalTokens: number): TokenUsage => ({ ...(provider !== undefined && { provider }), ...(model !== undefined && { model }), totalTokens });
    expect(await read(finished(entry('a', 'm', 1), entry('b', 'm', 2), entry('a', 'm', 4), entry(undefined, 'm', 8), entry('a,b', 'c', 16), entry('a', 'b,c', 32)))).toEqual({
      entries: [entry('a', 'm', 5), entry('b', 'm', 2), entry(undefined, 'm', 8), entry('a,b', 'c', 16), entry('a', 'b,c', 32)], total: { totalTokens: 63 },
    });
  });

  it('50,000 entries of one model in one event take well under a second', async () => {
    const began = worked();
    const counted = await read(finished(...Array.from({ length: 50_000 }, () => ({ totalTokens: 1 }))));
    const took = worked() - began;
    expect(counted).toEqual({ entries: [{ totalTokens: 50_000 }], total: { totalTokens: 50_000 } });
    // The whole run takes about 100 ms, and 400 on a slow machine. Copying the group for each entry takes 5 seconds on a fast one.
    expect(took).toBeLessThan(2_000);
  });

  it('of a failed run is there too, and an error after the end replaces and never adds', async () => {
    expect((await read(failed(SMALL)))?.total.totalTokens).toBe(15);
    expect((await read(finished(SMALL), failed(LARGE)))?.total.totalTokens).toBe(1_200);
    expect((await read(finished(SMALL), { type: 'RUN_ERROR', message: 'no' }))?.total.totalTokens).toBe(15);
    expect(await read(finished())).toBeUndefined();
    expect(await read(FINISHED)).toBeUndefined();
  });

  it('is that of the last run, and starts anew with each request', async () => {
    const second = [STARTED, finished(LARGE), { ...STARTED, runId: 'r2' }, { ...finished(SMALL), runId: 'r2' }];
    const client = createAgUiClient({ url: '/run', families: [usage()], fetch: replayFetch([STARTED, finished(LARGE)], second, [STARTED]).fetch });
    const totals: (number | undefined)[] = [];
    for (const runId of ['r1', 'r2', 'r3']) {
      await client.run({ ...REQUEST, runId });
      totals.push(selectUsage(client.store)?.total.totalTokens);
    }
    expect(totals).toEqual([1_200, 15, undefined]);
    expect(selectUsage(client.store)).toBeUndefined();
  });
});
