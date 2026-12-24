import { keepWithin, type Limits } from './limits.js';

const LF = 10;
const CR = 13;

/**
 * Turns the bytes of an event stream into the `data` of each event, by the WHATWG rules: a line ends with
 * LF, CR or CRLF; the `data` lines of one event join with LF; comments and every other field are ignored.
 *
 * It frames bytes, not text, so a character split between two chunks needs no care and the caps are exact.
 */
export class SseDecoder {
  readonly #text = new TextDecoder('utf-8', { ignoreBOM: true });
  readonly #limits;
  #line = '';
  #lineBytes = 0;
  /** The `data` lines of the event so far, joined. */
  #data: string | undefined;
  #dataBytes = 0;
  #isFirst = true;
  #afterCr = false;

  constructor(limits: Pick<Limits, 'maxLineBytes' | 'maxEventBytes' | 'maxBufferedBytes'>) {
    this.#limits = limits;
  }

  /** Whether an event has begun and not ended. When the stream stops here, what was cut off is unknown. */
  get pending(): boolean {
    return this.#data !== undefined || (this.#lineBytes > 0 && !this.#line.startsWith(':'));
  }

  /** The data of each event this chunk completes, one by one. Throws `LimitError` at the byte that passes a cap. */
  *push(chunk: Uint8Array): Generator<string> {
    let start = 0;
    for (let index = 0; index < chunk.length; index++) {
      const byte = chunk[index];
      // The LF of a CRLF, which may come in the next chunk, ends nothing: the CR did.
      if (byte === LF && this.#afterCr) start = index + 1;
      else if (byte === LF || byte === CR) {
        this.#append(chunk.subarray(start, index), false);
        start = index + 1;
        const event = this.#endLine();
        if (event !== undefined) yield event;
      }
      this.#afterCr = byte === CR;
    }
    this.#append(chunk.subarray(start), true);
  }

  #append(bytes: Uint8Array, more: boolean): void {
    this.#lineBytes += bytes.length;
    keepWithin(this.#limits, 'maxLineBytes', this.#lineBytes);
    // Only what is held: how much comes in one chunk is the browser's choice, not the sender's.
    keepWithin(this.#limits, 'maxBufferedBytes', this.#lineBytes + this.#dataBytes);
    this.#line += this.#text.decode(bytes, { stream: more });
  }

  /** Reads the finished line. Gives the event's data when the line is the blank one that ends an event. */
  #endLine(): string | undefined {
    let line = this.#line;
    let bytes = this.#lineBytes;
    this.#line = '';
    this.#lineBytes = 0;
    if (this.#isFirst && line.startsWith('\uFEFF')) {
      line = line.slice(1);
      bytes -= 3;
    }
    this.#isFirst = false;
    const data = this.#data;
    if (line === '') {
      this.#data = undefined;
      this.#dataBytes = 0;
      return data;
    }
    // A field without a colon has an empty value, and one space after the colon is not part of the value.
    const field = /^data(?:$|: ?)/.exec(line)?.[0];
    if (field !== undefined) {
      const value = line.slice(field.length);
      this.#data = data === undefined ? value : `${data}\n${value}`;
      this.#dataBytes += bytes - field.length + (data === undefined ? 0 : 1);
      keepWithin(this.#limits, 'maxEventBytes', this.#dataBytes);
    }
    return undefined;
  }
}
