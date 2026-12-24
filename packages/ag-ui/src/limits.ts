import { ReaderError } from './failure.js';

/**
 * The caps of the reader. Each default is a row of docs/design/agent-ui/SECURITY.md, section 6.
 * An application may change a number. It cannot remove a cap.
 */
export interface Limits {
  /** Bytes in one line of the stream. */
  maxLineBytes: number;
  /** Bytes in one event: its `data` lines, joined. */
  maxEventBytes: number;
  /** Bytes held for an event that is not complete: its `data` so far and the line being read. */
  maxBufferedBytes: number;
  /** Bytes in one response, comments included, across every run it carries. */
  maxResponseBytes: number;
  /** Events in one response, across every run it carries. */
  maxResponseEvents: number;
  /** How long the server may send nothing, not even a comment. */
  idleTimeoutMs: number;
  /** How long one response may take. */
  responseTimeoutMs: number;
  /** Operations in one JSON Patch. */
  maxPatchOperations: number;
  /** JSON values in a document while a patch is applied to it. The operations of one patch may copy, move and compare ten times as many. */
  maxPatchedValues: number;
  /** Keys in the metadata that events gather on one message or tool call. */
  maxMetadataKeys: number;
  /** How deep objects and arrays may nest: in an event, in a patched document and in a request. */
  maxJsonDepth: number;
  /** Warnings the store keeps for one request. */
  maxDiagnostics: number;
}

const DEFAULTS: Limits = {
  maxLineBytes: 1_048_576,
  maxEventBytes: 1_048_576,
  maxBufferedBytes: 2_097_152,
  maxResponseBytes: 16_777_216,
  maxResponseEvents: 10_000,
  idleTimeoutMs: 30_000,
  responseTimeoutMs: 300_000,
  maxPatchOperations: 1_000,
  maxPatchedValues: 100_000,
  maxMetadataKeys: 1_000,
  maxJsonDepth: 64,
  maxDiagnostics: 100,
};

/** The largest delay a timer takes. A larger one fires at once. */
const LONGEST_TIMER = 2 ** 31 - 2;

/** A cap was passed. The run ends with a failure that names it. */
export class LimitError extends ReaderError {
  constructor(limit: keyof Limits, value: number, kind: 'limit' | 'timeout' = 'limit') {
    super({ kind, message: `over ${limit} (${value})`, limit });
  }
}

/** Throws once `value` is over the cap of that name. */
export function keepWithin<Name extends keyof Limits>(limits: Pick<Limits, Name>, name: Name, value: number): void {
  if (value > limits[name]) throw new LimitError(name, limits[name]);
}

/** The defaults with the application's numbers. Throws on one that would remove its cap. */
export function resolveLimits(changes?: Partial<Limits>): Limits {
  const limits = { ...DEFAULTS, ...changes };
  for (const name of Object.keys(DEFAULTS) as (keyof Limits)[]) {
    const value = limits[name];
    if (!Number.isSafeInteger(value) || value < 1 || (name.endsWith('Ms') && value > LONGEST_TIMER)) {
      throw new RangeError(`limits.${name} must be a positive whole number`);
    }
  }
  return limits;
}

/** Whether objects and arrays nest more than `levels` deep in `value`. It looks no deeper than that. */
export function nestsDeeper(value: unknown, levels: number): boolean {
  return typeof value === 'object' && value !== null
    && (levels < 1 || Object.values(value).some(item => nestsDeeper(item, levels - 1)));
}
