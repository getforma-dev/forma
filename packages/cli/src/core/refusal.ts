// A refusal in both forms, for every door: the forma-refusal/1 JSON (CLI
// --json, MCP structuredContent) and the text (CLI stderr, MCP text). The text
// always carries the code, when there is one, and every next line (D40).
// Every message is stripped and capped here (no escape, control character or
// line break reaches a door, and none passes 300 characters), so only the
// next lines below the head start with `next:`.

import { CODES, CliRefusal, StoppedError, type UsageError } from './codes.js';
import { ANSWER_CAP, cap, MESSAGE_CAP, quote, stripKeepSpaces, stripUnsafe, stripUnsafeLine } from './render.js';

/** Detail keys whose value names a location: stripped, never cut (BB-219, BB-220). */
const PATH_KEYS: ReadonlySet<string> = new Set(['dir']);

/**
 * A refusal's detail as the JSON carries it (BB-048): every string in it, at
 * any depth, is stripped, since a detail may hold a path or other project text
 * (CLI-003's `dir`), and capped like a message, except a path (PATH_KEYS): a
 * cut path names a folder that does not exist. Numbers and booleans pass.
 * Rendering here, where the JSON is built, covers any detail added later.
 * Stripped, never folded or trimmed: a folded `dir` for an app under `my  app`
 * named a folder that does not exist, and a folded ' 3.2.0' read as 3.2.0.
 */
function renderDetail(value: unknown, key?: string): unknown {
  if (typeof value === 'string') {
    const stripped = stripKeepSpaces(value);
    return key !== undefined && PATH_KEYS.has(key) ? stripped : cap(stripped, MESSAGE_CAP);
  }
  if (Array.isArray(value)) return value.map((inner) => renderDetail(inner));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, renderDetail(inner, name)]));
  }
  return value;
}

/** Most characters of a snippet, as JSON holds it: the answer's cap, less room for the rest of the refusal. */
const SNIPPET_CAP = ANSWER_CAP - 3000;

/**
 * The text a refusal gives to place by hand (CLI-004 from forma add), its
 * lines kept and each stripped; null when it carries none. It is the
 * generator's own text, made of constants and validated names. One too long
 * for an answer (§10) is cut at a line, and says so, unless `whole`: the
 * shell's text form, which has no reason to cut what is to be placed whole.
 */
function snippetOf(err: CliRefusal | StoppedError | UsageError, whole = false): { text: string; cut: boolean } | null {
  const text = err instanceof CliRefusal ? err.detail?.snippet : undefined;
  if (typeof text !== 'string') return null;
  const lines = text.split('\n').map(stripUnsafeLine);
  if (whole) return { text: lines.join('\n'), cut: false };
  const total = lines.length;
  const size = (shown: readonly string[]) => JSON.stringify(shown.join('\n')).length;
  if (size(lines) > SNIPPET_CAP) {
    // A cut one's own next line takes its room.
    const room = SNIPPET_CAP - JSON.stringify(cutNext(err)).length;
    while (lines.length > 1 && size(lines) > room) lines.pop();
  }
  const cut = lines.length < total;
  if (cut) lines.push(`(the snippet is cut to ${lines.length} of its ${total} lines)`);
  return { text: cap(lines.join('\n'), ANSWER_CAP), cut };
}

/** The next line in place of a refusal's own, where its snippet is cut: part of a page is no page to place. */
const SNIPPET_CUT = 'Run the same forma add command in a shell, without --json: it prints the whole snippet, to place by hand';

function cutNext(err: CliRefusal | StoppedError | UsageError): string[] {
  return (err instanceof CliRefusal ? err.cutNext : undefined) ?? [SNIPPET_CUT];
}

export function refusalJson(err: CliRefusal | StoppedError | UsageError): Record<string, unknown> {
  if (err instanceof CliRefusal) {
    const snippet = snippetOf(err);
    const json: Record<string, unknown> = {
      schema: 'forma-refusal/1',
      ok: false,
      code: err.code,
      meaning: CODES[err.code].meaning,
      message: refusalMessage(err),
      next: snippet?.cut ? cutNext(err) : err.next,
    };
    // A detail adds fields; it never replaces one of the refusal's own.
    for (const [key, value] of Object.entries(err.detail ?? {})) {
      if (!Object.hasOwn(json, key)) json[key] = key === 'snippet' && snippet !== null ? snippet.text : renderDetail(value, key);
    }
    return json;
  }
  return { schema: 'forma-refusal/1', ok: false, code: null, kind: err instanceof StoppedError ? 'stopped' : 'usage', message: usageMessage(err), next: err.next };
}

/**
 * A refusal's message may name project or environment text (a version, a
 * path): the sites quote it, and it is stripped and capped here, so no door
 * prints a refusal past the message cap (BB-043, plan §10 "Untrusted output").
 */
function refusalMessage(err: CliRefusal): string {
  return cap(oneLine(err.message), MESSAGE_CAP);
}

/**
 * A message as one line: escapes and invisible characters stripped, a line
 * break as a space. Runs of spaces are kept (BB-049): a value a site echoes
 * exactly (quoteExact: a padded cursor, a path with two spaces) must reach
 * the door as the site quoted it, or the sentence is no longer true.
 */
function oneLine(message: string): string {
  return stripKeepSpaces(message).trim();
}

/**
 * A usage refusal's message echoes what the caller passed (argv, a tool
 * argument): the parse sites quote it, and it is stripped and capped again
 * here, so no door prints it raw (plan §10 "Untrusted output").
 */
function usageMessage(err: StoppedError | UsageError): string {
  return cap(oneLine(err.message), MESSAGE_CAP);
}

/** The text form of a refusal. `whole`, as the shell prints it, never cuts a snippet. */
export function refusalText(err: CliRefusal | StoppedError | UsageError, whole = false): string {
  const head =
    err instanceof CliRefusal ? `forma: ${err.code} ${CODES[err.code].meaning}: ${refusalMessage(err)}` : `forma: ${usageMessage(err)}`;
  const snippet = snippetOf(err, whole);
  const next = snippet?.cut ? cutNext(err) : err.next;
  return [head, ...next.map((line) => `next: ${line}`), ...(snippet === null ? [] : ['snippet:', snippet.text])].join('\n');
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

/**
 * The text form of an unexpected exception, for both doors. The message is
 * another library's (Node, the compiler, the SDK) and may hold a path or
 * project text: one quoted string, `$` and the backtick escaped (BB-046).
 */
export function failureText(message: string): string {
  return `forma: internal error: ${quote(message)}`;
}

export function failureJson(message: string): Record<string, unknown> {
  return { schema: 'forma-refusal/1', ok: false, code: null, kind: 'failure', message, next: [] };
}
