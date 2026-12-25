import { keepWithin, type Limits } from './limits.js';

const LF = 10;
const CR = 13;

export interface SseDecoder {
  /** Whether an event has begun and not ended. When the stream stops here, what was cut off is unknown. */
  readonly pending: boolean;
  /** The data of each event this chunk completes, one by one. Throws `LimitError` at the byte that passes a cap. */
  push(chunk: Uint8Array): Generator<string>;
}

/**
 * Turns the bytes of an event stream into the `data` of each event, by the WHATWG rules: a line ends with
 * LF, CR or CRLF; the `data` lines of one event join with LF; comments and every other field are ignored.
 *
 * It frames bytes, not text, so a character split between two chunks needs no care and the caps are exact.
 */
export function createSseDecoder(limits: Pick<Limits, 'maxLineBytes' | 'maxEventBytes' | 'maxBufferedBytes'>): SseDecoder {
  const text = new TextDecoder('utf-8', { ignoreBOM: true });
  let line = '';
  let lineBytes = 0;
  /** The `data` lines of the event so far, joined. */
  let data: string | undefined;
  let dataBytes = 0;
  let isFirst = true;
  let isAfterCr = false;

  const append = (bytes: Uint8Array, more: boolean): void => {
    lineBytes += bytes.length;
    keepWithin(limits, 'maxLineBytes', lineBytes);
    // Only what is held: how much comes in one chunk is the browser's choice, not the sender's.
    keepWithin(limits, 'maxBufferedBytes', lineBytes + dataBytes);
    line += text.decode(bytes, { stream: more });
  };

  /** Reads the finished line. Gives the event's data when the line is the blank one that ends an event. */
  const endLine = (): string | undefined => {
    if (isFirst && line.startsWith('\uFEFF')) {
      line = line.slice(1);
      lineBytes -= 3;
    }
    isFirst = false;
    const before = data;
    if (line === '') {
      data = undefined;
      dataBytes = lineBytes = 0;
      return before;
    }
    // A field without a colon has an empty value, and one space after the colon is not part of the value.
    const field = /^data(?:$|: ?)/.exec(line)?.[0];
    if (field !== undefined) {
      const value = line.slice(field.length);
      data = before === undefined ? value : `${before}\n${value}`;
      dataBytes += lineBytes - field.length + (before === undefined ? 0 : 1);
      keepWithin(limits, 'maxEventBytes', dataBytes);
    }
    line = '';
    lineBytes = 0;
    return undefined;
  };

  return {
    get pending() {
      return data !== undefined || (lineBytes > 0 && !line.startsWith(':'));
    },
    *push(chunk) {
      let start = 0;
      for (let index = 0; index < chunk.length; index++) {
        const byte = chunk[index];
        // The LF of a CRLF, which may come in the next chunk, ends nothing: the CR did.
        if (byte === LF && isAfterCr) start = index + 1;
        else if (byte === LF || byte === CR) {
          append(chunk.subarray(start, index), false);
          start = index + 1;
          const event = endLine();
          if (event !== undefined) yield event;
        }
        isAfterCr = byte === CR;
      }
      append(chunk.subarray(start), true);
    },
  };
}
