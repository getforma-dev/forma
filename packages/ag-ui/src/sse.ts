import { LimitError, type Limits } from './limits.js';

const LF = 10;
const CR = 13;

/**
 * Turns the bytes of an event stream into the `data` of each event, by the WHATWG rules: a line ends with
 * LF, CR or CRLF; the `data` lines of one event join with LF; comments and every other field are ignored.
 *
 * It frames bytes, not text, so a character split between two chunks needs no care and the caps are exact.
 */
export class SseDecoder {
  private readonly text = new TextDecoder('utf-8', { ignoreBOM: true });
  private line = '';
  private lineBytes = 0;
  private data: string[] = [];
  private dataBytes = 0;
  private first = true;
  private afterCr = false;

  constructor(private readonly limits: Pick<Limits, 'maxLineBytes' | 'maxEventBytes' | 'maxBufferedBytes'>) {}

  /** Whether an event has begun and not ended. When the stream stops here, what was cut off is unknown. */
  get pending(): boolean {
    return this.data.length > 0 || (this.lineBytes > 0 && !this.line.startsWith(':'));
  }

  /** The data of each event this chunk completes, one by one. Throws `LimitError` at the byte that passes a cap. */
  *push(chunk: Uint8Array): Generator<string> {
    let start = 0;
    for (let index = 0; index < chunk.length; index++) {
      const byte = chunk[index];
      if (byte !== LF && byte !== CR) {
        this.afterCr = false;
        continue;
      }
      // The LF of a CRLF, which may come in the next chunk, ends nothing: the CR did.
      if (byte === LF && this.afterCr) start = index + 1;
      else {
        this.append(chunk.subarray(start, index), false);
        start = index + 1;
        const event = this.endLine();
        if (event !== undefined) yield event;
      }
      this.afterCr = byte === CR;
    }
    if (start < chunk.length) this.append(chunk.subarray(start), true);
  }

  private append(bytes: Uint8Array, more: boolean): void {
    const { maxLineBytes, maxBufferedBytes } = this.limits;
    this.lineBytes += bytes.length;
    if (this.lineBytes > maxLineBytes) throw new LimitError('maxLineBytes', maxLineBytes);
    // Only what is held: how much comes in one chunk is the browser's choice, not the sender's.
    if (this.lineBytes + this.dataBytes > maxBufferedBytes) throw new LimitError('maxBufferedBytes', maxBufferedBytes);
    this.line += this.text.decode(bytes, { stream: more });
  }

  /** Reads the finished line. Gives the event's data when the line is the blank one that ends an event. */
  private endLine(): string | undefined {
    const { maxEventBytes } = this.limits;
    let { line, lineBytes } = this;
    this.line = '';
    this.lineBytes = 0;
    if (this.first && line.startsWith('\uFEFF')) {
      line = line.slice(1);
      lineBytes -= 3;
    }
    this.first = false;
    if (line === '') {
      const event = this.data.length > 0 ? this.data.join('\n') : undefined;
      this.data = [];
      this.dataBytes = 0;
      return event;
    }
    // A field without a colon has an empty value, and one space after the colon is not part of the value.
    const field = /^data(?:$|: ?)/.exec(line)?.[0];
    if (field === undefined) return undefined;
    this.dataBytes += lineBytes - field.length + (this.data.length > 0 ? 1 : 0);
    if (this.dataBytes > maxEventBytes) throw new LimitError('maxEventBytes', maxEventBytes);
    this.data.push(line.slice(field.length));
    return undefined;
  }
}
