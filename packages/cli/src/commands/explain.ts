// `forma explain CODE`: why a diagnostic fires, how to fix it, and the compiler's
// own fail/pass pair for it, from the version-matched knowledge bundle (plan §5,
// §6, step 1.6), or its documented example (the FORMA_E_* runtime codes,
// FORMA-388, D52). Every answer, JSON or text, is at most 1,500 characters: the
// excerpts give way first, down to two lines a side, then the related codes,
// then the rest of the excerpts. The line that the fail fixture marks with
// `expect: CODE` is kept (BB-136). A documented example gives way on whole
// lines, down to its first line, then after the related codes down to none; a
// cut example ends with a pointer to the whole one in the docs. A code the
// bundle does not know refuses with the nearest known code as the next line.
//
// The excerpts are the lines of the fail file that the pass file does not have,
// and the other way round, so they show the fault and its fix. `doc` points at the
// bundled section that documents the code, at most 60 lines, or else at the
// code's own entry in diagnostics.json (step 3.1).
//
// The CLI's own codes are explained from the tables that ship with it, not
// from the tag-sourced bundle (D50): CLI-001 to CLI-019 and CLI-021 from codes.ts (meaning,
// exit status, next line), CHECK-101 to CHECK-103 from the lint catalogue,
// VERIFY-001 to VERIFY-005 from verify's catalogue, FORMA_E_CATALOG_* from
// forma catalog's. Their doc pointer is the
// explain entry itself (`forma explain <code>`, no file). A TypeScript code
// (TS2322) stays unknown: TypeScript owns it, and the next line says so.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CODES, EXIT, UsageError, type CliCode } from '../core/codes.js';
import { CATALOG_CATALOGUE } from '../core/catalog-codes.js';
import { CLI_CATALOGUE } from '../core/compiler.js';
import type { CommandSpec } from '../core/commands.js';
import { type DocPointer, docPointer } from '../core/docs.js';
import { type Bundle, type DiagnosticRow, filesUnder, knowledgeVersionFor, loadBundle } from '../core/knowledge.js';
import { LINT_CATALOGUE } from '../core/lint.js';
import { type CatalogueEntry, cap, showInvisible, toJson } from '../core/render.js';
import { TS_CODE } from '../core/types.js';
import { VERIFY_CATALOGUE } from '../core/verify-codes.js';

/** The most characters an answer may take, as JSON and as text (plan §5). */
export const EXPLAIN_MAX_CHARS = 1500;
const MAX_LINE = 100;
const MIN_CLIP = 24;
const MAX_RELATED = 4;

export interface ExampleSide {
  /** The file the excerpt is from, relative to the @getforma/cli package (`knowledge/3.2.0/pairs/BUILD-601/fail/app.tsx`). */
  path: string;
  /** Every file of the side's directory, relative to it; the directory is a whole compiler input. */
  files: string[];
  excerpt: string;
}

export interface ExplainData {
  /** First, as in every answer a door sends (D40): explaining a code finishes nothing. */
  done: false;
  /** No next step of its own: fix the finding, then check again. */
  next: string[];
  schema: 'forma-explain/1';
  /** The Forma version the knowledge comes from. */
  forma_version: string;
  /**
   * The knowledge bundle, relative to the @getforma/cli package (`knowledge/3.2.0`).
   * Relative, so the answer and its size do not depend on where the CLI is installed.
   */
  knowledge: string;
  code: string;
  family: string;
  title: string;
  why: string;
  fix: string;
  /** null when the code has no fail/pass pair yet. */
  examples: { fail: ExampleSide; pass: ExampleSide } | null;
  /**
   * The documented example, as plain text lines; null when the code has none.
   * When it does not fit, the whole lines that fit and then a last line
   * `… the whole example: <docs URL>`.
   */
  example: string | null;
  /** The bundled section that documents the code (at most 60 lines), or its diagnostics.json entry. */
  doc: DocPointer | null;
  related: string[];
}

/** The doc pointer of a code the CLI itself defines: this explain entry. */
export interface OwnDocPointer {
  see: string;
  path: null;
  lines: null;
}

/** The answer for a code the CLI defines: forma-explain/1, its doc the explain entry itself, with no file (D50). */
export type OwnExplainData = Omit<ExplainData, 'doc'> & { doc: OwnDocPointer };

/** Any forma-explain/1 answer. */
export type ExplainAnswer = ExplainData | OwnExplainData;

/**
 * A rustc error code: E and four digits (BB-086). forma verify puts it first
 * in a VERIFY-002 message (core/cargo.ts), so a reader passes it to forma
 * explain. Like a TypeScript code it is foreign: no entry here, and its
 * refusal's next line is the compiler's own explain. Only this shape: npm's
 * error words (EUSAGE, E404) and every other unknown word keep the
 * nearest-code rule.
 */
export const RUSTC_CODE = /^E\d{4}$/;

/** The next line of a TypeScript code's refusal (D50). */
export const TS_CODE_NEXT = 'TypeScript codes come from TypeScript: fix the file:line that forma check reported';

const EXIT_WORDS: Record<2 | 3, string> = {
  2: 'exit 2: the request was refused',
  3: 'exit 3: the environment is wrong (versions, install, permissions, timeouts, network, a running verify, a killed build step)',
};

/** What to change for the CLI codes whose refusal has no next line to run. */
const CLI_FIX: Partial<Record<CliCode, string>> = {
  // BB-080: what clears forma agents' CLI-004, then forma add's, whose the catalogue next line is too.
  'CLI-004':
    'In AGENTS.md, keep one BEGIN:forma-agent-rules line with one END:forma-agent-rules line below it, or remove all marker lines. Re-run forma agents. For forma add, place each printed snippet where indicated. If the refusal has no snippet, follow its next line before retrying.',
  // BB-081.
  'CLI-017':
    'Look at the path the refusal names (ls -ld). A link: replace it with a plain file or folder of the app\'s own. A directory where forma writes a file, or a file where it needs a folder: move or remove it. Then re-run the command.',
  // BB-275: gen/page.ts and gen/island.ts print one of these two.
  'CLI-012':
    'Follow the refusal\'s message and its next line. For a page that the browser renders: forma docs recipes/browser-page. For a router layout: forma docs recipes/add-layout.',
  'CLI-002': 'Pass a path inside the app root: no .. out of it, and no link or junction that points out of it.',
  // #317: the default next line alone sends a TypeScript-only app to an admin/ it does not have.
  'CLI-015':
    'forma mcp serves only a Forma Stack app: install @getforma/cli in its admin/ and launch that copy from the app root. For a TypeScript-only app, run npx --offline --no-install @getforma/cli check in your shell in its folder instead.',
  'CLI-005': 'Unset FORMA_CLI_NO_EXEC, or call the tool from a forma mcp started without --docs-only; the refusal names the shell line to run instead.',
  'CLI-019': 'Check who owns the named file or folder and its mode (ls -ld), give your user read or write permission there, or run the command in a folder you can write to; then re-run it.',
};

/** Why, for the CLI codes whose meaning alone does not say what happened. */
const CLI_WHY: Partial<Record<CliCode, string>> = {
  // BB-080: forma agents and, from 3.2.3, forma add refuse with CLI-004.
  'CLI-004':
    'forma agents found extra, missing or reversed block markers in AGENTS.md. forma add could not locate a required edit in src/main.rs, admin/build.ts or the page source. The refusal names the marker fault, missing or duplicate anchor, or unsupported file shape. All files retain their original contents.',
  'CLI-012':
    'forma add writes a page that Rust renders, or an island in one. It puts no page inside a native router\'s layout, edits no such layout, and adds nothing to a page that the browser renders: each takes choices that are yours, and a recipe gives the steps.',
  'CLI-018':
    'forma new makes the app\'s folder, and forma add page a folder for the page under admin/src/. One of that name is there already, and was left as it was.',
  // BB-081: the code's meaning names the link faults; forma agents, forma new and forma verify use it for two more.
  'CLI-017':
    'forma writes a file of its own (AGENTS.md, CLAUDE.md, a client config, a skill copy, verify\'s files under target/forma-cli/) only as a plain file in plain folders. It refuses when the target or a folder on the way is a symlink, or the target has more than one hard link: a write there could change a file outside the app. The same code refuses a target that is a directory or another thing that is not a regular file, and a file where a folder is needed. Nothing was written; the refusal names the path and which of these it found.',
  // D61 as D62(c) widened it: reads as well as writes.
  'CLI-019':
    'The system refused forma a file or folder it works on (EACCES, EPERM, or EROFS on a read-only file system). Writes: forma new could not create the app folder, forma agents could not write AGENTS.md or a client config, forma verify could not make target/forma-cli/. Reads: a file forma agents merges, such as an AGENTS.md without read permission, or the log forma check --log was given (the file, or a folder on its path). Nothing was half-written; the refusal names the file or folder.',
  // D65(b).
  'CLI-021':
    'forma agents adds its lines to AGENTS.md and CLAUDE.md byte for byte, and only to UTF-8 text it can read whole. The named file starts with a UTF-16 or UTF-32 byte order mark, holds NUL bytes, or is larger than forma reads (4 MiB). A line added there would leave a file valid in no encoding, or cut it short, so nothing was written to any file. A file over the read cap is never read: forma agents refuses it with this code (AGENTS.md, CLAUDE.md, or a client config it would merge its entry into). forma agents --check refuses both, the file that is not UTF-8 text and the file over the read cap, with this code too: it names the first such file in the order it checks them, and calls no such file stale. forma add refuses a file it would edit the same way: one that is not UTF-8 text, or is over 1 MiB.',
};

const isCliCode = (code: string): code is CliCode => Object.hasOwn(CODES, code);

/**
 * The catalogue entry of a code the CLI defines (CLI, CHECK, VERIFY), with its
 * family and how the CLI reports it; null for any other code.
 */
export function ownCodeEntry(code: string): (CatalogueEntry & { family: string }) | null {
  if (isCliCode(code)) {
    const info = CODES[code];
    const richer = VERIFY_CATALOGUE[code];
    const why = `${richer?.why ?? CLI_WHY[code] ?? `${info.meaning}.`} A refusal with this code ends the command with ${EXIT_WORDS[info.exit]}.`;
    const fix = richer?.fix ?? CLI_FIX[code] ?? 'Follow the refusal\'s message and its next line.';
    return { family: 'CLI', title: info.meaning, why, fix: info.next === null ? fix : `${fix} The refusal's next line: ${info.next}` };
  }
  const lint = LINT_CATALOGUE[code];
  if (lint && code.startsWith('CHECK-')) {
    const how = code === 'CHECK-103'
      ? 'A syntax failure is an error (exit 2). For valid dynamic entries, forma check lists it as a note (exit 0, D45).'
      : code === 'CHECK-101' ? 'forma check lists it as an error (exit 2).' : 'forma check lists it as a note (exit 0, D45).';
    return { family: 'CHECK', title: lint.title, why: `${lint.why} ${how}`, fix: lint.fix };
  }
  // CHECK-001 (BB-054): the compiler layer's own code, in the catalogue check and verify print it from.
  const compiler = CLI_CATALOGUE[code];
  if (compiler && code.startsWith('CHECK-')) {
    return { family: 'CHECK', title: compiler.title, why: `${compiler.why} forma check lists it as an error (exit 2); a navigation group's client file that is not there is a note (exit 0).`, fix: compiler.fix };
  }
  const catalog = CATALOG_CATALOGUE[code];
  if (catalog) return { family: 'FORMA_E', title: catalog.title, why: `${catalog.why} forma catalog reports it as an error (exit 2).`, fix: catalog.fix };
  const verify = VERIFY_CATALOGUE[code];
  if (verify && code.startsWith('VERIFY-')) {
    return { family: 'VERIFY', title: verify.title, why: `${verify.why} forma verify reports it as an error finding (exit 2).`, fix: verify.fix };
  }
  return null;
}

/**
 * Every code the CLI defines and explains (D50): the four tables a CLI, CHECK
 * or VERIFY code can live in. The FORMA_E_CATALOG_* codes are not among them:
 * they are the framework's, and the bundle of a later version has them. tests/bugbash/bb-054.test.ts scans the source,
 * so a code named anywhere else fails there.
 */
export function ownCodes(): string[] {
  return [
    ...Object.keys(CODES),
    ...Object.keys(CLI_CATALOGUE).filter((c) => c.startsWith('CHECK-')),
    ...Object.keys(LINT_CATALOGUE),
    ...Object.keys(VERIFY_CATALOGUE).filter((c) => c.startsWith('VERIFY-')),
  ];
}

export function findingExplainDoc(code: string): { see: string } | null {
  return ownCodeEntry(code) ? { see: `forma explain ${code}` } : null;
}

/** The families of the CLI's own codes: an unknown code of one is nearest to an own code, not a bundle code. */
const OWN_FAMILY = /^(CLI|CHECK|VERIFY)-/;

const input = z
  .object({
    code: z.string().min(1).describe('A diagnostic code: BUILD-601, BIND-101, FORMA_E_HYDRATE_KEY'),
  })
  .strict();

const CODE_IN_TEXT = /\b(?:[A-Z]+-\d{3}|FORMA_E_[A-Z0-9_]+)\b/g;

function series(code: string): string {
  const m = /^([A-Z]+)-(\d)\d\d$/.exec(code);
  return m ? `${m[1]}-${m[2]}` : code.startsWith('FORMA_E_') ? 'FORMA_E' : code;
}

/** Codes the row names that the bundle knows, then its nearest neighbours in the same series. */
export function relatedCodes(row: DiagnosticRow, codes: readonly DiagnosticRow[]): string[] {
  const known = new Set(codes.map((c) => c.code));
  const out: string[] = [];
  const add = (code: string) => {
    if (code !== row.code && known.has(code) && !out.includes(code) && out.length < MAX_RELATED) out.push(code);
  };
  for (const m of `${row.title} ${row.why} ${row.fix}`.matchAll(CODE_IN_TEXT)) add(m[0]);
  const at = codes.findIndex((c) => c.code === row.code);
  const mine = series(row.code);
  const neighbours = codes
    .map((c, i) => ({ code: c.code, distance: Math.abs(i - at), i }))
    .filter((n) => n.i !== at && series(n.code) === mine)
    .sort((a, b) => a.distance - b.distance || a.i - b.i);
  for (const n of neighbours) add(n.code);
  return out;
}

/** The known code closest to `wanted`: longest shared prefix, then nearest number. */
export function nearestCode(wanted: string, codes: readonly string[]): string {
  const num = (c: string) => Number(/(\d+)$/.exec(c)?.[1] ?? Number.NaN);
  const shared = (c: string) => {
    let k = 0;
    while (k < c.length && k < wanted.length && c[k] === wanted[k]) k++;
    return k;
  };
  let best = codes[0];
  for (const c of codes) {
    const [s, t] = [shared(c), shared(best)];
    if (s > t) best = c;
    else if (s === t) {
      const [d, e] = [Math.abs(num(c) - num(wanted)), Math.abs(num(best) - num(wanted))];
      if (d < e) best = c;
    }
  }
  return best;
}

function lines(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trimEnd());
}

/**
 * The lines of `mine` that `other` lacks, dedented; the first lines
 * when none differ. A top-level line among them does not pin the dedent to 0:
 * the indented lines lose their smallest indent, so a `const` line and the JSX
 * lines after it line up.
 */
function differingLines(mine: string, other: string): string[] {
  const theirs = new Set(lines(other).map((l) => l.trim()));
  let picked = lines(mine).filter((l) => l.trim() !== '' && !theirs.has(l.trim()));
  if (picked.length === 0) picked = lines(mine).filter((l) => l.trim() !== '');
  const indentOf = (l: string) => /^\s*/.exec(l)![0].length;
  const indented = picked.map(indentOf).filter((n) => n > 0);
  const cut = indented.length ? Math.min(...indented) : 0;
  return picked.map((l) => l.slice(Math.min(cut, indentOf(l))));
}

/** differingLines, each clipped to MAX_LINE. */
export function excerptLines(mine: string, other: string): string[] {
  return differingLines(mine, other).map((l) => (l.length > MAX_LINE ? `${l.slice(0, MAX_LINE - 1)}…` : l));
}

interface Candidate {
  /** The side's directory, relative to the package (`knowledge/3.2.0/pairs/BUILD-601/fail`). */
  dir: string;
  file: string;
  files: string[];
  lines: string[];
  /** The excerpt line that shows the fault, which is kept (BB-136): the fail side's `expect: CODE` line, and the pass side's line in its place. */
  mark: number;
}

function pairCandidates(bundle: Bundle, code: string): { fail: Candidate; pass: Candidate } | null {
  const base = path.join(bundle.dir, 'pairs', code);
  const failDir = path.join(base, 'fail');
  const passDir = path.join(base, 'pass');
  const failFiles = filesUnder(failDir);
  const passFiles = filesUnder(passDir);
  if (failFiles.length === 0 || passFiles.length === 0) return null;
  const read = (dir: string, rel: string, has: string[]) => (has.includes(rel) ? readFileSync(path.join(dir, ...rel.split('/')), 'utf8') : null);
  // The file the pair is about: the first whose two sides differ.
  const names = [...new Set([...failFiles, ...passFiles])].sort();
  const main = names.find((rel) => read(failDir, rel, failFiles) !== read(passDir, rel, passFiles)) ?? failFiles[0];
  const failFile = failFiles.includes(main) ? main : failFiles[0];
  const passFile = passFiles.includes(main) ? main : passFiles[0];
  const failText = read(failDir, failFile, failFiles) ?? '';
  const passText = read(passDir, passFile, passFiles) ?? '';
  const mark = Math.max(0, differingLines(failText, passText).findIndex((l) => l.includes(`expect: ${code}`)));
  return {
    fail: { dir: `${bundle.rel}/pairs/${code}/fail`, file: failFile, files: failFiles, lines: excerptLines(failText, passText), mark },
    pass: { dir: `${bundle.rel}/pairs/${code}/pass`, file: passFile, files: passFiles, lines: excerptLines(passText, failText), mark },
  };
}

/** The side with `keep` excerpt lines, the one that shows the fault and those nearest to it, the last of them cut to `clip` characters. */
function side(c: Candidate, keep: number, clip = MAX_LINE): ExampleSide {
  const kept = [...c.lines];
  let mark = Math.min(c.mark, kept.length - 1);
  while (kept.length > keep) {
    if (mark > 0 && mark >= kept.length - 1 - mark) mark--, kept.shift();
    else kept.pop();
  }
  const last = kept.length - 1;
  if (last >= 0 && kept[last].length > clip) kept[last] = `${kept[last].slice(0, clip - 1)}…`;
  return { path: `${c.dir}/${c.file}`, files: c.files, excerpt: kept.join('\n') };
}

export function explainText(data: ExplainAnswer): string {
  const out = [`${data.code} (${data.family}): ${data.title}`, `why: ${data.why}`, `fix: ${data.fix}`];
  if (data.example !== null) out.push('example:', ...data.example.split('\n').map((l) => `  | ${l}`));
  else if (data.examples === null) out.push('example: none yet');
  if (data.examples !== null) {
    // Two sides cut to one text show no fault (BB-136): their paths do.
    const same = data.examples.fail.excerpt === data.examples.pass.excerpt;
    for (const [label, s] of [['fail', data.examples.fail], ['pass', data.examples.pass]] as const) {
      out.push(`${label}: ${s.path}`);
      if (s.excerpt && !same) out.push(...s.excerpt.split('\n').map((l) => `  | ${l}`));
    }
  }
  if (data.doc) out.push(data.doc.path === null ? `doc: ${data.doc.see}` : `doc: ${data.doc.see} (${data.doc.path}:${data.doc.lines[0]}-${data.doc.lines[1]})`);
  if (data.related.length) out.push(`related: ${data.related.join(' ')}`);
  out.push(`(Forma ${data.forma_version} knowledge; paths are in the @getforma/cli package)`);
  return out.join('\n');
}

const size = (data: ExplainAnswer) => Math.max(JSON.stringify(data).length, explainText(data).length);

/** The answer for a code the CLI defines (D50); null for any other code. */
export function explainOwnCode(bundle: Bundle, wanted: string): OwnExplainData | null {
  const code = wanted.trim().toUpperCase();
  const own = ownCodeEntry(code);
  if (!own) return null;
  const data: OwnExplainData = {
    done: false,
    next: [],
    schema: 'forma-explain/1',
    forma_version: bundle.version,
    knowledge: bundle.rel,
    code,
    family: own.family,
    title: own.title,
    why: own.why,
    fix: own.fix,
    examples: null,
    example: null,
    doc: { see: `forma explain ${code}`, path: null, lines: null },
    related: [],
  };
  if (size(data) > EXPLAIN_MAX_CHARS) throw new Error(`${code}: the answer is over ${EXPLAIN_MAX_CHARS} characters`);
  return data;
}

/**
 * The answer for `wanted` from `bundle`; throws UsageError for an unknown code
 * and for a foreign one (a TypeScript code, a rustc code). The CLI's own codes are explainOwnCode's.
 */
export function explainCode(bundle: Bundle, wanted: string): ExplainData {
  const code = wanted.trim().toUpperCase();
  if (TS_CODE.test(code)) {
    throw new UsageError(`${code} is a TypeScript code, not a Forma code: forma explain has no entry for it`, [TS_CODE_NEXT]);
  }
  const codes = bundle.diagnostics.codes;
  const row = codes.find((c) => c.code === code);
  if (!row) {
    // The code is the pattern's own match (E and four digits), so the next line holds nothing a caller chose.
    if (RUSTC_CODE.test(code)) {
      throw new UsageError(`${code} is a rustc code, not a Forma code: forma explain has no entry for it`, [`rustc --explain ${code}`]);
    }
    // The code as it was looked up (trimmed), with what a reader cannot see
    // named (BB-049): JSON escapes C0 but keeps bidi, zero-width and tag
    // characters, and a stripped echo called BUILD-610 with a zero-width
    // space an unknown code "BUILD-610".
    const shown = toJson(cap(showInvisible(wanted.trim()), 40));
    // BB-054: CHECK-002 is nearest to CHECK-001, which the bundle does not hold, not to BUILD-101.
    const family = OWN_FAMILY.exec(code)?.[0];
    const known = family === undefined ? [...codes.map((c) => c.code), ...Object.keys(CATALOG_CATALOGUE)] : ownCodes().filter((c) => c.startsWith(family));
    throw new UsageError(`unknown code ${shown} in the Forma ${bundle.version} diagnostics`, [`forma explain ${nearestCode(code, known)}`]);
  }
  const pair = pairCandidates(bundle, row.code);
  const data: ExplainData = {
    done: false,
    next: [],
    schema: 'forma-explain/1',
    forma_version: bundle.version,
    knowledge: bundle.rel,
    code: row.code,
    family: row.family,
    title: row.title,
    why: row.why,
    fix: row.fix,
    examples: null,
    example: row.example ?? null,
    doc: docPointer(bundle, row.code),
    related: relatedCodes(row, codes),
  };
  if (pair) {
    // Give way one excerpt line at a time, from the longer side, down to two
    // lines a side (the fault is seldom in one); then the related codes; then
    // down to one line a side; then shorten those two lines.
    let [keepFail, keepPass] = [pair.fail.lines.length, pair.pass.lines.length];
    let clip = MAX_LINE;
    const fill = () => (data.examples = { fail: side(pair.fail, keepFail, clip), pass: side(pair.pass, keepPass, clip) });
    fill();
    const shrinkTo = (least: number) => {
      while (size(data) > EXPLAIN_MAX_CHARS && keepFail + keepPass > 2 * least) {
        if (keepFail >= keepPass) keepFail--;
        else keepPass--;
        fill();
      }
    };
    shrinkTo(2);
    while (size(data) > EXPLAIN_MAX_CHARS && data.related.length) data.related.pop();
    shrinkTo(1);
    while (size(data) > EXPLAIN_MAX_CHARS && clip > MIN_CLIP) {
      clip -= 4;
      fill();
    }
  }
  const documented = row.example ? row.example.split('\n') : [];
  let keepLines = documented.length;
  const cut = () => (data.example = keepLines >= documented.length ? row.example! : [...documented.slice(0, keepLines), `… the whole example: ${row.docs_url}`].join('\n'));
  while (size(data) > EXPLAIN_MAX_CHARS && keepLines > 1) {
    keepLines--;
    cut();
  }
  while (size(data) > EXPLAIN_MAX_CHARS && data.related.length) data.related.pop();
  while (size(data) > EXPLAIN_MAX_CHARS && keepLines > 0) {
    keepLines--;
    cut();
  }
  if (size(data) > EXPLAIN_MAX_CHARS) {
    throw new Error(`${row.code}: the answer is over ${EXPLAIN_MAX_CHARS} characters even with one clipped excerpt line a side and no example lines`);
  }
  return data;
}

export const explainCommand: CommandSpec<typeof input, ExplainAnswer> = {
  name: 'explain',
  summary: 'Explain a diagnostic code: why, fix, and a fail/pass example from this Forma version',
  mcpTool: 'explain',
  // Reads the bundled knowledge only: forma mcp --docs-only serves it.
  knowledgeOnly: true,
  positional: 'code',
  input,
  caps: { writes: false, execs: false },
  run(args, ctx) {
    const code = args.code.trim().toUpperCase();
    const version = ownCodeEntry(code) !== null ? ctx.cliVersion : knowledgeVersionFor(ctx.cwd, ctx.cliVersion);
    const bundle = loadBundle(version);
    return { exit: EXIT.ok, data: explainOwnCode(bundle, code) ?? explainCode(bundle, args.code) };
  },
  text: explainText,
};
