import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT, type Random } from '../../../shared/fuzz.js';
import { LimitError } from '../../src/limits.js';
import { createSseDecoder } from '../../src/sse.js';
import { frame } from '../support.js';
import { streams } from './support.js';

const CAPS = { maxLineBytes: 100, maxEventBytes: 130, maxBufferedBytes: 160 };

function decode(chunks: readonly Uint8Array[]): { events: string[]; pending: boolean; over: boolean } {
  const decoder = createSseDecoder(CAPS);
  const events: string[] = [];
  try {
    for (const chunk of chunks) for (const event of decoder.push(chunk)) events.push(event);
  } catch (error) {
    if (!(error instanceof LimitError)) throw error;
    // Which cap is named may differ, when one more byte passes two of them.
    return { events, pending: false, over: true };
  }
  return { events, pending: decoder.pending, over: false };
}

/** The events of a stream, as the standard's text reads it: whole, and line by line. */
function plainly(bytes: Uint8Array): string[] {
  const lines = new TextDecoder().decode(bytes).split(/\r\n|\r|\n/);
  // What stands after the last line end is no line yet.
  lines.pop();
  const events: string[] = [];
  let data: string[] = [];
  for (const line of lines) {
    if (line === '') {
      if (data.length > 0) events.push(data.join('\n'));
      data = [];
    } else if (line === 'data') data.push('');
    else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  return events;
}

const cut = (bytes: Uint8Array, random: Random): Uint8Array[] => {
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < bytes.length;) {
    const next = at + 1 + random.below(random.below(2) === 0 ? 4 : 200);
    chunks.push(bytes.subarray(at, next));
    at = next;
  }
  return chunks;
};

it('gives the same events, and stops at a cap, wherever the bytes are cut', async () => {
  const seeds = ['', ': ping\n\n', 'data: 1\r\ndata: 2\rdata: 3\n\r\n', '\uFEFFdata: é€😀\n\n', 'event: x\ndata\n\nid: 1', ...streams().map(stream => frame(...stream))];
  let events = 0;
  await campaign(seeds, (text, random) => {
    const bytes = new TextEncoder().encode(text);
    // A byte that is no character, or half of one.
    for (let count = random.below(3); count > 0 && bytes.length > 0; count -= 1) bytes[random.below(bytes.length)] = random.oneOf([0x0a, 0x0d, 0x3a, 0x80, 0xc3, 0xff]);
    const whole = decode([bytes]);
    expect(decode(cut(bytes, random))).toEqual(whole);
    expect(decode(Array.from(bytes, byte => Uint8Array.of(byte)))).toEqual(whole);
    const all = plainly(bytes);
    expect(whole.events).toEqual(whole.over ? all.slice(0, whole.events.length) : all);
    events += whole.events.length;
    return !whole.over;
  });
  expect(events).toBeGreaterThan(100);
}, TIME_LIMIT);
