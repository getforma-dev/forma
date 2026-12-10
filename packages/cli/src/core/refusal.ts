// A refusal in both forms, for every door: the forma-refusal/1 JSON (CLI
// --json, MCP structuredContent) and the text (CLI stderr, MCP text). The text
// always carries the code, when there is one, and every next line (D40).

import { CODES, CliRefusal, type UsageError } from './codes.js';
import { cap, MESSAGE_CAP, stripUnsafe } from './render.js';

export function refusalJson(err: CliRefusal | UsageError): Record<string, unknown> {
  if (err instanceof CliRefusal) {
    return {
      schema: 'forma-refusal/1',
      ok: false,
      code: err.code,
      meaning: CODES[err.code].meaning,
      message: err.message,
      next: err.next,
      ...(err.detail ?? {}),
    };
  }
  return { schema: 'forma-refusal/1', ok: false, code: null, kind: 'usage', message: err.message, next: err.next };
}

export function refusalText(err: CliRefusal | UsageError): string {
  const head = err instanceof CliRefusal ? `forma: ${err.code} ${CODES[err.code].meaning}: ${err.message}` : `forma: ${err.message}`;
  // A refusal that carries text to place by hand (CLI-004 from forma add) prints it after its next lines.
  const snippet = err instanceof CliRefusal && typeof err.detail?.snippet === 'string' ? ['snippet:', err.detail.snippet] : [];
  return [head, ...err.next.map((line) => `next: ${line}`), ...snippet].join('\n');
}

/** An unexpected exception may quote tool or project text: stripped and capped. */
export function failureMessage(err: unknown): string {
  return cap(stripUnsafe(err instanceof Error ? err.message : String(err)), MESSAGE_CAP);
}

export function failureJson(message: string): Record<string, unknown> {
  return { schema: 'forma-refusal/1', ok: false, code: null, kind: 'failure', message, next: [] };
}
