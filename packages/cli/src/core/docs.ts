// The bundled docs, read side (plan §6 "Bundled docs", step 3.1, D48):
// knowledge/<version>/docs/<slug>.md and docs/index.json, written by
// scripts/bundle-knowledge.mjs (scripts/docs-bundle.mjs). The recipes (step
// 3.4) are knowledge/<version>/recipes/<name>.md with their own
// recipes/index.json; their slugs are `recipes/<name>`. Nothing here reads
// anything but the bundle.
//
// Doc pointers: a diagnostic code's `doc` is, in this order, the shortest
// bundled section whose heading names the code; else the shortest bundled
// section whose body mentions it; else the code's own entry in
// diagnostics.json (what `forma explain` reads). A section counts only when it
// spans at most DOC_POINTER_MAX_LINES lines, so every pointer is short.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Bundle } from './knowledge.js';
import { parseJson } from './json.js';

/** The most lines a doc pointer may span (plan §15 step 3.1). */
export const DOC_POINTER_MAX_LINES = 60;

export interface DocHeading {
  level: number;
  text: string;
  /** GitHub-style anchor, unique within its document. */
  anchor: string;
  /** 1-based first line (the heading itself). */
  line: number;
  /** Last line of the section, inclusive. */
  end: number;
}

export interface DocEntry {
  slug: string;
  title: string;
  /** Where the text comes from (`forma@v3.2.0:docs/ROUTING.md`). */
  source: string;
  lines: number;
  headings: DocHeading[];
}

export interface DocsIndex {
  schema: 'forma-docs-index/1';
  forma_version: string;
  source_ref: string;
  documents: DocEntry[];
}

/** Where a code is documented: a file of the bundle and its lines (plan §5, `doc{path,lines}`). */
export interface DocLines {
  /** Relative to the @getforma/cli package (`knowledge/3.2.0/docs/native-subset.md`). */
  path: string;
  /** First and last line, inclusive. */
  lines: [number, number];
}

/** A DocLines with the command that reads the same lines (`forma explain` carries it). */
export interface DocPointer extends DocLines {
  /** `forma docs <slug>#<anchor>`, or `forma explain <CODE>` when no short section exists. */
  see: string;
}

/** The slug prefix of a recipe (`recipes/add-page`). */
export const RECIPE_PREFIX = 'recipes/';

const indexCache = new Map<string, DocsIndex | null>();

function readIndex(bundle: Bundle, folder: 'docs' | 'recipes'): DocsIndex | null {
  const key = `${bundle.dir}\0${folder}`;
  if (!indexCache.has(key)) {
    let index: DocsIndex | null = null;
    try {
      index = parseJson(readFileSync(path.join(bundle.dir, folder, 'index.json'), 'utf8')) as DocsIndex;
    } catch {
      index = null;
    }
    indexCache.set(key, index);
  }
  return indexCache.get(key) ?? null;
}

/** The docs index of a bundle; null when the bundle ships no docs. */
export function docsIndex(bundle: Bundle): DocsIndex | null {
  return readIndex(bundle, 'docs');
}

/** The recipes index of a bundle (slugs `recipes/<name>`); null when the bundle ships no recipes. */
export function recipesIndex(bundle: Bundle): DocsIndex | null {
  return readIndex(bundle, 'recipes');
}

/** A document's file inside the bundle folder: `docs/<slug>.md`, or `recipes/<name>.md` for a recipe. */
export function docFile(slug: string): string {
  return slug.startsWith(RECIPE_PREFIX) ? `recipes/${slug.slice(RECIPE_PREFIX.length)}.md` : `docs/${slug}.md`;
}

/** The text of a bundled document or recipe, LF line breaks. */
export function docText(bundle: Bundle, slug: string): string {
  return readFileSync(path.join(bundle.dir, ...docFile(slug).split('/')), 'utf8').replace(/\r\n/g, '\n');
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The lines of `code`'s entry in the bundle's diagnostics.json (as `forma explain` reads it). */
function diagnosticsLines(bundle: Bundle, code: string): [number, number] | null {
  const lines = readFileSync(path.join(bundle.dir, 'diagnostics.json'), 'utf8').split('\n');
  const at = lines.findIndex((l) => l.trim() === `"code": ${JSON.stringify(code)},`);
  if (at < 1) return null;
  const indent = /^\s*/.exec(lines[at - 1])![0];
  let end = at;
  while (end < lines.length && !lines[end].startsWith(`${indent}}`)) end++;
  return [at, end + 1];
}

const pointerCache = new Map<string, DocPointer | null>();

type Candidate = { doc: DocEntry; heading: DocHeading; span: number };

function shorter(best: Candidate | null, next: Candidate): Candidate {
  return best === null || next.span < best.span ? next : best;
}

/**
 * The doc pointer for a diagnostic code, in this order: the shortest bundled
 * section whose heading names the code; else the shortest bundled section
 * whose body (the lines under its heading, subsections included) mentions the
 * code; else the code's diagnostics.json entry; null for a code the bundle
 * does not know at all. A section counts only when it spans at most
 * DOC_POINTER_MAX_LINES lines. Ties go to the earlier document and heading.
 */
export function docPointer(bundle: Bundle, code: string): DocPointer | null {
  const key = `${bundle.dir}\0${code}`;
  if (pointerCache.has(key)) return pointerCache.get(key) ?? null;
  let pointer: DocPointer | null = null;
  const names = new RegExp(`(?:^|[^A-Za-z0-9_-])${escapeRegExp(code)}(?:$|[^A-Za-z0-9_-])`);
  let byHeading: Candidate | null = null;
  let byBody: Candidate | null = null;
  for (const doc of docsIndex(bundle)?.documents ?? []) {
    let lines: string[] | null = null;
    for (const heading of doc.headings) {
      const span = heading.end - heading.line + 1;
      if (span > DOC_POINTER_MAX_LINES) continue;
      if (names.test(heading.text)) {
        byHeading = shorter(byHeading, { doc, heading, span });
        continue;
      }
      if (byHeading) continue;
      lines ??= docText(bundle, doc.slug).split('\n');
      if (lines.slice(heading.line, heading.end).some((line) => names.test(line))) byBody = shorter(byBody, { doc, heading, span });
    }
  }
  const best = byHeading ?? byBody;
  if (best) {
    pointer = {
      see: `forma docs ${best.doc.slug}#${best.heading.anchor}`,
      path: `${bundle.rel}/docs/${best.doc.slug}.md`,
      lines: [best.heading.line, best.heading.end],
    };
  } else if (bundle.diagnostics.codes.some((row) => row.code === code)) {
    const lines = diagnosticsLines(bundle, code);
    if (lines) pointer = { see: `forma explain ${code}`, path: `${bundle.rel}/diagnostics.json`, lines };
  }
  pointerCache.set(key, pointer);
  return pointer;
}
