// The bug bash harness's matcher (FORMA-395): how scripts/e2e.mjs judges one
// row's run against its `expect`. Node built-ins only; no I/O at import, so the
// fast suite can test it (tests/e2e-match.test.ts).
//
// Codes come only from where findings and refusals live (plan D55), never from
// `next` lines, messages or paths:
// - the json door, and the mcp door's structuredContent: the answer's `code`
//   field and `diagnostics[].code`;
// - the text door: a finding line (`<file>:L:C CODE`, the file quoted when it
//   needs it), a refusal or answer line that starts with the code (`forma:
//   CLI-001 Version mismatch: ...`, `BUILD-610 (BUILD): ...`), and info's
//   mismatch line (`match: no (CLI-001 ...`).

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { WORK_TOKEN } from './e2e-table.mjs';

const CODE = String.raw`(?:[A-Z]{2,8}-\d{3}|FORMA_E_[A-Z0-9_]+|TS\d{4})`;
const FINDING_LINE = new RegExp(String.raw`^("(?:[^"\\]|\\.)*"|[^\s"]+):(\d+):(\d+) (${CODE})(?= |$)`);
const CODED_LINE = new RegExp(String.raw`^(?:forma: |match: no \()?(${CODE})(?=[ :])`);
const STACK_TRACE = /^\s+at\s.+(?::\d+:\d+\)?|\(native\)|\(<anonymous>\))\s*$/m;
// C0 and C1 controls (but tab, LF and CR), zero-width and bidi marks, bidi
// embeddings and isolates, and tag characters: written as escapes, never raw.
const RAW_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]|[\u{e0000}-\u{e007f}]/u;

export function getPath(value, dotted) {
  return dotted.split('.').reduce((v, key) => (v === null || v === undefined ? undefined : v[key]), value);
}

function unquote(file) {
  if (!file.startsWith('"')) return file;
  try {
    return JSON.parse(file);
  } catch {
    return file.slice(1, -1);
  }
}

/**
 * The codes and findings (`<file>:L:C CODE`) of one run, from the door's own
 * places only. `json` is the parsed stdout on the json door, else null.
 */
export function extract(door, json, stdout, stderr) {
  const codes = new Set();
  const findings = [];
  if (door === 'cli-json' || door === 'mcp') {
    if (json && typeof json === 'object') {
      if (typeof json.code === 'string') codes.add(json.code);
      for (const d of Array.isArray(json.diagnostics) ? json.diagnostics : []) {
        if (typeof d?.code !== 'string') continue;
        codes.add(d.code);
        findings.push(`${d.file}:${d.line}:${d.column} ${d.code}`);
      }
    }
  } else {
    for (const line of `${stdout}\n${stderr}`.split(/\r?\n/)) {
      const f = FINDING_LINE.exec(line);
      if (f) {
        codes.add(f[4]);
        findings.push(`${unquote(f[1])}:${f[2]}:${f[3]} ${f[4]}`);
        continue;
      }
      const c = CODED_LINE.exec(line);
      if (c) codes.add(c[1]);
    }
  }
  return { codes: [...codes], findings };
}

/** True when every occurrence of `needle` on a line sits inside a double-quoted string. */
export function insideQuotes(text, needle) {
  for (const line of text.split(/\r?\n/)) {
    let from = 0;
    for (;;) {
      const at = line.indexOf(needle, from);
      if (at === -1) break;
      let open = false;
      for (let i = 0; i < at; i++) {
        if (line[i] === '\\') i++;
        else if (line[i] === '"') open = !open;
      }
      if (!open) return false;
      from = at + needle.length;
    }
  }
  return true;
}

function containsAll(value, parts) {
  const texts = Array.isArray(value) ? value.filter((v) => typeof v === 'string') : typeof value === 'string' ? [value] : [];
  return parts.filter((p) => !texts.some((t) => t.includes(p)));
}

/** Whether a path exists, a dangling link included. */
function exists(file) {
  return existsSync(file) || lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

/**
 * Judges one run. `r` is { exit, signal, error, stdout, stderr }; `cwd` is where
 * it ran; `workDirs` are the harness's work directory as written and as real
 * path; `root` is the app's root, which `expect.files` paths are relative to
 * (the cwd when absent). Returns { failures, codes, findings }.
 */
export function judge(row, r, cwd, workDirs, root = cwd) {
  const failures = [];
  const { expect } = row;
  const all = `${r.stdout}\n${r.stderr}`;
  // The crash checks hold on every row.
  if (r.signal || r.error) failures.push(`did not finish: ${r.signal ?? r.error}`);
  if (![0, 2, 3].includes(r.exit)) failures.push(`crash: exit ${r.exit} is not 0, 2 or 3`);
  if (STACK_TRACE.test(all)) failures.push('crash: a stack trace in the output');
  if (/internal error|"kind":"failure"/.test(all)) failures.push('crash: an internal error');
  if (RAW_CONTROL.test(all)) failures.push('a raw control, bidi, zero-width or tag character in the output');
  let json = null;
  // The mcp door's stdout is the call's structuredContent, as the runner wrote it.
  if (row.door === 'cli-json' || row.door === 'mcp') {
    try {
      json = JSON.parse(r.stdout);
    } catch {
      failures.push('stdout is not one JSON value');
    }
  }
  if (r.exit !== expect.exit) failures.push(`exit ${r.exit}, expected ${expect.exit}`);
  const { codes, findings } = extract(row.door, json, r.stdout, r.stderr);
  for (const code of expect.codes ?? []) if (!codes.includes(code)) failures.push(`code ${code} missing (found: ${codes.join(' ') || 'none'})`);
  if (expect.findings && JSON.stringify(findings) !== JSON.stringify(expect.findings)) {
    failures.push(`findings ${JSON.stringify(findings)}, expected ${JSON.stringify(expect.findings)}`);
  }
  if (expect.json && json !== null) {
    if (json.schema !== expect.json.schema) failures.push(`schema ${json.schema}, expected ${expect.json.schema}`);
    for (const key of expect.json.required ?? []) if (!Object.hasOwn(json, key)) failures.push(`JSON field ${key} missing`);
    for (const [key, want] of Object.entries(expect.json.equal ?? {})) {
      const got = getPath(json, key);
      if (got !== want) failures.push(`JSON ${key} is ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    }
    for (const [key, parts] of Object.entries(expect.json.contains ?? {})) {
      for (const p of containsAll(getPath(json, key), parts)) failures.push(`JSON ${key} lacks ${JSON.stringify(p)}`);
    }
    if (expect.json.firstKeys) {
      const first = Object.keys(json).slice(0, expect.json.firstKeys.length);
      if (JSON.stringify(first) !== JSON.stringify(expect.json.firstKeys)) {
        failures.push(`JSON starts with ${JSON.stringify(first)}, expected ${JSON.stringify(expect.json.firstKeys)}`);
      }
    }
  }
  for (const s of expect.text ?? []) if (!all.includes(s)) failures.push(`output lacks ${JSON.stringify(s)}`);
  for (const s of expect.forbid ?? []) {
    // <work>: the work directory, as written and as a JSON string would escape it.
    const forms = s === WORK_TOKEN ? [...new Set(workDirs.flatMap((d) => [d, JSON.stringify(d).slice(1, -1)]))] : [s];
    if (forms.some((f) => all.includes(f))) failures.push(`output contains ${s === WORK_TOKEN ? 'the work directory (an absolute path)' : JSON.stringify(s)}`);
  }
  if (expect.quotedOnly && !insideQuotes(all, expect.quotedOnly)) failures.push(`${JSON.stringify(expect.quotedOnly)} appears outside a quoted string`);
  for (const rel of expect.absent ?? []) if (existsSync(path.join(cwd, rel))) failures.push(`${rel} was created: an argument ran as shell source`);
  // Files a writing command (agents, new) must and must not leave, relative to the app root.
  for (const rel of expect.files?.present ?? []) if (!exists(path.join(root, rel))) failures.push(`${rel} is missing`);
  for (const rel of expect.files?.absent ?? []) if (exists(path.join(root, rel))) failures.push(`${rel} exists, and must not`);
  for (const [rel, parts] of Object.entries(expect.files?.contains ?? {})) {
    let text = null;
    try {
      text = readFileSync(path.join(root, rel), 'utf8');
    } catch {
      text = null;
    }
    if (text === null) failures.push(`${rel} cannot be read`);
    else for (const p of parts) if (!text.includes(p)) failures.push(`${rel} lacks ${JSON.stringify(p)}`);
  }
  if (expect.maxChars && r.stdout.trim().length > expect.maxChars) failures.push(`answer is ${r.stdout.trim().length} chars, over ${expect.maxChars}`);
  return { failures, codes, findings };
}
