// The docs part of the knowledge bundle (plan §6 "Bundled docs", step 3.1,
// decision D48): knowledge/<version>/docs/<slug>.md, one file per document, plus
// docs/index.json (slug, title, source, headings with GitHub-style anchors and
// line ranges) and docs/SOURCES.json (repo, ref, path, sha256 of the bundled
// bytes and a licence note for every file).
//
// Two kinds of document:
//
//   site   The 24 guides of getforma-site content/docs/manifest-3.2.json, vendored
//          from an explicit site commit by `bundle-knowledge.mjs --vendor-site
//          <checkout> --commit <sha>` (gate 1: shipped under the monorepo's MIT
//          licence). Each is the site's source snapshot with the site's own
//          curation applied, then links rewritten. The manifest's sourceSha must
//          be the tag's commit, so every guide is a file of the tag. Once
//          vendored, a guide is never regenerated offline: --check verifies its
//          bytes against the sha256 in SOURCES.json and copies them.
//   mono   Monorepo docs read from the tag that no site guide already carries:
//          MONO_DOCS below. The other mono docs plan §6 names (compiler
//          subset.md, core API.md and ISLANDS.md, the crate READMEs) are site
//          guides of the same file at the same commit (native-subset, core-api,
//          islands, rust-overview, server, ir, derive), so each is bundled once,
//          with the slug templates/docs-slugs.json and the agents block use.
//
// Links (D48): a relative link to a bundled document becomes `<slug>` or
// `<slug>#<anchor>` (what `forma docs` takes); a relative link to any other repo
// file becomes https://github.com/getforma-dev/forma/blob/<tag>/<path>; a
// site-relative link (`/docs/...`) becomes https://getforma.dev/docs/<minor>/<slug>/.
//
// Recipes (plan §6 "Recipes", step 3.4): knowledge/<version>/recipes/<name>.md,
// the RECIPES below, are written by hand for the apps create-app@<version>
// makes, so they are the one part of the bundle with no source at the tag. Like
// the vendored guides they are carried from the bundle folder; the generator
// writes their index, recipes/index.json (slugs `recipes/<name>`, read by
// `forma docs recipes/<name>`), and the manifest hashes them, so an edited
// recipe fails --check until the bundle is regenerated.
//
// Verified by: tests/docs-bundle.test.ts, tests/recipes.test.ts

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const FORMA_REPO = 'https://github.com/getforma-dev/forma';
export const SITE_REPO = 'https://github.com/getforma-dev/getforma-site';
export const SITE_ORIGIN = 'https://getforma.dev';
export const SITE_MANIFEST = 'content/docs/manifest-3.2.json';
export const SOURCES_SCHEMA = 'forma-docs-sources/1';
export const INDEX_SCHEMA = 'forma-docs-index/1';

/** Monorepo docs bundled from the tag (those no site guide carries). */
export const MONO_DOCS = Object.freeze([
  { slug: 'routing', path: 'docs/ROUTING.md' },
  { slug: 'router-readme', path: 'packages/router/README.md' },
]);

/** The recipes, in the order `forma docs recipes` lists them (plan §6, step 3.4). */
export const RECIPES = Object.freeze(['add-page', 'add-island', 'add-prop-field', 'add-layout', 'form-post', 'browser-page', 'testing', 'deploy']);
/** The slug prefix of a recipe: `forma docs recipes/<name>`. */
export const RECIPE_PREFIX = 'recipes/';

const LICENCE_MONO = 'MIT: the getforma-dev/forma monorepo LICENSE at the same ref';
const LICENCE_SITE =
  "MIT: the getforma-dev/forma monorepo LICENSE; the guide's text is that repo's file at upstream.ref, with the site's curation (gate 1, 2026-12-09: shipped inside @getforma/cli under the monorepo's MIT licence)";

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function git(root, args, encoding = 'utf8') {
  return execFileSync('git', args, { cwd: root, encoding, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
}

// ---------------------------------------------------------------------------
// Markdown structure: fences, headings, anchors
// ---------------------------------------------------------------------------

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;

/** Each line with whether it is inside (or is a marker of) a fenced code block. */
export function fencedLines(markdown) {
  const lines = markdown.split('\n');
  let fence = null;
  return lines.map((text) => {
    const marker = FENCE.exec(text);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !text.slice(marker[0].length).trim()) fence = null;
      return { text, code: true };
    }
    if (marker) {
      fence = marker[1];
      return { text, code: true };
    }
    return { text, code: false };
  });
}

/** A heading's visible text: inline code, emphasis, links and HTML tags reduced to their text. */
export function headingText(raw) {
  return raw
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/\*\*|__(?=\S)|(?<=\S)__|\*/g, '')
    .trim();
}

/** GitHub's anchor for a heading text: lower case, punctuation dropped, spaces to hyphens. */
export function githubAnchor(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
}

/**
 * The headings of `markdown` (ATX, outside fences): level, text, anchor (GitHub's,
 * with -1, -2 for repeats), the 1-based line, and `end`, the last line of its
 * section (before the next heading of the same or a higher level).
 */
export function outline(markdown) {
  const lines = fencedLines(markdown);
  const last = markdown.endsWith('\n') ? lines.length - 1 : lines.length;
  const headings = [];
  const seen = new Map();
  lines.forEach(({ text, code }, i) => {
    if (code) return;
    const m = ATX.exec(text);
    if (!m) return;
    const visible = headingText(m[2] ?? '');
    const base = githubAnchor(visible);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    headings.push({ level: m[1].length, text: visible, anchor: n === 0 ? base : `${base}-${n}`, line: i + 1, end: last });
  });
  for (let k = 0; k < headings.length; k++) {
    const next = headings.slice(k + 1).find((h) => h.level <= headings[k].level);
    if (next) headings[k].end = next.line - 1;
  }
  return headings;
}

// ---------------------------------------------------------------------------
// The site's curation (getforma-site scripts/lib/markdown.mjs curateMarkdown)
// ---------------------------------------------------------------------------

/**
 * Applies a manifest entry's curation exactly as the site states it:
 * replaceExact (each `from` once), omitBetween (start up to end, replaced),
 * omitSections (a heading with that text and its section). Throws when a
 * marker is missing or ambiguous, as the site does.
 */
export function curate(markdown, curation = {}) {
  let result = markdown;
  for (const rule of curation.replaceExact ?? []) {
    if (!result.includes(rule.from) || result.indexOf(rule.from) !== result.lastIndexOf(rule.from)) {
      throw new Error(`curation replacement missing or ambiguous: ${rule.from}`);
    }
    result = result.replace(rule.from, () => rule.to);
  }
  for (const rule of curation.omitBetween ?? []) {
    const start = result.indexOf(rule.start);
    const end = result.indexOf(rule.end, start + rule.start.length);
    if (start === -1 || end === -1 || result.indexOf(rule.start, start + rule.start.length) !== -1) {
      throw new Error(`curation marker missing or ambiguous: ${rule.start}`);
    }
    result = result.slice(0, start) + (rule.replacement ?? '') + result.slice(end);
  }
  if (curation.omitSections?.length) {
    const omitted = new Set(curation.omitSections);
    const found = new Set();
    const lines = fencedLines(result);
    const kept = [];
    let skipLevel = null;
    for (const { text, code } of lines) {
      const m = code ? null : ATX.exec(text);
      if (m) {
        const level = m[1].length;
        const visible = (m[2] ?? '').trim();
        if (skipLevel !== null && level <= skipLevel) skipLevel = null;
        if (skipLevel === null && omitted.has(visible)) {
          found.add(visible);
          skipLevel = level;
        }
      }
      if (skipLevel === null) kept.push(text);
    }
    for (const section of omitted) if (!found.has(section)) throw new Error(`curation section missing: ${section}`);
    result = kept.join('\n');
  }
  return result;
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

// An inline link or image destination: `](dest)` or `](dest "title")`, and a
// reference definition `[label]: dest`.
const INLINE = /(\]\()(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)((?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\))/g;
const REFDEF = /^( {0,3}\[[^\]\n]+\]:[ \t]*)(<[^>\n]*>|\S+)(.*)$/;

/** Calls `fn` on each code span-free piece of a line, keeping code spans as they are. */
function outsideCodeSpans(line, fn) {
  let out = '';
  let k = 0;
  while (k < line.length) {
    const tick = line.indexOf('`', k);
    if (tick === -1) {
      out += fn(line.slice(k));
      break;
    }
    out += fn(line.slice(k, tick));
    const run = /^`+/.exec(line.slice(tick))[0];
    const close = line.indexOf(run, tick + run.length);
    if (close === -1) {
      out += line.slice(tick);
      break;
    }
    out += line.slice(tick, close + run.length);
    k = close + run.length;
  }
  return out;
}

/**
 * Rewrites one link destination of the document at repo path `from`.
 * `ctx`: { tag, minor, pathToSlug: Map<repo path, slug>, slug (the document's own) }.
 */
export function rewriteTarget(dest, from, ctx) {
  const bracketed = dest.startsWith('<') && dest.endsWith('>');
  let raw = bracketed ? dest.slice(1, -1) : dest;
  // An absolute link to the monorepo's main branch is a repo path too: it goes
  // to the bundled document or to the tag, never to main.
  const onMain = /^https:\/\/github\.com\/getforma-dev\/forma\/(blob|tree)\/main\/(.*)$/.exec(raw);
  let fromPath = from;
  if (onMain) {
    raw = onMain[2];
    fromPath = '';
  } else if (raw === '' || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return dest;
  const hash = raw.indexOf('#');
  const target = hash === -1 ? raw : raw.slice(0, hash);
  const fragment = hash === -1 ? '' : raw.slice(hash + 1);
  let out;
  if (target === '') out = `${ctx.slug}#${fragment}`;
  else if (target.startsWith('/')) {
    // Site-relative: /docs/<any version>/<slug>/ names a site page.
    const m = /^\/docs\/[^/]+\/([a-z0-9-]+)\/?(?:\.md)?$/.exec(target);
    const slug = m?.[1];
    if (slug && ctx.bundled.has(slug)) out = fragment ? `${slug}#${fragment}` : slug;
    else out = `${SITE_ORIGIN}/docs/${ctx.minor}/${slug ?? target.replace(/^\/+|\/+$/g, '')}/${fragment ? `#${fragment}` : ''}`;
  } else {
    const resolved = path.posix.normalize(path.posix.join(fromPath ? path.posix.dirname(fromPath) : '.', decodeURI(target)));
    if (resolved.startsWith('../') || resolved === '..' || resolved === '.' || resolved === './') {
      throw new Error(`${from}: link ${raw} does not name a file of the repository`);
    }
    const slug = ctx.pathToSlug.get(resolved);
    const kind = resolved.endsWith('/') || onMain?.[1] === 'tree' ? 'tree' : 'blob';
    if (slug) out = fragment ? `${slug}#${fragment}` : slug;
    else out = `${FORMA_REPO}/${kind}/${ctx.tag}/${encodeURI(resolved)}${fragment ? `#${fragment}` : ''}`;
  }
  return bracketed || /\s/.test(out) ? `<${out}>` : out;
}

/** Rewrites every link of `markdown` (from repo path `from`) outside code. */
export function rewriteLinks(markdown, from, ctx) {
  return fencedLines(markdown)
    .map(({ text, code }) => {
      if (code) return text;
      const def = REFDEF.exec(text);
      if (def) return `${def[1]}${rewriteTarget(def[2], from, ctx)}${def[3]}`;
      return outsideCodeSpans(text, (piece) => piece.replace(INLINE, (_m, open, dest, close) => `${open}${rewriteTarget(dest, from, ctx)}${close}`));
    })
    .join('\n');
}

/** Every intra-bundle link of a bundled document: `{ slug, anchor|null, line }`. */
export function bundleLinks(markdown, bundled) {
  const links = [];
  fencedLines(markdown).forEach(({ text, code }, i) => {
    if (code) return;
    const dests = [];
    const def = REFDEF.exec(text);
    if (def) dests.push(def[2]);
    else outsideCodeSpans(text, (piece) => {
      for (const m of piece.matchAll(INLINE)) dests.push(m[2]);
      return piece;
    });
    for (let dest of dests) {
      if (dest.startsWith('<')) dest = dest.slice(1, -1);
      const m = /^([a-z0-9][a-z0-9-]*)(?:#(.*))?$/.exec(dest);
      if (m && bundled.has(m[1])) links.push({ slug: m[1], anchor: m[2] ?? null, line: i + 1 });
      else if (!/^[a-z][a-z0-9+.-]*:/i.test(dest)) links.push({ slug: dest, anchor: null, line: i + 1, unresolved: true });
    }
  });
  return links;
}

// ---------------------------------------------------------------------------
// Vendoring the site guides
// ---------------------------------------------------------------------------

/**
 * Reads the site guides at `commit` of the site checkout (git objects, never the
 * working tree) and returns them as vendored entries, links not yet rewritten.
 */
export function readSiteGuides({ siteRoot, commit, tagSha }) {
  let full;
  try {
    full = git(siteRoot, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]).trim();
  } catch {
    throw new Error(`commit ${commit} is not in the site checkout ${siteRoot}`);
  }
  const manifest = JSON.parse(git(siteRoot, ['cat-file', 'blob', `${full}:${SITE_MANIFEST}`]));
  if (manifest.sourceSha !== tagSha) {
    throw new Error(`${SITE_MANIFEST} at ${full} was imported from ${manifest.sourceSha}, not the tag's commit ${tagSha}`);
  }
  return manifest.documents.map((doc) => {
    if (!SLUG.test(doc.slug)) throw new Error(`site guide slug ${JSON.stringify(doc.slug)} is not a plain slug`);
    const snapshot = git(siteRoot, ['cat-file', 'blob', `${full}:content/docs/${doc.snapshotPath}`]);
    return {
      slug: doc.slug,
      title: doc.title,
      upstreamPath: doc.sourcePath,
      sitePath: `content/docs/${doc.snapshotPath}`,
      siteCommit: full,
      curated: doc.curation !== undefined,
      note: doc.editorialNote ?? null,
      snapshot,
      text: curate(snapshot, doc.curation ?? {}),
    };
  });
}

// ---------------------------------------------------------------------------
// Building docs/
// ---------------------------------------------------------------------------

const withNewline = (text) => (text.endsWith('\n') ? text : `${text}\n`);

/**
 * The docs/ files for `tag`: `{ files: Map<rel, Buffer>, documents }`.
 * `site`: either fresh guides from readSiteGuides (links rewritten here), or the
 * vendored entries of an existing SOURCES.json with their verified bytes.
 */
export function buildDocs({ root, tag, sha, version, fresh = null, vendored = [] }) {
  const minor = version.split('.').slice(0, 2).join('.');
  const site = fresh ?? vendored;
  const pathToSlug = new Map();
  for (const doc of site) pathToSlug.set(doc.upstreamPath, doc.slug);
  for (const doc of MONO_DOCS) pathToSlug.set(doc.path, doc.slug);
  const bundled = new Set(pathToSlug.values());
  if (bundled.size !== site.length + MONO_DOCS.length) throw new Error('two bundled documents share a slug or a source path');

  const docs = [];
  for (const doc of fresh ?? []) {
    // The site's snapshot must be the tag's file, byte for byte.
    if (git(root, ['cat-file', 'blob', `${sha}:${doc.upstreamPath}`]) !== doc.snapshot) {
      throw new Error(`${doc.sitePath} is not ${doc.upstreamPath} at ${tag}`);
    }
  }
  for (const doc of site) {
    const bytes = fresh
      ? Buffer.from(withNewline(rewriteLinks(doc.text, doc.upstreamPath, { tag, minor, pathToSlug, bundled, slug: doc.slug })))
      : doc.bytes;
    docs.push({
      slug: doc.slug,
      title: doc.title,
      bytes,
      source: {
        file: `${doc.slug}.md`,
        slug: doc.slug,
        title: doc.title,
        repo: SITE_REPO,
        ref: doc.siteCommit,
        path: doc.sitePath,
        upstream: { repo: FORMA_REPO, ref: tag, sha, path: doc.upstreamPath },
        transform: `${doc.curated ? "the site's curation from " + SITE_MANIFEST + ', then ' : ''}links rewritten`,
        ...(doc.note ? { note: doc.note } : {}),
        sha256: sha256(bytes),
        licence: LICENCE_SITE,
      },
    });
  }
  for (const doc of MONO_DOCS) {
    let text;
    try {
      text = git(root, ['cat-file', 'blob', `${sha}:${doc.path}`]);
    } catch {
      throw new Error(`${doc.path} does not exist at ${tag}`);
    }
    const bytes = Buffer.from(withNewline(rewriteLinks(text, doc.path, { tag, minor, pathToSlug, bundled, slug: doc.slug })));
    const h1 = outline(text).find((h) => h.level === 1);
    docs.push({
      slug: doc.slug,
      title: h1?.text ?? doc.slug,
      bytes,
      source: {
        file: `${doc.slug}.md`,
        slug: doc.slug,
        title: h1?.text ?? doc.slug,
        repo: FORMA_REPO,
        ref: tag,
        sha,
        path: doc.path,
        transform: 'links rewritten',
        sha256: sha256(bytes),
        licence: LICENCE_MONO,
      },
    });
  }

  const files = new Map();
  const index = { schema: INDEX_SCHEMA, forma_version: version, source_ref: tag, documents: [] };
  for (const doc of docs) {
    files.set(`docs/${doc.slug}.md`, doc.bytes);
    const text = doc.bytes.toString('utf8');
    const upstream = doc.source.upstream?.path ?? doc.source.path;
    index.documents.push({
      slug: doc.slug,
      title: doc.title,
      source: `forma@${tag}:${upstream}${doc.source.repo === SITE_REPO ? ` via getforma-site@${doc.source.ref.slice(0, 12)}` : ''}`,
      lines: text.split('\n').length - (text.endsWith('\n') ? 1 : 0),
      headings: outline(text).map(({ level, text: t, anchor, line, end }) => ({ level, text: t, anchor, line, end })),
    });
  }
  const sources = { schema: SOURCES_SCHEMA, forma_version: version, documents: docs.map((d) => d.source) };
  files.set('docs/index.json', Buffer.from(`${JSON.stringify(index)}\n`));
  files.set('docs/SOURCES.json', Buffer.from(`${JSON.stringify(sources, null, 2)}\n`));
  return { files, documents: docs.length };
}

/**
 * The vendored site guides of an existing bundle folder, each checked against
 * the sha256 docs/SOURCES.json records for it: `{ entries, problems }`. No
 * SOURCES.json yet gives no entries and no problems.
 */
export function readVendored(bundleDir, readFile) {
  let sources;
  try {
    sources = JSON.parse(readFile(path.join(bundleDir, 'docs', 'SOURCES.json')).toString('utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return { entries: [], problems: [] };
    return { entries: [], problems: [`docs/SOURCES.json: ${error.message}`] };
  }
  if (sources.schema !== SOURCES_SCHEMA || !Array.isArray(sources.documents)) {
    return { entries: [], problems: [`docs/SOURCES.json: not a ${SOURCES_SCHEMA} document`] };
  }
  const entries = [];
  const problems = [];
  for (const entry of sources.documents.filter((d) => d.repo === SITE_REPO)) {
    if (!SLUG.test(entry.slug) || entry.file !== `${entry.slug}.md` || typeof entry.upstream?.path !== 'string') {
      problems.push(`docs/SOURCES.json: bad entry ${JSON.stringify(entry.file)}`);
      continue;
    }
    let bytes;
    try {
      bytes = readFile(path.join(bundleDir, 'docs', entry.file));
    } catch {
      problems.push(`docs/${entry.file}: vendored guide missing; re-vendor with --vendor-site`);
      continue;
    }
    if (sha256(bytes) !== entry.sha256) {
      problems.push(`docs/${entry.file}: sha256 differs from docs/SOURCES.json; a vendored guide changes only by --vendor-site`);
      continue;
    }
    entries.push({
      slug: entry.slug,
      title: entry.title,
      upstreamPath: entry.upstream.path,
      sitePath: entry.path,
      siteCommit: entry.ref,
      curated: entry.transform.startsWith("the site's curation"),
      note: entry.note ?? null,
      bytes,
    });
  }
  return { entries, problems };
}

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------

/**
 * The recipes of an existing bundle folder: `{ entries: [{ name, bytes }], problems }`.
 * No recipes/ folder gives no entries and no problems; a recipe file that is
 * not one of RECIPES, or a missing one when the folder exists, is a problem.
 */
export function readRecipes(bundleDir, readdir, readFile) {
  let names;
  try {
    names = readdir(path.join(bundleDir, 'recipes'));
  } catch (error) {
    if (error?.code === 'ENOENT') return { entries: [], problems: [] };
    throw error;
  }
  const problems = [];
  const files = new Set(names.filter((n) => n !== 'index.json'));
  for (const file of files) {
    if (!file.endsWith('.md') || !RECIPES.includes(file.slice(0, -3))) problems.push(`recipes/${file}: not one of the recipes (${RECIPES.join(', ')})`);
  }
  const entries = [];
  for (const name of RECIPES) {
    if (!files.has(`${name}.md`)) {
      problems.push(`recipes/${name}.md: missing`);
      continue;
    }
    entries.push({ name, bytes: readFile(path.join(bundleDir, 'recipes', `${name}.md`)) });
  }
  return { entries, problems };
}

/** recipes/<name>.md and recipes/index.json for the given recipe entries. */
export function buildRecipes({ tag, version, entries }) {
  const files = new Map();
  if (!entries.length) return { files, documents: 0 };
  const index = { schema: INDEX_SCHEMA, forma_version: version, source_ref: tag, documents: [] };
  for (const { name, bytes } of entries) {
    const text = bytes.toString('utf8');
    if (!text.endsWith('\n') || text.includes('\r')) throw new Error(`recipes/${name}.md: LF line breaks and a final newline`);
    const headings = outline(text).map(({ level, text: t, anchor, line, end }) => ({ level, text: t, anchor, line, end }));
    const h1 = headings.find((h) => h.level === 1);
    if (!h1 || h1.line !== 1) throw new Error(`recipes/${name}.md: the first line must be its # title`);
    files.set(`recipes/${name}.md`, bytes);
    index.documents.push({
      slug: `${RECIPE_PREFIX}${name}`,
      title: h1.text,
      source: `@getforma/cli:knowledge/${version}/recipes/${name}.md (hand-written for create-app@${version})`,
      lines: text.split('\n').length - 1,
      headings,
    });
  }
  files.set('recipes/index.json', Buffer.from(`${JSON.stringify(index)}\n`));
  return { files, documents: entries.length };
}
