import { describe, expect, it } from 'vitest';
import { createSseDecoder } from '../../src/sse.js';

const NO_CAPS = { maxLineBytes: 1e6, maxEventBytes: 1e6, maxBufferedBytes: 1e6 };
const encode = (text: string) => new TextEncoder().encode(text);

function decode(...chunks: (string | Uint8Array)[]) {
  const decoder = createSseDecoder(NO_CAPS);
  const events = chunks.flatMap(chunk => [...decoder.push(typeof chunk === 'string' ? encode(chunk) : chunk)]);
  return { events, pending: decoder.pending };
}

describe('framing', () => {
  // Every kind of line, with characters of two, three and four bytes.
  const LINES = ['\uFEFF: keep-alive é', 'event: message', 'id: 7', 'retry: 10', 'data: {"a":', 'data: "é€😀"}', '', 'data:{"b":2}', '', ': 😀', 'data: {"c":3}', '', ''];
  const EVENTS = ['{"a":\n"é€😀"}', '{"b":2}', '{"c":3}'];

  it.each([['LF', '\n'], ['CR', '\r'], ['CRLF', '\r\n']])('%s lines give the same events however the bytes are cut', (_name, end) => {
    const bytes = encode(LINES.join(end));
    for (let cut = 0; cut <= bytes.length; cut++) {
      expect(decode(bytes.subarray(0, cut), bytes.subarray(cut)), `cut at byte ${cut}`).toEqual({ events: EVENTS, pending: false });
    }
    expect(decode(...Array.from(bytes, byte => Uint8Array.of(byte))).events).toEqual(EVENTS);
  });

  it('reads a stream that mixes the three line ends', () => {
    expect(decode('data: 1\r\ndata: 2\rdata: 3\n\r\ndata: 4\r\r').events).toEqual(['1\n2\n3', '4']);
  });

  it('event, id, retry and comment lines change nothing', () => {
    const noise = 'event: RUN_ERROR\nid: 1\nretry: 0\n: data: {"no":1}\nunknown: x\nDATA: no\ndata2: no\n';
    expect(decode(`${noise}data: yes\n${noise}\n`, `${noise}\n`)).toEqual({ events: ['yes'], pending: false });
  });

  it('takes one space off a value, and a field without a colon as an empty value', () => {
    expect(decode('data:  two\n\ndata\n\ndata:\n\n').events).toEqual([' two', '', '']);
  });

  it('drops a byte order mark only at the very start', () => {
    expect(decode('\uFEFFdata: 1\n\n\uFEFFdata: 2\n\ndata: \uFEFF3\n\n').events).toEqual(['1', '\uFEFF3']);
  });

  it('gives an event as soon as its blank line is there, before a CRLF is complete', () => {
    const decoder = createSseDecoder(NO_CAPS);
    expect([...decoder.push(encode('data: 1\r\n\r'))]).toEqual(['1']);
    expect([...decoder.push(encode('\ndata: 2\n\n'))]).toEqual(['2']);
  });

  it.each([
    ['nothing', '', false], ['a whole event', 'data: 1\n\n', false], ['a comment line', ': ping\n', false], ['half a comment', ': pi', false],
    ['half a line', 'data: {"a"', true], ['one letter', 'd', true], ['a data line without its blank line', 'data: 1\n', true],
  ])('after %s it says whether an event was cut', (_name, text, pending) => {
    expect(decode(text).pending).toBe(pending);
  });
});
