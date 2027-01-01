import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT, type Json } from '../../../shared/fuzz.js';
import { enforce } from '../../src/enforce.js';
import { activities, interrupts, metadata, snapshots, state, steps, text, tools, usage, type EventFamily, type RunStore } from '../../src/index.js';
import { frame, respond } from '../support.js';
import { streams } from './support.js';

const families = (): EventFamily[] => [text(), steps(), state(), activities(), tools(), interrupts(), snapshots(), metadata(), usage()] as EventFamily[];

const contents = (store: RunStore, made: EventFamily[]): string =>
  JSON.stringify([store.status(), store.outcome(), store.failure(), store.warnings(), store.conversation(), made.map(family => store.state(family))]);

it('ends every run, however its events are broken, and says the same wherever the bytes are cut', async () => {
  await campaign(streams() as Json[], async (events, random) => {
    if (!Array.isArray(events)) return false;
    const bytes = new TextEncoder().encode(frame(...events));
    const at = random.below(bytes.length + 1);
    const read = async (chunks: Uint8Array[]) => {
      const made = families();
      const warnings: string[] = [];
      const { result, events: seen, client } = await respond(chunks, { families: made });
      // What the application sees is what the standard describes: nothing is left to remove.
      for (const event of seen) expect(enforce(event, 64, code => warnings.push(code))).toBe(event);
      expect(warnings).toEqual([]);
      return { result, seen, held: contents(client.store, made) };
    };
    const whole = await read([bytes]);
    expect(await read([bytes.subarray(0, at), bytes.subarray(at)])).toEqual(whole);
    expect(['finished', 'failed', 'rejected', 'truncated']).toContain(whole.result.status);
    // "internal" is a defect of the page.
    expect(whole.result.failure?.kind).not.toBe('internal');
    expect(Object.keys(Object.prototype)).toEqual([]);
    return whole.result.status === 'finished';
  });
}, TIME_LIMIT);
