#!/usr/bin/env node
// FORMA-372 (K.2, framework change F7): one diagnostics JSON for every code an
// agent can hit, from one source per family:
//
//   BUILD-*    the compiler's catalogue, packages/compiler/src/diagnostics.ts,
//              parsed (never imported) at the requested ref;
//   BIND-*, LOAD-*, MANIFEST-*, RENDER-*, HEAD-*, FRAME-*
//              docs/diagnostics-rust.json, hand-authored and committed; at an
//              each ref only includes codes its Rust source emits. Retired text
//              stays available for refs that predate the retirement;
//   FORMA_E_*  docs/DIAGNOSTICS.md (its `### FORMA_E_X` sections and FORMA_E_*
//              table rows), read from the working tree; at any ref only the
//              codes named in packages/*/src at that ref are kept (FORMA-388,
//              decision D49: presence from the ref, text from today's docs).
//
// Usage: node scripts/diagnostics-json.mjs [--ref <git ref>] [--out <file>] [--check]
//
// Without --ref the working tree is read. Without --out and --check the JSON
// goes to stdout. --check validates the result (schema, unique codes and
// anchors, non-empty title, why and fix) and exits 1 on any problem; with
// --out the file is still written. The output is not committed: consumers (the
// CLI's `explain`, the site's diagnostics page) run this script or vendor its
// output together with its source_ref and source_sha.
//
// Verified by: scripts/diagnostics-json.test.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SCHEMA = 'forma-diagnostics/1';
export const RUST_SCHEMA = 'forma-diagnostics-rust/1';
export const CATALOGUE_PATH = 'packages/compiler/src/diagnostics.ts';
export const RUNTIME_DOC_PATH = 'docs/DIAGNOSTICS.md';
export const RUST_JSON_PATH = 'docs/diagnostics-rust.json';
const VERSION_PATH = 'packages/compiler/package.json';
const RUST_SOURCE = /^crates\/[^/]+\/src\/.+\.rs$/;
// Runtime sources: script files under packages/<package>/src, except tests.
const RUNTIME_SOURCE = /^packages\/[^/]+\/src\/.+\.(?:[cm]?[jt]sx?)$/;
const RUNTIME_TEST = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;
// A whole code: never a prefix such as `FORMA_E_GRANT_*` or `FORMA_E_RAW_${…}`.
const RUNTIME_LITERAL = /\bFORMA_E_[A-Z0-9]+(?:_[A-Z0-9]+)*\b/g;
const RUST_CODE = /^([A-Z]+)-(\d{3})(?= |$)/;
const RUNTIME_CODE = /^FORMA_E_[A-Z0-9_]+$/;
const KEYS = ['code', 'family', 'title', 'why', 'fix', 'example', 'strict', 'anchor', 'docs_url'];

// ---------------------------------------------------------------------------
// Sources: the working tree, or a git ref read with `git show`
// ---------------------------------------------------------------------------

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** A reader over the working tree (`ref` undefined) or one commit. */
export function openSource(root = ROOT, ref) {
  if (ref === undefined) {
    const walk = (dir) => readdirSync(join(root, dir)).flatMap((name) => {
      const path = `${dir}/${name}`;
      return statSync(join(root, path)).isDirectory() ? walk(path) : [path];
    });
    return {
      ref: 'working-tree',
      sha: git(root, ['rev-parse', 'HEAD']).trim(),
      read: (path) => readFileSync(join(root, path), 'utf8'),
      rustFiles: () => readdirSync(join(root, 'crates'))
        .filter((name) => statSync(join(root, 'crates', name)).isDirectory())
        .flatMap((name) => {
          try { statSync(join(root, 'crates', name, 'src')); } catch { return []; }
          return walk(`crates/${name}/src`);
        })
        .filter((path) => RUST_SOURCE.test(path))
        .sort(),
      // The working tree walks every file under packages/*/src, untracked ones
      // included, while a ref sees committed blobs only: a local scratch file
      // that names a code can fail the rule on that machine alone.
      runtimeFiles: () => readdirSync(join(root, 'packages'))
        .filter((name) => statSync(join(root, 'packages', name)).isDirectory())
        .flatMap((name) => {
          try { statSync(join(root, 'packages', name, 'src')); } catch { return []; }
          return walk(`packages/${name}/src`);
        })
        .filter((path) => RUNTIME_SOURCE.test(path) && !RUNTIME_TEST.test(path))
        .sort(),
    };
  }
  let sha;
  try {
    sha = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  } catch {
    throw new Error(`unknown git ref ${JSON.stringify(ref)} (is the tag fetched?)`);
  }
  return {
    ref,
    sha,
    read: (path) => git(root, ['show', `${sha}:${path}`]),
    rustFiles: () => git(root, ['ls-tree', '-r', '--name-only', sha, '--', 'crates'])
      .split('\n').filter((path) => RUST_SOURCE.test(path)).sort(),
    // Only the files that contain FORMA_E_ (one `git grep`), so a ref reads a
    // few dozen blobs, not every source file; the others cannot name a code.
    runtimeFiles: () => {
      let listed = '';
      try {
        listed = git(root, ['grep', '-l', '-F', 'FORMA_E_', sha, '--', 'packages']);
      } catch (error) {
        if (error.status !== 1) throw error; // 1: no file matches
      }
      return listed.split('\n').filter(Boolean).map((line) => line.slice(sha.length + 1))
        .filter((path) => RUNTIME_SOURCE.test(path) && !RUNTIME_TEST.test(path)).sort();
    },
  };
}

// ---------------------------------------------------------------------------
// BUILD: the compiler's catalogue, parsed as tokens
// ---------------------------------------------------------------------------

/**
 * Tokens of a TypeScript prefix: identifiers, numbers, punctuation, and string
 * and template literals with their cooked values. Comments are dropped. A
 * template keeps its `${…}` expressions as token lists. The catalogue's
 * prefix has no regular-expression literal; anything this lexer cannot read
 * is an error, never a guess.
 */
function lexTs(text, start = 0, stopAtBrace = false) {
  const tokens = [];
  let i = start;
  let depth = 0;
  const fail = (what) => { throw new Error(`${CATALOGUE_PATH}: ${what} at offset ${i}`); };
  const escape = () => {
    const c = text[i + 1];
    const simple = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '' };
    if (c in simple) { i += 2; return simple[c]; }
    if (c === 'u' && text[i + 2] === '{') {
      const end = text.indexOf('}', i);
      const value = String.fromCodePoint(parseInt(text.slice(i + 3, end), 16));
      i = end + 1;
      return value;
    }
    if (c === 'u') { const value = String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16)); i += 6; return value; }
    if (c === 'x') { const value = String.fromCharCode(parseInt(text.slice(i + 2, i + 4), 16)); i += 4; return value; }
    i += 2;
    return c;
  };
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (text.startsWith('//', i)) { const end = text.indexOf('\n', i); i = end < 0 ? text.length : end; continue; }
    if (text.startsWith('/*', i)) { const end = text.indexOf('*/', i + 2); if (end < 0) fail('unterminated comment'); i = end + 2; continue; }
    if (c === "'" || c === '"') {
      let value = '';
      i++;
      while (text[i] !== c) {
        if (i >= text.length || text[i] === '\n') fail('unterminated string');
        if (text[i] === '\\') value += escape();
        else value += text[i++];
      }
      i++;
      tokens.push({ type: 'string', value });
      continue;
    }
    if (c === '`') {
      const parts = [];
      let value = '';
      i++;
      while (text[i] !== '`') {
        if (i >= text.length) fail('unterminated template');
        if (text[i] === '\\') value += escape();
        else if (text.startsWith('${', i)) {
          parts.push(value);
          value = '';
          const inner = lexTs(text, i + 2, true);
          parts.push({ expression: inner.tokens });
          i = inner.end + 1;
        } else value += text[i++];
      }
      parts.push(value);
      i++;
      tokens.push({ type: 'template', parts });
      continue;
    }
    const word = /^[A-Za-z_$][\w$]*/.exec(text.slice(i, i + 200));
    if (word) { tokens.push({ type: 'ident', value: word[0] }); i += word[0].length; continue; }
    const number = /^\d[\d_.]*/.exec(text.slice(i, i + 50));
    if (number) { tokens.push({ type: 'number', value: number[0] }); i += number[0].length; continue; }
    if (stopAtBrace) {
      if (c === '{') depth++;
      if (c === '}') { if (depth === 0) return { tokens, end: i }; depth--; }
    }
    if ('([{}]),;:=+?.<>|&!*-'.includes(c)) { tokens.push({ type: 'punct', value: c }); i++; continue; }
    fail(`unexpected character ${JSON.stringify(c)}`);
  }
  if (stopAtBrace) fail('unterminated template expression');
  return { tokens, end: i };
}

/**
 * The BUILD rows of the catalogue: every `entry(code, title, why, fix[, strict])`
 * call. Arguments are string or template literals, joined with `+`, whose
 * `${NAME}` parts name a module-level string constant; `strict` is `true` or
 * `false`. Any other shape fails, naming the row.
 */
export function parseBuildCatalogue(text) {
  const marker = text.indexOf('export const DIAGNOSTIC_CATALOGUE');
  if (marker < 0) throw new Error(`${CATALOGUE_PATH}: DIAGNOSTIC_CATALOGUE not found`);
  const open = text.indexOf('[', marker);
  // The catalogue ends at the first `]);` closing `Object.freeze([`.
  const close = text.indexOf('\n]);', open);
  if (open < 0 || close < 0) throw new Error(`${CATALOGUE_PATH}: the catalogue array is not closed by "]);"`);
  const consts = new Map();
  const head = lexTs(text.slice(0, marker)).tokens;
  for (let k = 0; k < head.length; k++) {
    if (head[k].value === 'const' && head[k + 1]?.type === 'ident' && head[k + 2]?.value === '=') {
      const { value, next } = stringExpression(head, k + 3, consts, `const ${head[k + 1].value}`, true);
      if (value !== undefined && head[next]?.value === ';') consts.set(head[k + 1].value, value);
    }
  }
  const tokens = lexTs(text.slice(open + 1, close + 1)).tokens;
  const rows = [];
  for (let k = 0; k < tokens.length; k++) {
    if (tokens[k].type !== 'ident' || tokens[k].value !== 'entry' || tokens[k + 1]?.value !== '(') continue;
    const label = `entry #${rows.length + 1}${tokens[k + 2]?.type === 'string' ? ` (${tokens[k + 2].value})` : ''}`;
    let at = k + 2;
    const args = [];
    for (;;) {
      if (args.length === 4) {
        if (tokens[at]?.type === 'ident' && (tokens[at].value === 'true' || tokens[at].value === 'false')) {
          args.push(tokens[at].value === 'true');
          at++;
        } else throw new Error(`${CATALOGUE_PATH}: ${label}: strict must be true or false`);
      } else {
        const { value, next } = stringExpression(tokens, at, consts, label, false);
        args.push(value);
        at = next;
      }
      if (tokens[at]?.value === ',' && tokens[at + 1]?.value === ')') at++;
      if (tokens[at]?.value === ')') break;
      if (tokens[at]?.value !== ',' || args.length === 5) throw new Error(`${CATALOGUE_PATH}: ${label}: expected 4 or 5 arguments`);
      at++;
    }
    if (args.length < 4) throw new Error(`${CATALOGUE_PATH}: ${label}: expected 4 or 5 arguments`);
    const [code, title, why, fix, strict = true] = args;
    rows.push({ code, title, why, fix, strict });
    k = at;
  }
  // Sanity: one parsed row per line that starts an entry( call.
  const raw = (text.slice(open, close).match(/^\s*entry\(/gm) ?? []).length;
  if (raw !== rows.length) throw new Error(`${CATALOGUE_PATH}: ${raw} entry( calls in the catalogue but ${rows.length} parsed`);
  return rows;
}

function stringExpression(tokens, at, consts, label, lenient) {
  let value = '';
  for (;;) {
    const token = tokens[at];
    if (token?.type === 'string') value += token.value;
    else if (token?.type === 'template') {
      for (const part of token.parts) {
        if (typeof part === 'string') { value += part; continue; }
        const [name, ...rest] = part.expression;
        if (name?.type !== 'ident' || rest.length || !consts.has(name.value)) {
          if (lenient) return { value: undefined, next: at };
          throw new Error(`${CATALOGUE_PATH}: ${label}: a template part is not a module-level string constant`);
        }
        value += consts.get(name.value);
      }
    } else if (token?.type === 'ident' && consts.has(token.value)) value += consts.get(token.value);
    else {
      if (lenient) return { value: undefined, next: at };
      throw new Error(`${CATALOGUE_PATH}: ${label}: expected a string, found ${token ? JSON.stringify(token.value ?? token.type) : 'the end'}`);
    }
    at++;
    if (tokens[at]?.value !== '+') return { value, next: at };
    at++;
  }
}

// ---------------------------------------------------------------------------
// Rust: code literals in crates/*/src
// ---------------------------------------------------------------------------

/**
 * The string literals of one Rust file, with comments (doc comments
 * included) skipped. Handles escapes, raw strings (`r#"…"#`), byte strings,
 * char literals (`'"'`) and lifetimes.
 */
export function rustStringLiterals(text) {
  const literals = [];
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('//', i)) { const end = text.indexOf('\n', i); i = end < 0 ? text.length : end; continue; }
    if (text.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (i < text.length && depth) {
        if (text.startsWith('/*', i)) { depth++; i += 2; } else if (text.startsWith('*/', i)) { depth--; i += 2; } else i++;
      }
      continue;
    }
    const raw = /^b?r(#*)"/.exec(text.slice(i, i + 40));
    if (raw && !/[\w]/.test(text[i - 1] ?? '')) {
      const close = `"${raw[1]}`;
      const begin = i + raw[0].length;
      const end = text.indexOf(close, begin);
      if (end < 0) throw new Error('unterminated raw string');
      literals.push(text.slice(begin, end));
      i = end + close.length;
      continue;
    }
    if (text[i] === '"' || (text[i] === 'b' && text[i + 1] === '"' && !/[\w]/.test(text[i - 1] ?? ''))) {
      if (text[i] === 'b') i++;
      let value = '';
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') {
          const next = text[i + 1];
          if (next === '\n') { i += 2; while (/\s/.test(text[i] ?? '')) i++; continue; }
          value += { n: '\n', t: '\t', r: '\r', 0: '\0' }[next] ?? next;
          i += 2;
          if (next === 'u' && text[i] === '{') i = text.indexOf('}', i) + 1;
          continue;
        }
        value += text[i++];
      }
      literals.push(value);
      i++;
      continue;
    }
    if (text[i] === "'") {
      const char = /^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^\\'\n])'/u.exec(text.slice(i, i + 16));
      i += char ? char[0].length : 1; // a lifetime or label otherwise
      continue;
    }
    i++;
  }
  return literals;
}

/**
 * The diagnostic codes the Rust crates emit, with the files that carry each.
 *
 * Matching rule: a code is a string literal in a `crates/<crate>/src/**.rs`
 * file, outside comments and doc comments, that is exactly `FAMILY-NNN`
 * (what a `code()` method returns: RenderError's arms, IrError's `LOAD_1xx`
 * constants, and the `code` field PropsError, PropsWarning, HeadLinkError and
 * FrameError are built with), or that begins with `FAMILY-NNN ` (the coded
 * reason IrLoadError::code() reads back, and the MANIFEST-* refusals, which
 * are coded messages with no code() method of their own).
 */
export function rustCodes(source) {
  const codes = new Map();
  for (const path of source.rustFiles()) {
    for (const literal of rustStringLiterals(source.read(path))) {
      const match = RUST_CODE.exec(literal);
      if (!match) continue;
      const code = `${match[1]}-${match[2]}`;
      if (!codes.has(code)) codes.set(code, new Set());
      codes.get(code).add(path);
    }
  }
  return codes;
}

// ---------------------------------------------------------------------------
// FORMA_E_*: the runtime sections of docs/DIAGNOSTICS.md
// ---------------------------------------------------------------------------

// The sentence that starts the corrective action in a "meaning and corrective
// action" cell begins with one of these imperatives.
const IMPERATIVE = /^(?:Rewrite|Split|Rename|Read|Assign|Reduce|Grant|Load|Deploy|Keep|Supply|Give|Preserve|Do not|Don't|Fix|Use|Resolve|Correct|Remove|Rebuild|Set|Declare|Move|Pass|Call|Run|Add|Bind|Check|Restart|Replace|Avoid|Make|Return|Register|Wrap|Write|Name|Serve|Build|Mount|Render)\b/;

function plainMarkdown(text) {
  return text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
}

function sentences(text) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z`])/);
}

function splitWhyFix(meaning) {
  const parts = sentences(plainMarkdown(meaning));
  const at = parts.findIndex((sentence, k) => k > 0 && IMPERATIVE.test(sentence));
  if (at < 0) return { why: parts.join(' '), fix: '' };
  return { why: parts.slice(0, at).join(' '), fix: parts.slice(at).join(' ') };
}

function capitalise(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// The documented example of a `### FORMA_E_X` section, in the format
// packages/compiler/docs/subset.md uses for BUILD codes: the input's
// description, the input block and the message block.
const EXAMPLE = /\n#### Example\n\n\*\*Input\.\*\* ([^\n]+)\n\n```[a-z]*\n([\s\S]+?)\n```\n\n\*\*Message\.\*\*\n\n```text\n([\s\S]+?)\n```\n/;
// A table-row code's example: a `- \`FORMA_E_X\`: …` line under an Examples heading.
const EXAMPLE_LINE = /^- `(FORMA_E_[A-Z0-9_]+)`: (\S.*)$/;
const SECTION_HEADING = /^#{2,4}\s+`?(FORMA_E_[A-Z0-9_]+)`?\s+\S/;

/**
 * The documented examples in docs/DIAGNOSTICS.md, by code.
 *
 * A `### FORMA_E_X Title` section's example is its `#### Example` with
 * **Input.** and **Message.** blocks (the section runs to the next `##` or
 * `###` heading); `section` is true and `example` is undefined when it has
 * none. A table-row code's example is a `- \`FORMA_E_X\`: …` line under a
 * heading that reads `Examples` (to the next heading of any level); `section`
 * is false. `example` is the plain text the diagnostics JSON carries:
 *
 *   Input: <description>      (sections)
 *   <input lines>
 *   Message:
 *   <message lines>
 *
 * or, for a table row, the line's text after the code.
 *
 * @returns {Map<string, { section: boolean, example?: string, message?: string }>}
 */
export function runtimeExamples(docText) {
  const lines = docText.replace(/\r\n/g, '\n').split('\n');
  const out = new Map();
  let underExamples = false;
  for (let k = 0; k < lines.length; k++) {
    const section = SECTION_HEADING.exec(lines[k]);
    if (section) {
      underExamples = false;
      let end = k + 1;
      while (end < lines.length && !/^#{2,3}\s/.test(lines[end])) end++;
      const found = EXAMPLE.exec(`\n${lines.slice(k, end).join('\n')}\n`);
      if (!found) { out.set(section[1], { section: true }); continue; }
      const [, input, code, message] = found;
      const example = [`Input: ${plainMarkdown(input)}`, ...code.split('\n'), 'Message:', ...message.split('\n')]
        .map((line) => line.trimEnd()).join('\n');
      out.set(section[1], { section: true, example, message });
      continue;
    }
    if (/^#{1,6}\s/.test(lines[k])) { underExamples = /^#{1,6}\s+Examples\s*$/.test(lines[k]); continue; }
    const line = underExamples && EXAMPLE_LINE.exec(lines[k]);
    if (line && !out.has(line[1])) out.set(line[1], { section: false, example: capitalise(plainMarkdown(line[2])) });
  }
  return out;
}

/**
 * Runtime codes: `### FORMA_E_X Title` sections (title from the heading, why
 * and fix from the paragraph under it) and table rows whose first cell is a
 * `FORMA_E_*` code (title from the `##` section and the boundary cell, why and
 * fix split from the meaning cell at its first imperative sentence). A code
 * with a documented example (runtimeExamples()) carries it as `example`.
 */
export function parseRuntimeDoc(text) {
  const rows = [];
  const examples = runtimeExamples(text);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let section = '';
  for (let k = 0; k < lines.length; k++) {
    const chapter = /^##\s+(?!#)(.+)$/.exec(lines[k]);
    if (chapter) section = plainMarkdown(chapter[1]).replace(/\s*\(FORMA-\d+\)$/, '').replace(/\s+diagnostics$/i, '');
    const heading = /^#{2,4}\s+`?(FORMA_E_[A-Z0-9_]+)`?\s+(.+)$/.exec(lines[k]);
    if (heading) {
      const body = [];
      for (let j = k + 1; j < lines.length && !/^#{1,6}\s/.test(lines[j]); j++) {
        if (lines[j].trim() === '' && body.length) break;
        if (lines[j].trim()) body.push(lines[j]);
      }
      rows.push({ code: heading[1], title: plainMarkdown(heading[2]), ...splitWhyFix(body.join(' ')) });
      continue;
    }
    const row = /^\|\s*`?(FORMA_E_[A-Z0-9_]+)`?\s*\|(.*)\|\s*$/.exec(lines[k]);
    if (row) {
      const cells = row[2].split(/(?<!\\)\|/).map((cell) => cell.trim());
      const [boundary, meaning] = cells.length >= 2 ? cells : ['', cells[0]];
      const where = plainMarkdown(boundary).replace(/;\s*retained code$/, '').replace(/\s*\(FORMA-\d+\)$/, '');
      const title = section ? `${section}: ${where}` : capitalise(where);
      rows.push({ code: row[1], title, ...splitWhyFix(meaning) });
    }
  }
  for (const entry of rows) {
    const example = examples.get(entry.code)?.example;
    if (example) entry.example = example;
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

export function docsUrl(version, anchor) {
  const [major, minor] = version.split('.');
  return `https://getforma.dev/docs/${major}.${minor}/diagnostics/#${anchor}`;
}

function row(version, { code, family, title, why, fix, example, strict }) {
  const anchor = code.toLowerCase();
  const out = { code, family, title, why, fix };
  if (example !== undefined) out.example = example;
  if (strict !== undefined) out.strict = strict;
  return Object.assign(out, { anchor, docs_url: docsUrl(version, anchor) });
}

/**
 * The runtime codes the packages name in their src folders, with the files
 * that carry each.
 *
 * Matching rule: a whole `FORMA_E_<WORD>[_<WORD>…]` token (capitals and
 * digits) anywhere in a script file under `packages/<package>/src`, test
 * files (`__tests__/`, `*.test.*`, `*.spec.*`) excluded. A prefix such as
 * `FORMA_E_GRANT_*` in a comment, or one a test builds a code from, is no code.
 * Comments count: a code a source file names is one a user can meet.
 */
export function runtimeCodes(source) {
  const codes = new Map();
  for (const path of source.runtimeFiles()) {
    for (const [code] of source.read(path).matchAll(RUNTIME_LITERAL)) {
      if (!codes.has(code)) codes.set(code, new Set());
      codes.get(code).add(path);
    }
  }
  return codes;
}

/** The runtime rows of the working tree's docs/DIAGNOSTICS.md, CRLF read as LF. */
export function readRuntimeDoc(root = ROOT) {
  return parseRuntimeDoc(readFileSync(join(root, RUNTIME_DOC_PATH), 'utf8'));
}

function parseRustJson(text) {
  const doc = JSON.parse(text);
  if (doc.schema !== RUST_SCHEMA || !Array.isArray(doc.codes)) throw new Error(`${RUST_JSON_PATH}: expected schema ${RUST_SCHEMA} with a codes array`);
  if (doc.retired !== undefined && !Array.isArray(doc.retired)) throw new Error(`${RUST_JSON_PATH}: retired must be an array`);
  const used = new Set(doc.codes.map(({ code }) => code));
  for (const entry of doc.retired ?? []) {
    if (!entry || typeof entry.code !== 'string' || !/^[A-Z]+-\d{3}$/.test(entry.code) || entry.family !== entry.code.split('-')[0]) {
      throw new Error(`${RUST_JSON_PATH}: invalid retired Rust diagnostic`);
    }
    if (used.has(entry.code)) throw new Error(`${RUST_JSON_PATH}: duplicate code ${entry.code}`);
    used.add(entry.code);
    for (const field of ['title', 'why', 'fix', 'source']) {
      if (typeof entry[field] !== 'string' || !entry[field].trim()) throw new Error(`${RUST_JSON_PATH}: retired ${entry.code} needs ${field}`);
    }
  }
  return doc;
}

export function readRustJson(root = ROOT) {
  return parseRustJson(readFileSync(join(root, RUST_JSON_PATH), 'utf8'));
}

/**
 * Build the diagnostics document for `ref` (undefined: the working tree).
 * @param {{ root?: string, ref?: string }} [options]
 */
export function buildDiagnostics({ root = ROOT, ref } = {}) {
  const source = openSource(root, ref);
  const version = JSON.parse(source.read(VERSION_PATH)).version;
  const build = parseBuildCatalogue(source.read(CATALOGUE_PATH)).map((entry) => ({ ...entry, family: 'BUILD' }));
  const present = rustCodes(source);
  const { codes, retired = [] } = readRustJson(root);
  const historical = retired.filter(({ code }) => present.has(code));
  if (historical.length) {
    // v3.2.0 predates the authored catalogue. A later ref which already
    // recorded the retirement must never reuse the reserved identifier.
    let reserved = retired;
    if (ref !== undefined) {
      const hasCatalogue = git(root, ['ls-tree', '--name-only', source.sha, '--', RUST_JSON_PATH]).trim();
      reserved = hasCatalogue ? parseRustJson(source.read(RUST_JSON_PATH)).retired ?? [] : [];
    }
    const reservedIds = new Set(reserved.map(({ code }) => code));
    for (const { code } of historical) {
      if (reservedIds.has(code)) throw new Error(`${code}: Rust source at ${source.ref} emits a retired diagnostic`);
    }
  }
  const authored = [...codes, ...historical];
  const rust = authored
    .filter((entry) => present.has(entry.code))
    .map(({ code, family, title, why, fix }) => ({ code, family, title, why, fix }));
  const known = new Set(authored.map((entry) => entry.code));
  const unknownRust = [...present.keys()].filter((code) => !known.has(code)).sort();
  // FORMA_E_*: presence from the ref's sources, text from the working tree's
  // docs (D49), as the Rust family does: --ref v3.2.0 gives every runtime code
  // that exists at v3.2.0, with today's text.
  const named = runtimeCodes(source);
  const documented = readRuntimeDoc(root);
  const runtime = documented.filter((entry) => named.has(entry.code)).map((entry) => ({ ...entry, family: 'FORMA_E' }));
  const documentedCodes = new Set(documented.map((entry) => entry.code));
  const undocumentedRuntime = [...named.keys()].filter((code) => !documentedCodes.has(code)).sort();
  const doc = {
    schema: SCHEMA,
    forma_version: version,
    source_ref: source.ref,
    source_sha: source.sha,
    codes: [...build, ...rust, ...runtime].map((entry) => row(version, entry)),
  };
  return { doc, unknownRust, undocumentedRuntime };
}

/** Every problem with a diagnostics document; empty when it is valid. */
export function validateDiagnostics(doc) {
  const errors = [];
  const expect = (ok, message) => { if (!ok) errors.push(message); };
  expect(doc && typeof doc === 'object', 'not an object');
  if (!doc || typeof doc !== 'object') return errors;
  expect(JSON.stringify(Object.keys(doc)) === JSON.stringify(['schema', 'forma_version', 'source_ref', 'source_sha', 'codes']), 'top-level keys must be schema, forma_version, source_ref, source_sha, codes');
  expect(doc.schema === SCHEMA, `schema must be ${SCHEMA}`);
  expect(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/.test(doc.forma_version ?? ''), 'forma_version must be a semantic version');
  expect(typeof doc.source_ref === 'string' && doc.source_ref !== '', 'source_ref must be a non-empty string');
  expect(/^[0-9a-f]{40}$/.test(doc.source_sha ?? ''), 'source_sha must be a full commit SHA');
  expect(Array.isArray(doc.codes) && doc.codes.length > 0, 'codes must be a non-empty array');
  if (!Array.isArray(doc.codes)) return errors;
  const codes = new Set();
  const anchors = new Set();
  for (const [k, entry] of doc.codes.entries()) {
    const at = `codes[${k}]${entry?.code ? ` ${entry.code}` : ''}`;
    if (!entry || typeof entry !== 'object') { errors.push(`${at}: not an object`); continue; }
    const extra = Object.keys(entry).filter((key) => !KEYS.includes(key));
    expect(extra.length === 0, `${at}: unexpected keys ${extra.join(', ')}`);
    const rust = RUST_CODE.exec(entry.code ?? '');
    const family = RUNTIME_CODE.test(entry.code ?? '') ? 'FORMA_E' : rust && entry.code.length === rust[0].length ? rust[1] : undefined;
    expect(family !== undefined, `${at}: code must be FAMILY-NNN or FORMA_E_*`);
    expect(entry.family === family, `${at}: family must be ${family}`);
    for (const key of ['title', 'why', 'fix']) expect(typeof entry[key] === 'string' && entry[key].trim() !== '', `${at}: ${key} must be non-empty`);
    expect(entry.example === undefined || (entry.family === 'FORMA_E' && typeof entry.example === 'string' && entry.example.trim() !== ''), `${at}: example is a non-empty string on FORMA_E codes only`);
    expect(entry.strict === undefined || (entry.family === 'BUILD' && typeof entry.strict === 'boolean'), `${at}: strict is a boolean on BUILD codes only`);
    expect(entry.anchor === entry.code?.toLowerCase() && /^[a-z0-9_-]+$/.test(entry.anchor ?? ''), `${at}: anchor must be the code lowercased`);
    expect(entry.docs_url === docsUrl(doc.forma_version ?? '0.0.0', entry.anchor), `${at}: docs_url must be ${docsUrl(doc.forma_version ?? '0.0.0', entry.anchor)}`);
    expect(!codes.has(entry.code), `${at}: duplicate code`);
    expect(!anchors.has(entry.anchor), `${at}: duplicate anchor`);
    codes.add(entry.code);
    anchors.add(entry.anchor);
  }
  return errors;
}

/**
 * Every problem with the runtime codes' coverage (FORMA-388, framework change
 * F11: CI refuses a code without an example, an anchor and explain text);
 * empty when covered.
 *
 *   named    runtimeCodes() of the sources: the codes a user can meet;
 *   docText  docs/DIAGNOSTICS.md;
 *   doc      the diagnostics JSON built from them;
 *   stale    whether to refuse a docs entry no source names (default true).
 *
 * Each named code needs exactly one entry in the docs (a `### FORMA_E_X Title`
 * section, or a FORMA_E_* table row), a documented example (runtimeExamples():
 * the section's `#### Example` with **Input.** and **Message.** blocks, whose
 * message names the code; for a table row, a `- \`FORMA_E_X\`: …` line under
 * an Examples heading), and a JSON row with the code's anchor and a non-empty
 * title, why, fix and example.
 *
 * A docs entry for a code no source names is stale and refused too, on the
 * working tree. At an older ref pass `stale: false`: `named` is then the ref's
 * codes, and a code documented today that the ref lacks is legal (D49: it
 * appears only in working-tree output).
 */
export function runtimeCoverageProblems({ named, docText, doc, stale = true }) {
  const problems = [];
  const text = docText.replace(/\r\n/g, '\n');
  const entries = parseRuntimeDoc(text);
  const examples = runtimeExamples(text);
  const count = new Map();
  for (const entry of entries) count.set(entry.code, (count.get(entry.code) ?? 0) + 1);
  const rows = new Map(doc.codes.filter((entry) => entry.family === 'FORMA_E').map((entry) => [entry.code, entry]));
  for (const code of [...named.keys()].sort()) {
    const n = count.get(code) ?? 0;
    if (n === 0) { problems.push(`${code}: named in ${[...named.get(code)].join(', ')} but ${RUNTIME_DOC_PATH} has no entry for it`); continue; }
    if (n > 1) problems.push(`${code}: ${RUNTIME_DOC_PATH} has ${n} entries for it`);
    const example = examples.get(code);
    if (example?.section) {
      if (!example.example) problems.push(`${code}: its ${RUNTIME_DOC_PATH} section has no "#### Example" with **Input.** and **Message.** blocks`);
      else if (!example.message.includes(code)) problems.push(`${code}: its documented example's message does not name the code`);
    } else if (!example) {
      problems.push(`${code}: ${RUNTIME_DOC_PATH} has no example line "- \`${code}\`: …" for its table row`);
    }
    const row = rows.get(code);
    if (!row) { problems.push(`${code}: not in the diagnostics JSON`); continue; }
    if (row.anchor !== code.toLowerCase()) problems.push(`${code}: anchor must be ${code.toLowerCase()}`);
    for (const key of ['title', 'why', 'fix']) if (typeof row[key] !== 'string' || !row[key].trim()) problems.push(`${code}: empty ${key} in the diagnostics JSON`);
    if (example?.example && (typeof row.example !== 'string' || !row.example.trim())) problems.push(`${code}: no example in the diagnostics JSON`);
  }
  if (stale) {
    for (const code of [...count.keys()].sort()) {
      if (!named.has(code)) problems.push(`${code}: ${RUNTIME_DOC_PATH} documents it but no packages/*/src file names it; retire its entry with the code`);
    }
  }
  return problems;
}

export function familyCounts(doc) {
  const counts = {};
  for (const entry of doc.codes) counts[entry.family] = (counts[entry.family] ?? 0) + 1;
  return counts;
}

function parseArgs(argv) {
  const options = { check: false };
  for (let k = 0; k < argv.length; k++) {
    const arg = argv[k];
    if (arg === '--check') options.check = true;
    else if (arg === '--ref' || arg === '--out') {
      if (!argv[k + 1] || argv[k + 1].startsWith('--')) throw new Error(`${arg} needs a value`);
      options[arg.slice(2)] = argv[++k];
    } else throw new Error(`unknown argument ${arg}; usage: diagnostics-json.mjs [--ref <git ref>] [--out <file>] [--check]`);
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const { doc, unknownRust, undocumentedRuntime } = buildDiagnostics({ ref: options.ref });
    const json = `${JSON.stringify(doc, null, 2)}\n`;
    if (options.out) writeFileSync(options.out, json);
    if (options.check) {
      const errors = validateDiagnostics(doc);
      for (const code of unknownRust) errors.push(`${code}: emitted by crates/*/src at ${doc.source_ref} but ${RUST_JSON_PATH} has no row for it`);
      for (const code of undocumentedRuntime) errors.push(`${code}: named in packages/*/src at ${doc.source_ref} but ${RUNTIME_DOC_PATH} has no entry for it`);
      const counts = Object.entries(familyCounts(doc)).map(([family, n]) => `${family} ${n}`).join(', ');
      if (errors.length) {
        for (const error of errors) console.error(`diagnostics-json: ${error}`);
        console.error(`diagnostics-json: ${errors.length} problem(s) at ${doc.source_ref} (${doc.source_sha})`);
        process.exit(1);
      }
      console.log(`diagnostics-json: ${doc.codes.length} codes valid at ${doc.source_ref} (${doc.source_sha}, ${doc.forma_version}): ${counts}`);
    } else if (!options.out) process.stdout.write(json);
  } catch (error) {
    console.error(`diagnostics-json: ${error.message}`);
    process.exit(1);
  }
}
