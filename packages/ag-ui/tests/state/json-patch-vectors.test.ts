import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { selectState, state } from '../../src/index.js';
import { FINISHED, STARTED, frame, respond } from '../support.js';

// The published vectors, through the whole reader, because enforcement holds the shape of an operation and the
// patch code the rest. tests/fixtures/json-patch/README.md says where they come from.
interface Vector { comment?: string; doc: unknown; patch: unknown[]; expected?: unknown; error?: string; disabled?: boolean }

/** Vectors we answer in another way, by their comment, and why. */
const EXCEPTIONS: Record<string, { reason: string; warnings: string[]; state: unknown }> = {
  'duplicate ops': { reason: 'two members of one name in JSON text: JSON.parse keeps the last, so nobody after it can tell', warnings: [], state: { baz: 'bar' } },
  'unrecognized op should fail': { reason: 'AG-UI drops an operation it does not know, with a warning, and applies the rest', warnings: ['stripped:STATE_DELTA/delta/0'], state: { foo: 1 } },
};

const counts = { applied: 0, 'did not apply': 0, malformed: 0, exception: 0 };

describe.each([['tests.json', 95], ['spec_tests.json', 17]])('%s', (file, size) => {
  const vectors = JSON.parse(readFileSync(new URL(`../fixtures/json-patch/${file}`, import.meta.url), 'utf8')) as Vector[];
  it('is whole', () => expect(vectors).toHaveLength(size));

  it.each(vectors.map((vector, index) => [`${index} ${vector.comment ?? vector.error ?? ''}`, vector] as const))('%s', async (_name, { comment = '', doc, patch, error, ...rest }) => {
    const { client: { store }, result } = await respond([frame(STARTED, { type: 'STATE_SNAPSHOT', snapshot: doc }, { type: 'STATE_DELTA', delta: patch }, FINISHED)], { families: [state()] });
    const exception = EXCEPTIONS[comment];
    if (exception) {
      expect([result, store.warnings(), selectState(store)]).toEqual([{ status: 'finished' }, exception.warnings, exception.state]);
      counts.exception++;
    } else if (error === undefined) {
      // One vector is a passing test and names no document after it.
      const expected = 'expected' in rest ? rest.expected : doc;
      expect([result, store.warnings()]).toEqual([{ status: 'finished' }, []]);
      expect(isDeepStrictEqual(selectState(store), expected), JSON.stringify(selectState(store))).toBe(true);
      counts.applied++;
    } else {
      expect(selectState(store)).toEqual(doc);
      if (result.status === 'finished') expect(store.warnings()).toEqual([expect.stringMatching(/^patch-not-applied:STATE_DELTA: /)]);
      else expect(result.failure).toMatchObject({ kind: 'malformed', message: expect.stringMatching(/^STATE_DELTA\/delta\/0/) as string });
      counts[result.status === 'finished' ? 'did not apply' : 'malformed']++;
    }
  });
});

afterAll(() => {
  expect(counts.exception, 'an exception that no vector uses').toBe(Object.keys(EXCEPTIONS).length);
  console.log(`JSON Patch vectors: ${JSON.stringify(counts)}`);
});
