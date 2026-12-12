// `forma docs [slug[#anchor]] [--search q] [--cursor n]` (plan §5, §6, step 3.1,
// D48): the version-matched docs bundled in this package, and nothing else.
//
//   forma docs                  the index: every slug with its title, ≤1,500 chars
//   forma docs <slug>           the document, paged at the renderer's 12,000
//                               characters with a line cursor
//   forma docs <slug>#<anchor>  that heading's section (GitHub-style anchors)
//   forma docs --search <q>     ≤10 hits, `slug#anchor` and a one-line snippet,
//                               case-insensitive over headings and text, ≤1,500 chars
//   forma docs recipes          the recipes (step 3.4), each `recipes/<name>`
//                               with its title; `forma docs recipes/<name>` reads
//                               one like any document, and search covers them
//
// An unknown slug or anchor refuses with CLI-016. Bundle text is quoted data:
// every line goes through the renderer's strip and the JSON escaping.

import { z } from 'zod';
import { CliRefusal, EXIT, UsageError } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { type DocEntry, type DocHeading, docFile, docsIndex, docText, RECIPE_PREFIX, recipesIndex } from '../core/docs.js';
import { type Bundle, knowledgeVersionFor, loadBundle } from '../core/knowledge.js';
import { ANSWER_CAP, cap, quoteExact, stripUnsafe, stripUnsafeLine, toJson, UNTRUSTED_BANNER } from '../core/render.js';

/** The most characters the index and a search answer take, as JSON and as text. */
export const DOCS_SMALL_CAP = 1500;
/** The most hits a search returns. */
export const SEARCH_MAX_HITS = 10;
const SNIPPET_MAX = 100;
/** The most characters of a search query an answer echoes. */
const SEARCH_ECHO_CAP = 100;
/** The fewest characters a search query has once normalized (searchQuery). */
const SEARCH_MIN = 2;
const TARGET = /^([a-z0-9][a-z0-9/-]*?)(?:\.md)?(?:#(.*))?$/;

const input = z
  .object({
    target: z.string().min(1).max(200).optional().describe('A slug, or slug#anchor for one section'),
    search: z
      .string()
      .min(SEARCH_MIN)
      .max(100)
      // The floor is on the string that is searched (D66(e)): 'a<U+00A0>'
      // searches "a", and a query of blanks searches nothing, so each is
      // refused as 'a' is, in the schema's own too-small issue, which both
      // doors word the same way.
      .superRefine((value, ctx) => {
        if (value.length >= SEARCH_MIN && searchQuery(value).length < SEARCH_MIN) {
          ctx.addIssue({ code: 'too_small', origin: 'string', minimum: SEARCH_MIN, inclusive: true, input: value });
        }
      })
      .optional()
      .describe('Words to find in headings and text (case-insensitive)'),
    cursor: z.number().int().min(1).optional().describe('Line to continue from (a truncated answer names it)'),
  })
  .strict();

export const DOCS_UNTRUSTED_FIELDS: readonly string[] = Object.freeze(['title', 'heading', 'text', 'hits[].snippet', 'documents']);

export interface DocsIndexData {
  schema: 'forma-docs/1';
  kind: 'index';
  forma_version: string;
  /** slug → title. */
  documents: Record<string, string>;
  next: string[];
}

export interface DocsPageData {
  schema: 'forma-docs/1';
  kind: 'document' | 'section';
  forma_version: string;
  /** What to pass to `forma docs` for this text: `slug` or `slug#anchor`. */
  ref: string;
  title: string;
  /** The section's heading; absent for a whole document. */
  heading?: string;
  /** The file, relative to the @getforma/cli package. */
  path: string;
  /** The whole document or section, lines inclusive. */
  span: [number, number];
  /** The lines this answer holds, inclusive. */
  lines: [number, number];
  text: string;
  truncated: boolean;
  cursor?: number;
  next: string[];
  untrusted_fields: string[];
}

export interface DocsHit {
  ref: string;
  snippet: string;
}

export interface DocsSearchData {
  schema: 'forma-docs/1';
  kind: 'search';
  forma_version: string;
  query: string;
  /** Sections that match, in all. */
  total: number;
  hits: DocsHit[];
  next: string[];
  untrusted_fields: string[];
}

export type DocsData = DocsIndexData | DocsPageData | DocsSearchData;

const INDEX_NEXT = Object.freeze(['forma docs <slug>', 'forma docs <slug>#<anchor>', 'forma docs --search <words>']);
/** What `forma docs recipes` lists. */
export const RECIPES_TARGET = 'recipes';
const RECIPES_NEXT = Object.freeze(['forma docs recipes/<name>']);

function requireIndex(bundle: Bundle) {
  const index = docsIndex(bundle);
  if (!index) throw new Error(`this CLI ships no docs for Forma ${bundle.version}`);
  return index;
}

/** A slug or anchor as it was given: its spaces kept, an invisible character named (BB-049). */
const shown = (s: string) => quoteExact(s, 60);

/**
 * The recipes list as a target (BB-058), in every spelling a document's slug
 * may take: `recipes`, `recipes/`, `recipes.md`, each with or without
 * `#anchor`. Null when `target` names something else; else the anchor asked
 * for (`''` when none).
 */
export function recipesListTarget(target: string): { anchor: string } | null {
  const text = target.trim();
  const hash = text.indexOf('#');
  const slug = (hash === -1 ? text : text.slice(0, hash)).trim().replace(/\/$/, '').replace(/\.md$/, '');
  return slug === RECIPES_TARGET ? { anchor: hash === -1 ? '' : text.slice(hash + 1).trim() } : null;
}

/** The list is one answer: it has no sections to name and no pages to continue. CLI-016, next the list itself. */
function recipesListOnly(what: string): CliRefusal {
  return new CliRefusal('CLI-016', `the recipes list has no ${what}; forma docs ${RECIPES_TARGET} lists every recipe in one answer`, [`forma docs ${RECIPES_TARGET}`]);
}

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

export function docsIndexAnswer(bundle: Bundle): DocsIndexData {
  const index = requireIndex(bundle);
  const documents: Record<string, string> = {};
  for (const doc of index.documents) documents[doc.slug] = cap(stripUnsafe(doc.title), 80);
  const next = [...INDEX_NEXT];
  if (recipesIndex(bundle)) next.push(`forma docs ${RECIPES_TARGET}`);
  return { schema: 'forma-docs/1', kind: 'index', forma_version: bundle.version, documents, next };
}

/** `forma docs recipes`: every recipe slug with its title. */
export function recipesIndexAnswer(bundle: Bundle): DocsIndexData {
  const index = recipesIndex(bundle);
  if (!index) throw new CliRefusal('CLI-016', `no recipes in the Forma ${bundle.version} docs`, ['forma docs']);
  const documents: Record<string, string> = {};
  for (const doc of index.documents) documents[doc.slug] = cap(stripUnsafe(doc.title), 80);
  return { schema: 'forma-docs/1', kind: 'index', forma_version: bundle.version, documents, next: [...RECIPES_NEXT] };
}

/** Every document a slug may name: the docs, then the recipes. */
function allDocuments(bundle: Bundle): DocEntry[] {
  return [...requireIndex(bundle).documents, ...(recipesIndex(bundle)?.documents ?? [])];
}

// ---------------------------------------------------------------------------
// A document or a section, paged
// ---------------------------------------------------------------------------

/** Splits `slug#anchor`; refuses with CLI-016 when either is not in the bundle. */
export function resolveTarget(bundle: Bundle, target: string): { doc: DocEntry; heading: DocHeading | null } {
  const m = TARGET.exec(target.trim());
  const doc = m ? allDocuments(bundle).find((d) => d.slug === m[1]) : undefined;
  if (!m || !doc) {
    // The list is not a document: a caller that asks for a part of it is told so (BB-058).
    const list = recipesListTarget(target);
    if (list !== null) throw recipesListOnly(list.anchor === '' ? 'pages' : `sections (${shown(`#${list.anchor}`)})`);
    // The part before `#` of the target as it was looked up: trimmed at its
    // two ends only (BB-049). A target the pattern refused was never looked
    // up, so the space or character that made it miss stays in the echo:
    // 'core-api #signals' is "core-api ", never the core-api that exists.
    const slug = target.trim().split('#')[0];
    const index = slug.trimStart().startsWith(RECIPE_PREFIX) ? `forma docs ${RECIPES_TARGET}` : 'forma docs';
    const why = /\s/.test(slug) ? '; a slug holds no space' : '';
    throw new CliRefusal('CLI-016', `no document ${shown(slug)} in the Forma ${bundle.version} docs${why}`, [index]);
  }
  const anchor = m[2];
  if (anchor === undefined || anchor === '') return { doc, heading: null };
  const heading = doc.headings.find((h) => h.anchor === anchor.toLowerCase());
  if (!heading) {
    throw new CliRefusal('CLI-016', `no section ${shown(`#${anchor}`)} in ${doc.slug}`, [`forma docs ${doc.slug}`]);
  }
  return { doc, heading };
}

function pageText(data: DocsPageData): string {
  const head = `${data.ref}: ${data.heading ?? data.title} (${data.path}, lines ${data.lines[0]}-${data.lines[1]} of ${data.span[0]}-${data.span[1]})`;
  const out = [UNTRUSTED_BANNER, head, data.text];
  for (const line of data.next) out.push(`next: ${line}`);
  return out.join('\n');
}

const pageSize = (data: DocsPageData) => Math.max(toJson(data).length, pageText(data).length);

export function docsPage(bundle: Bundle, target: string, cursor?: number): DocsPageData {
  const { doc, heading } = resolveTarget(bundle, target);
  const all = docText(bundle, doc.slug).split('\n');
  const span: [number, number] = heading ? [heading.line, heading.end] : [1, doc.lines];
  const start = cursor ?? span[0];
  if (start < span[0] || start > span[1]) {
    throw new UsageError(`cursor ${start} is outside lines ${span[0]}-${span[1]}`, [`forma docs ${heading ? `${doc.slug}#${heading.anchor}` : doc.slug}`]);
  }
  const ref = heading ? `${doc.slug}#${heading.anchor}` : doc.slug;
  const lines = all.slice(start - 1, span[1]).map(stripUnsafeLine);
  const build = (count: number): DocsPageData => {
    const last = start + count - 1;
    const truncated = last < span[1];
    const data: DocsPageData = {
      schema: 'forma-docs/1',
      kind: heading ? 'section' : 'document',
      forma_version: bundle.version,
      ref,
      title: cap(stripUnsafe(doc.title), 80),
      path: `${bundle.rel}/${docFile(doc.slug)}`,
      span,
      lines: [start, last],
      text: lines.slice(0, count).join('\n'),
      truncated,
      next: truncated ? [`forma docs ${ref} --cursor ${last + 1}`] : [],
      untrusted_fields: [...DOCS_UNTRUSTED_FIELDS],
    };
    if (heading) data.heading = cap(stripUnsafe(heading.text), 200);
    if (truncated) data.cursor = last + 1;
    return data;
  };
  // The most lines that fit the cap, found by bisection; at least one line,
  // cut to fit when it alone is too long.
  let [lo, hi] = [1, lines.length];
  if (pageSize(build(hi)) <= ANSWER_CAP) return build(hi);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (pageSize(build(mid)) <= ANSWER_CAP) lo = mid;
    else hi = mid - 1;
  }
  let data = build(lo);
  while (pageSize(data) > ANSWER_CAP && data.text.length > 1) {
    lines[0] = cap(lines[0], Math.floor(Array.from(lines[0]).length / 2));
    data = build(1);
  }
  return data;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

function snippet(line: string, at: number): string {
  const clean = stripUnsafe(line);
  if (clean.length <= SNIPPET_MAX) return clean;
  const from = Math.max(0, Math.min(at - 30, clean.length - SNIPPET_MAX + 1));
  const piece = cap(clean.slice(from), SNIPPET_MAX - (from > 0 ? 1 : 0));
  return from > 0 ? `…${piece}` : piece;
}

export function searchText(data: DocsSearchData): string {
  const out = [UNTRUSTED_BANNER, `forma docs --search ${toJson(data.query)}: ${data.total} section${data.total === 1 ? '' : 's'}`];
  for (const hit of data.hits) out.push(`${hit.ref}: ${hit.snippet}`);
  for (const line of data.next) out.push(`next: ${line}`);
  return out.join('\n');
}

const searchSize = (data: DocsSearchData) => Math.max(toJson(data).length, searchText(data).length);

/**
 * The string a search looks for, which is also the string its answer echoes
 * (BB-049): the query with its unsafe characters stripped, every blank (the
 * space separators: the no-break, figure, narrow no-break and ideographic
 * spaces ...; the blank braille pattern U+2800, which the echo rule counts
 * as a space look-alike too), tab and line break a plain space, runs of
 * spaces folded to one and both ends trimmed. An answer never names one
 * string beside the count of another: a look-alike is not echoed as the
 * plain space while it was searched as itself, nor named while the plain
 * query was searched. The 2-character floor is on this string (D66(e)).
 */
export function searchQuery(query: string): string {
  return stripUnsafe(query).replace(/[\p{Zs}\u2800]+/gu, ' ').trim();
}

/**
 * The sections that hold every one of `words` (BB-192), when there are two or
 * more: a section's heading and its own lines, without its subsections. The
 * sections whose heading holds every word come first, then the others, each in
 * bundle order. The snippet is the first of the section's lines that holds a word.
 */
function wordHits(bundle: Bundle, words: string[]): DocsHit[] {
  if (words.length < 2) return [];
  const headingHits: DocsHit[] = [];
  const textHits: DocsHit[] = [];
  for (const doc of allDocuments(bundle)) {
    const lines = docText(bundle, doc.slug).split('\n');
    // Each section's own lines, its heading's text first; the lines before the first heading are the document's.
    const own = new Map<DocHeading | null, string[]>([[null, []], ...doc.headings.map((h): [DocHeading, string[]] => [h, [h.text]])]);
    const headingAt = new Set(doc.headings.map((h) => h.line));
    lines.forEach((line, i) => {
      if (headingAt.has(i + 1)) return;
      let owner: DocHeading | null = null;
      for (const h of doc.headings) if (h.line <= i + 1 && i + 1 <= h.end && (!owner || h.line > owner.line)) owner = h;
      own.get(owner)!.push(line.trim());
    });
    for (const [h, texts] of own) {
      const folded = texts.map((t) => t.toLowerCase());
      if (!words.every((w) => folded.some((t) => t.includes(w)))) continue;
      const at = folded.findIndex((t) => words.some((w) => t.includes(w)));
      const word = words.find((w) => folded[at].includes(w))!;
      const hit = { ref: h ? `${doc.slug}#${h.anchor}` : doc.slug, snippet: snippet(texts[at], folded[at].indexOf(word)) };
      (h && words.every((w) => folded[0].includes(w)) ? headingHits : textHits).push(hit);
    }
  }
  return [...headingHits, ...textHits];
}

/** Hits over headings first, then text, one per section, in bundle order (the docs, then the recipes); else the sections that hold every word. */
export function docsSearch(bundle: Bundle, query: string): DocsSearchData {
  const documents = allDocuments(bundle);
  // The search and its echo read one string (BB-049): `the<U+00A0>app`,
  // ' the  app ' and a tab between the words each search, and echo, "the app".
  const q = cap(searchQuery(query), SEARCH_ECHO_CAP);
  const needle = q.toLowerCase();
  const headingHits: DocsHit[] = [];
  const textHits: DocsHit[] = [];
  const seen = new Set<string>();
  if (needle.length >= SEARCH_MIN) {
    for (const doc of documents) {
      for (const h of doc.headings) {
        if (!h.text.toLowerCase().includes(needle)) continue;
        const ref = `${doc.slug}#${h.anchor}`;
        seen.add(ref);
        headingHits.push({ ref, snippet: snippet(h.text, h.text.toLowerCase().indexOf(needle)) });
      }
    }
    for (const doc of documents) {
      const lines = docText(bundle, doc.slug).split('\n');
      const headingAt = new Set(doc.headings.map((h) => h.line));
      lines.forEach((line, i) => {
        if (headingAt.has(i + 1)) return;
        const at = line.toLowerCase().indexOf(needle);
        if (at === -1) return;
        // The innermost section holding the line.
        let owner: DocHeading | null = null;
        for (const h of doc.headings) if (h.line <= i + 1 && i + 1 <= h.end && (!owner || h.line > owner.line)) owner = h;
        const ref = owner ? `${doc.slug}#${owner.anchor}` : doc.slug;
        if (seen.has(ref)) return;
        seen.add(ref);
        textHits.push({ ref, snippet: snippet(line.trim(), at - (line.length - line.trimStart().length)) });
      });
    }
  }
  const matches = headingHits.length || textHits.length ? [...headingHits, ...textHits] : wordHits(bundle, needle.split(' '));
  const data: DocsSearchData = {
    schema: 'forma-docs/1',
    kind: 'search',
    forma_version: bundle.version,
    query: q,
    total: matches.length,
    hits: matches.slice(0, SEARCH_MAX_HITS),
    next: matches.length ? ['forma docs <slug>#<anchor>'] : ['forma docs'],
    untrusted_fields: [...DOCS_UNTRUSTED_FIELDS],
  };
  while (searchSize(data) > DOCS_SMALL_CAP && data.hits.length) data.hits.pop();
  return data;
}

// ---------------------------------------------------------------------------
// The command
// ---------------------------------------------------------------------------

export function indexText(data: DocsIndexData): string {
  const slugs = Object.keys(data.documents);
  const recipes = slugs.length > 0 && slugs.every((slug) => slug.startsWith(RECIPE_PREFIX));
  const out = [`Forma ${data.forma_version} ${recipes ? 'recipes' : 'docs'} (bundled): ${slugs.length} ${recipes ? 'recipes' : 'documents'}`];
  for (const [slug, title] of Object.entries(data.documents)) out.push(`${slug}: ${title}`);
  for (const line of data.next) out.push(`next: ${line}`);
  return out.join('\n');
}

export function docsText(data: DocsData): string {
  if (data.kind === 'index') return indexText(data);
  if (data.kind === 'search') return searchText(data);
  return pageText(data);
}

export const docsCommand: CommandSpec<typeof input, DocsData> = {
  name: 'docs',
  summary: 'Read the Forma docs of this version, bundled: an index, a document or a section, or a search',
  mcpTool: 'docs',
  // Reads the bundled docs only: forma mcp --docs-only serves it.
  knowledgeOnly: true,
  positional: 'target',
  words: 'search',
  input,
  caps: { writes: false, execs: false },
  run(args, ctx) {
    if (args.search !== undefined && args.target !== undefined) {
      throw new UsageError('give a slug or --search, not both', ['forma docs --help']);
    }
    if (args.cursor !== undefined && args.target === undefined) {
      throw new UsageError('--cursor goes with a slug', ['forma docs --help']);
    }
    const bundle = loadBundle(knowledgeVersionFor(ctx.cwd, ctx.cliVersion));
    if (args.search !== undefined) return { exit: EXIT.ok, data: docsSearch(bundle, args.search) };
    if (args.target === undefined) return { exit: EXIT.ok, data: docsIndexAnswer(bundle) };
    const list = recipesListTarget(args.target);
    if (list !== null) {
      if (list.anchor !== '') throw recipesListOnly(`sections (${shown(`#${list.anchor}`)})`);
      if (args.cursor !== undefined) throw recipesListOnly(`pages (--cursor ${args.cursor})`);
      return { exit: EXIT.ok, data: recipesIndexAnswer(bundle) };
    }
    return { exit: EXIT.ok, data: docsPage(bundle, args.target, args.cursor) };
  },
  text: docsText,
};
