// A refusal in both forms, for every door: the forma-refusal/1 JSON (CLI
// --json, MCP structuredContent) and the text (CLI stderr, MCP text). The text
// always carries the code, when there is one, and every next line (D40).
// Every message is stripped here (no escape, control character or line break
// reaches a door), so only the next lines below the head start with `next:`.

import { CODES, CliRefusal, type UsageError } from './codes.js';
import { cap, MESSAGE_CAP, stripUnsafe } from './render.js';

export function refusalJson(err: CliRefusal | UsageError): Record<string, unknown> {
  if (err instanceof CliRefusal) {
    return {
      schema: 'forma-refusal/1',
      ok: false,
      code: err.code,
      meaning: CODES[err.code].meaning,
      message: stripUnsafe(err.message),
      next: err.next,
      ...(err.detail ?? {}),
    };
  }
  return { schema: 'forma-refusal/1', ok: false, code: null, kind: 'usage', message: usageMessage(err), next: err.next };
}

/**
 * A usage refusal's message echoes what the caller passed (argv, a tool
 * argument): the parse sites quote it, and it is stripped and capped again
 * here, so no door prints it raw (plan §10 "Untrusted output").
 */
function usageMessage(err: UsageError): string {
  return cap(stripUnsafe(err.message), MESSAGE_CAP);
}

export function refusalText(err: CliRefusal | UsageError): string {
  const head =
    err instanceof CliRefusal ? `forma: ${err.code} ${CODES[err.code].meaning}: ${stripUnsafe(err.message)}` : `forma: ${usageMessage(err)}`;
  return [head, ...err.next.map((line) => `next: ${line}`)].join('\n');
}

/** The last segment of a path, whichever separator it uses. */
function baseName(file: string): string {
  return file.split(/[\\/]/).filter(Boolean).pop() ?? '';
}

/**
 * An unexpected exception may quote tool or project text: stripped and capped.
 * Node's file-system errors carry the absolute path they failed on (`path`,
 * and `dest` for a rename or a link) in their text; no door prints it, so the
 * path is shown by its last segment only (BB-037's class guard: this is the
 * one line every uncoded failure leaves through).
 */
export function failureMessage(err: unknown): string {
  let text = err instanceof Error ? err.message : String(err);
  if (err instanceof Error) {
    const { path: file, dest } = err as NodeJS.ErrnoException & { dest?: unknown };
    for (const p of [file, dest]) {
      if (typeof p === 'string' && p !== '' && p !== baseName(p)) text = text.split(p).join(baseName(p));
    }
  }
  return cap(stripUnsafe(text), MESSAGE_CAP);
}

export function failureJson(message: string): Record<string, unknown> {
  return { schema: 'forma-refusal/1', ok: false, code: null, kind: 'failure', message, next: [] };
}
