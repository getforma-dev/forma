// What forma add reads of the app before it plans an edit: each file whole,
// as UTF-8 text under a cap, through no link (safe-write.ts). It is written
// back, so a file that cannot be read that way is refused, not guessed at.

import { isUtf8 } from 'node:buffer';
import { parse } from '@babel/parser';
import { CliRefusal } from '../core/codes.js';
import type { BuildConfig } from '../core/entries.js';
import { blankRust } from '../core/rust-scan.js';
import { readSafeBytes, TOO_LARGE } from '../core/safe-write.js';
import { projectText } from '../core/render.js';
import type { RustSource, Source } from './anchors.js';

/** The most of one file that forma add reads: what forma's own readers of build.ts and main.rs take. */
export const SOURCE_CAP = 1024 * 1024;

/** A file's text without its byte order mark, and the mark ('' when it has none): editedFile writes both back (BB-261). */
export interface SourceText {
  mark: string;
  text: string;
}

const MARK = '\uFEFF';

/**
 * The text of `rel` under `root`, its byte order mark apart; null when it is not there. CLI-017 on a
 * link, CLI-019 where it may not be read, CLI-021 when it is not UTF-8 text
 * or is over SOURCE_CAP.
 */
export function readSource(root: string, rel: string): SourceText | null {
  const bytes = readSafeBytes(root, rel, SOURCE_CAP);
  if (bytes === null) return null;
  const fault = bytes === TOO_LARGE ? 'larger than 1 MiB' : !isUtf8(bytes) || bytes.includes(0) ? 'not UTF-8 text' : null;
  if (bytes === TOO_LARGE || fault !== null) {
    const shown = projectText(rel);
    throw new CliRefusal('CLI-021', `${shown} is ${fault}, so forma adds nothing to it and wrote nothing`, [`Save ${shown} as UTF-8 text under 1 MiB, then re-run`]);
  }
  const text = bytes.toString('utf8');
  return text.startsWith(MARK) ? { mark: MARK, text: text.slice(MARK.length) } : { mark: '', text };
}

/** Whether a text uses CRLF line endings (most of its line breaks are CRLF). */
export function isCrlf(text: string): boolean {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  return crlf > 0 && crlf * 2 >= (text.match(/\n/g)?.length ?? 0);
}

/** A TypeScript source with its comments turned to spaces; as it is when it does not parse. */
function blankTs(text: string): string {
  let out = '';
  let at = 0;
  try {
    for (const c of parse(text, { sourceType: 'module', plugins: ['typescript', 'jsx'], errorRecovery: true }).comments ?? []) {
      out += text.slice(at, c.start ?? at) + text.slice(c.start ?? at, c.end ?? at).replace(/[^\r\n]/g, ' ');
      at = c.end ?? at;
    }
  } catch {
    // The caller refuses a build.ts that does not parse.
  }
  return out + text.slice(at);
}

const linesOf = (text: string) => text.replace(/\n$/, '').split('\n');

export function rustSource(text: string): RustSource {
  const lines = linesOf(text);
  // A mark before each line goes where a comment or a string holds the line's start.
  const marked = blankRust(lines.map((line) => `;${line}`).join('\n')).split('\n');
  return { lines, code: linesOf(blankRust(text)), inside: marked.map((line) => !line.startsWith(';')) };
}

export function tsSource(text: string): Source {
  return { lines: linesOf(text), code: linesOf(blankTs(text)) };
}

/** Refuses a build.ts that does not parse: no line of it can be trusted as a place. */
export function refuseUnparsed(config: BuildConfig): void {
  const at = config.parseError;
  if (!at) return;
  throw new CliRefusal('CLI-004', `admin/build.ts does not parse at ${at.line}:${at.column}; forma found no place for its lines and wrote nothing`, ['Fix admin/build.ts, then run the command again']);
}
