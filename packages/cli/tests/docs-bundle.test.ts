// `forma docs` and the 3.2.0 docs bundle (plan step 3.1, D48): the index fits
// 1,500 characters, sections and documents page at the renderer's cap with a
// cursor, search returns at most 10 hits in 1,500 characters, unknown slugs and
// anchors refuse with CLI-016, no intra-bundle link is dead, SOURCES.json holds
// the hash of every bundled file, --check catches a one-byte edit of a vendored
// guide, and every diagnostic code's doc pointer spans at most 60 lines: a
// section whose heading names the code, else the shortest section whose body
// mentions it, else the code's explain entry.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { CODES, CliRefusal } from '../src/core/codes.js';
import { commandTableProblems } from '../src/core/commands.js';
import { DOC_POINTER_MAX_LINES, docPointer, docsIndex } from '../src/core/docs.js';
import { loadBundle } from '../src/core/knowledge.js';
import { ANSWER_CAP, toJson, UNTRUSTED_BANNER } from '../src/core/render.js';
import {
  DOCS_SMALL_CAP,
  SEARCH_MAX_HITS,
  docsCommand,
  docsIndexAnswer,
  docsPage,
  docsSearch,
  docsText,
  resolveTarget,
} from '../src/commands/docs.js';
import { PACKAGE_DIR, REPO_ROOT } from '../scripts/bundle-knowledge.mjs';
import { bundleLinks, githubAnchor, MONO_DOCS, outline, SITE_REPO } from '../scripts/docs-bundle.mjs';
import { tempDir } from './fixtures.js';

const TAG = 'v3.2.0';
const SITE_COMMIT = 'd54aa3378735b123629199f8b2aac7d67fbe349e';
const BUNDLE_DIR = path.join(PACKAGE_DIR, 'knowledge', '3.2.0');
const DOCS = path.join(BUNDLE_DIR, 'docs');
const SCRIPT = path.join(PACKAGE_DIR, 'scripts', 'bundle-knowledge.mjs');
const bundle = loadBundle('3.2.0');
const index = docsIndex(bundle)!;
const sources = JSON.parse(readFileSync(path.join(DOCS, 'SOURCES.json'), 'utf8'));
const size = (data: Parameters<typeof docsText>[0]) => Math.max(toJson(data).length, docsText(data).length);
const tagPresent = spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${TAG}^{commit}`], { cwd: REPO_ROOT }).status === 0;
const skipTag = !tagPresent && process.env.CI !== 'true';

function capture() {
  let out = '';
  let err = '';
  return { stdout: { write: (c: string) => (out += c) }, stderr: { write: (c: string) => (err += c) }, out: () => out, err: () => err };
}

describe('the 3.2.0 docs bundle', () => {
  it('holds the 24 site guides and the mono docs, the slugs the agents block names', () => {
    const slugs = index.documents.map((d) => d.slug);
    expect(slugs).toHaveLength(26);
    const block = JSON.parse(readFileSync(path.join(PACKAGE_DIR, 'templates', 'docs-slugs.json'), 'utf8'));
    expect([...slugs].sort()).toEqual([...block.bundle].sort());
    expect(sources.documents.filter((d: { repo: string }) => d.repo === SITE_REPO)).toHaveLength(24);
    for (const doc of MONO_DOCS) expect(slugs).toContain(doc.slug);
  });

  it('SOURCES.json names every bundled file with the sha256 of its bytes, its ref and a licence note', () => {
    const files = sources.documents.map((d: { file: string }) => d.file).sort();
    const onDisk = index.documents.map((d) => `${d.slug}.md`).sort();
    expect(files).toEqual(onDisk);
    for (const entry of sources.documents) {
      const bytes = readFileSync(path.join(DOCS, entry.file));
      expect(createHash('sha256').update(bytes).digest('hex'), entry.file).toBe(entry.sha256);
      expect(entry.licence, entry.file).toMatch(/^MIT/);
      if (entry.repo === SITE_REPO) {
        expect(entry.ref).toBe(SITE_COMMIT);
        expect(entry.upstream).toMatchObject({ ref: TAG, sha: 'fc76ea8531f0e3a85d0224087384e41f52040e3c' });
      } else {
        expect([entry.ref, entry.sha]).toEqual([TAG, 'fc76ea8531f0e3a85d0224087384e41f52040e3c']);
      }
    }
  });

  it('indexes headings with GitHub-style anchors and line ranges that match the files', () => {
    expect(githubAnchor('BUILD-101 — Unrecognised call in the tree')).toBe('build-101--unrecognised-call-in-the-tree');
    expect(githubAnchor('The `h()` API: props & children')).toBe('the-h-api-props--children');
    for (const doc of index.documents) {
      const text = readFileSync(path.join(DOCS, `${doc.slug}.md`), 'utf8');
      expect(doc.headings, doc.slug).toEqual(outline(text));
      const anchors = doc.headings.map((h) => h.anchor);
      expect(new Set(anchors).size, doc.slug).toBe(anchors.length);
    }
  });

  it('has no dead intra-bundle link, and no link to the main branch', () => {
    const anchors = new Map(index.documents.map((d) => [d.slug, new Set(d.headings.map((h) => h.anchor))]));
    const bundled = new Set(anchors.keys());
    const dead: string[] = [];
    let links = 0;
    for (const doc of index.documents) {
      const text = readFileSync(path.join(DOCS, `${doc.slug}.md`), 'utf8');
      for (const link of bundleLinks(text, bundled)) {
        links++;
        if (link.unresolved || (link.anchor !== null && !anchors.get(link.slug)!.has(link.anchor))) {
          dead.push(`${doc.slug}.md:${link.line} -> ${link.slug}${link.anchor === null ? '' : `#${link.anchor}`}`);
        }
      }
      expect(text, doc.slug).not.toMatch(/github\.com\/getforma-dev\/forma\/(?:blob|tree)\/main\//);
    }
    expect(dead).toEqual([]);
    expect(links).toBeGreaterThan(50);
  });

  it.skipIf(skipTag)('links every unbundled repo file at the tag, to a path that exists there', () => {
    const tree = execFileSync('git', ['ls-tree', '-r', '--name-only', '--full-tree', TAG], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n');
    const files = new Set(tree);
    const missing: string[] = [];
    for (const doc of index.documents) {
      const text = readFileSync(path.join(DOCS, `${doc.slug}.md`), 'utf8');
      for (const m of text.matchAll(/https:\/\/github\.com\/getforma-dev\/forma\/(blob|tree)\/v3\.2\.0\/([^\s)>#"]*)/g)) {
        const p = decodeURI(m[2]);
        // GitHub serves a directory under blob/ too (it redirects to tree/).
        const ok = (m[1] === 'blob' && files.has(p)) || tree.some((f) => f.startsWith(p.endsWith('/') ? p : `${p}/`));
        if (!ok) missing.push(`${doc.slug}: ${m[0]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('forma docs', () => {
  it('is the read-only docs command, served by MCP as docs', () => {
    expect([docsCommand.name, docsCommand.mcpTool, docsCommand.positional]).toEqual(['docs', 'docs', 'target']);
    expect(docsCommand.caps).toEqual({ writes: false, execs: false });
    expect(commandTableProblems([docsCommand])).toEqual([]);
    expect(CODES['CLI-016']).toEqual({ meaning: 'Unknown docs slug or anchor', exit: 2, next: 'forma docs' });
  });

  it('lists every slug with its title within 1,500 characters', () => {
    const data = docsIndexAnswer(bundle);
    expect(Object.keys(data.documents)).toEqual(index.documents.map((d) => d.slug));
    expect(data.documents['native-subset']).toBe(index.documents.find((d) => d.slug === 'native-subset')!.title);
    expect(toJson(data).length).toBeLessThanOrEqual(DOCS_SMALL_CAP);
    expect(docsText(data).length).toBeLessThanOrEqual(DOCS_SMALL_CAP);
    expect(docsText(data)).toContain('routing: ');
  });

  it('gives a section by its anchor, starting at its heading', () => {
    const data = docsPage(bundle, 'native-subset#build-101--unrecognised-call-in-the-tree');
    expect(data.kind).toBe('section');
    expect(data.heading).toBe('BUILD-101 — Unrecognised call in the tree');
    expect(data.span).toEqual(data.lines);
    expect(data.truncated).toBe(false);
    expect(data.next).toEqual([]);
    expect(data.text.split('\n')[0]).toBe('### BUILD-101 — Unrecognised call in the tree');
    const text = docsText(data);
    expect(text.split('\n')[0]).toBe(UNTRUSTED_BANNER);
    // A .md suffix and an upper-case anchor name the same section.
    expect(docsPage(bundle, 'native-subset.md#BUILD-101--unrecognised-call-in-the-tree').lines).toEqual(data.lines);
  });

  it('pages a long document at the cap with a line cursor, every line once', () => {
    const doc = index.documents.find((d) => d.slug === 'islands')!;
    const file = readFileSync(path.join(DOCS, 'islands.md'), 'utf8').split('\n').slice(0, doc.lines);
    const seen: string[] = [];
    let cursor: number | undefined;
    let pages = 0;
    do {
      const data = docsPage(bundle, 'islands', cursor);
      pages++;
      expect(size(data)).toBeLessThanOrEqual(ANSWER_CAP);
      expect(data.lines[0]).toBe(cursor ?? 1);
      seen.push(...data.text.split('\n'));
      cursor = data.cursor;
      if (data.truncated) expect(data.next).toEqual([`forma docs islands --cursor ${cursor}`]);
    } while (cursor !== undefined);
    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(file.map((l) => l.trimEnd()));
  });

  it('pages within a section, and refuses a cursor outside it', () => {
    const doc = index.documents.find((d) => d.slug === 'core-api')!;
    const long = doc.headings.filter((h) => h.level === 2).sort((a, b) => b.end - b.line - (a.end - a.line))[0];
    const ref = `core-api#${long.anchor}`;
    const later = docsPage(bundle, ref, long.line + 3);
    expect(later.lines[0]).toBe(long.line + 3);
    expect(later.span).toEqual([long.line, long.end]);
    expect(() => docsPage(bundle, ref, long.end + 1)).toThrow(/outside lines/);
  });

  it('searches headings and text case-insensitively: at most 10 hits in 1,500 characters, each a section that resolves', () => {
    const data = docsSearch(bundle, 'createList');
    expect(data.total).toBeGreaterThan(SEARCH_MAX_HITS);
    expect(data.hits.length).toBeGreaterThan(0);
    expect(data.hits.length).toBeLessThanOrEqual(SEARCH_MAX_HITS);
    expect(size(data)).toBeLessThanOrEqual(DOCS_SMALL_CAP);
    expect(data.hits[0].ref).toBe('native-subset#build-107--createlist-the-compiler-cannot-walk');
    for (const hit of data.hits) {
      expect(() => resolveTarget(bundle, hit.ref), hit.ref).not.toThrow();
      expect(hit.snippet.toLowerCase(), hit.ref).toContain('createlist');
      expect(hit.snippet.length).toBeLessThanOrEqual(100);
    }
    expect(docsSearch(bundle, 'CREATELIST').hits).toEqual(data.hits);
    const none = docsSearch(bundle, 'zzqx-not-in-any-doc');
    expect([none.total, none.hits, none.next]).toEqual([0, [], ['forma docs']]);
  });

  it('refuses an unknown slug or anchor with CLI-016, whose next line names forma docs', async () => {
    for (const [target, next] of [
      ['nope', 'forma docs'],
      ['islands#nope', 'forma docs islands'],
      ['../../etc/passwd', 'forma docs'],
    ] as const) {
      let refusal: unknown;
      try {
        docsPage(bundle, target);
      } catch (err) {
        refusal = err;
      }
      expect(refusal, target).toBeInstanceOf(CliRefusal);
      expect((refusal as CliRefusal).code).toBe('CLI-016');
      expect((refusal as CliRefusal).next).toEqual([next]);
    }
    const io = capture();
    const exit = await run(['docs', 'nope\u001b[31m', '--json'], { cwd: tempDir(), reexec: false, stdout: io.stdout, stderr: io.stderr });
    expect(exit).toBe(2);
    const out = JSON.parse(io.out());
    expect([out.code, out.next]).toEqual(['CLI-016', ['forma docs']]);
    expect(io.out()).not.toContain('\u001b');
  });

  it('answers through the door, and refuses a slug with --search, or a cursor without a slug', async () => {
    const io = capture();
    expect(await run(['docs', 'routing', '--json'], { cwd: tempDir(), reexec: false, stdout: io.stdout, stderr: io.stderr })).toBe(0);
    expect(JSON.parse(io.out())).toMatchObject({ schema: 'forma-docs/1', kind: 'document', ref: 'routing', path: 'knowledge/3.2.0/docs/routing.md' });
    for (const argv of [['docs', 'routing', '--search', 'route'], ['docs', '--cursor', '3']]) {
      const bad = capture();
      expect(await run(argv, { cwd: tempDir(), reexec: false, stdout: bad.stdout, stderr: bad.stderr }), argv.join(' ')).toBe(2);
    }
  });

  it('passes bundle text through the renderer: escapes and invisible characters stripped, $ and backtick escaped in JSON', () => {
    const root = path.join(tempDir(), 'knowledge');
    cpSync(BUNDLE_DIR, path.join(root, '3.2.0'), { recursive: true });
    const file = path.join(root, '3.2.0', 'docs', 'routing.md');
    const lines = readFileSync(file, 'utf8').split('\n');
    lines[1] = 'evil \u001b[2J‮hidden​ $(touch pwned) `x`';
    writeFileSync(file, lines.join('\n'));
    const copy = loadBundle('3.2.0', root);
    const data = docsPage(copy, 'routing');
    expect(data.text.split('\n')[1]).toBe('evil hidden $(touch pwned) `x`');
    expect(toJson(data)).not.toMatch(/[$`\u001b‮​]/);
    expect(docsText(data)).not.toMatch(/[\u001b‮​]/);
  });
});

describe('doc pointers', () => {
  const names = (code: string) => new RegExp(`(?:^|[^A-Za-z0-9_-])${code}(?:$|[^A-Za-z0-9_-])`);
  const short = (h: { line: number; end: number }) => h.end - h.line + 1 <= DOC_POINTER_MAX_LINES;

  it(`point every catalogue code at at most ${DOC_POINTER_MAX_LINES} bundled lines: a heading, else a body mention, else its explain entry`, () => {
    const diagnostics = readFileSync(path.join(BUNDLE_DIR, 'diagnostics.json'), 'utf8').split('\n');
    const texts = new Map(index.documents.map((d) => [d.slug, readFileSync(path.join(DOCS, `${d.slug}.md`), 'utf8').split('\n')]));
    const counts = { heading: 0, body: 0, explain: 0 };
    for (const row of bundle.diagnostics.codes) {
      const p = docPointer(bundle, row.code)!;
      expect(p, row.code).not.toBeNull();
      const [first, last] = p.lines;
      expect(last - first + 1, row.code).toBeLessThanOrEqual(DOC_POINTER_MAX_LINES);
      expect(first, row.code).toBeGreaterThanOrEqual(1);
      const re = names(row.code);
      const headed = index.documents.flatMap((d) => d.headings.filter((h) => short(h) && re.test(h.text)));
      const mentioned = index.documents.flatMap((d) =>
        d.headings.filter((h) => short(h) && texts.get(d.slug)!.slice(h.line, h.end).some((l) => re.test(l))),
      );
      if (p.see.startsWith('forma docs ')) {
        const ref = p.see.slice('forma docs '.length);
        const target = resolveTarget(bundle, ref);
        const span = target.heading!.end - target.heading!.line + 1;
        expect(p.path).toBe(`knowledge/3.2.0/docs/${target.doc.slug}.md`);
        expect([target.heading!.line, target.heading!.end]).toEqual(p.lines);
        if (headed.length) {
          counts.heading++;
          expect(target.heading!.text, row.code).toMatch(re);
          for (const h of headed) expect(span, row.code).toBeLessThanOrEqual(h.end - h.line + 1);
        } else {
          counts.body++;
          expect(texts.get(target.doc.slug)!.slice(first, last).some((l) => re.test(l)), row.code).toBe(true);
          for (const h of mentioned) expect(span, row.code).toBeLessThanOrEqual(h.end - h.line + 1);
        }
      } else {
        counts.explain++;
        expect([headed, mentioned], row.code).toEqual([[], []]);
        expect(p.see).toBe(`forma explain ${row.code}`);
        expect(p.path).toBe('knowledge/3.2.0/diagnostics.json');
        expect(diagnostics.slice(first - 1, last).join('\n'), row.code).toContain(`"code": "${row.code}"`);
      }
    }
    // At this writing, of 180 codes (144 before FORMA-388 added 36 runtime
    // codes): the 75 BUILD codes and FORMA_E_MOUNT_SSR have a section by
    // heading, 81 more by a body mention (BIND-101..109 in
    // diagnostics#declared-handler-diagnostics-forma-102 among them), 23 fall
    // back to their explain entry.
    expect(counts).toEqual({ heading: 76, body: 81, explain: 23 });
    expect(docPointer(bundle, 'BIND-101')!.see).toBe('forma docs diagnostics#declared-handler-diagnostics-forma-102');
    expect(docPointer(bundle, 'NOPE-999')).toBeNull();
  });

  function syntheticBundle(sections: string[]) {
    const root = path.join(tempDir(), 'knowledge');
    const dir = path.join(root, '3.2.0');
    cpSync(BUNDLE_DIR, dir, { recursive: true });
    const text = `# Synthetic\n\n${sections.join('\n')}\n`;
    mkdirSync(path.join(dir, 'docs'), { recursive: true });
    writeFileSync(path.join(dir, 'docs', 'synthetic.md'), text);
    const synthetic = { slug: 'synthetic', title: 'Synthetic', source: 'test', lines: text.split('\n').length, headings: outline(text) };
    writeFileSync(path.join(dir, 'docs', 'index.json'), JSON.stringify({ ...index, documents: [synthetic] }));
    return loadBundle('3.2.0', root);
  }
  const section = (heading: string, lines: number, mention = '') =>
    [heading, ...Array.from({ length: lines - 1 }, (_, i) => (i === 1 ? `text ${mention}` : 'text'))].join('\n');

  it('falls back to the explain entry when the only section for a code is 61 lines or more', () => {
    const byHeading = syntheticBundle([section('## BIND-101 long', 61)]);
    expect(docPointer(byHeading, 'BIND-101')!.see).toBe('forma explain BIND-101');
    const byBody = syntheticBundle([section('## Long', 61, 'BIND-101')]);
    expect(docPointer(byBody, 'BIND-101')!.see).toBe('forma explain BIND-101');
    const huge = syntheticBundle([section('## BIND-101 huge', 200, 'BIND-101')]);
    expect(docPointer(huge, 'BIND-101')!.see).toBe('forma explain BIND-101');
  });

  it('takes a 60-line section, a heading before a shorter body mention, and the shortest body mention', () => {
    const exact = syntheticBundle([section('## BIND-101 exact', 60)]);
    expect(docPointer(exact, 'BIND-101')).toMatchObject({ see: 'forma docs synthetic#bind-101-exact', lines: [3, 62] });
    const order = syntheticBundle([section('## Short', 3, 'BIND-101'), section('## BIND-101 named', 40)]);
    expect(docPointer(order, 'BIND-101')!.see).toBe('forma docs synthetic#bind-101-named');
    const shortest = syntheticBundle([section('## Longer', 30, 'BIND-101'), section('## Shorter', 5, 'BIND-101'), section('## None', 3)]);
    expect(docPointer(shortest, 'BIND-101')!.see).toBe('forma docs synthetic#shorter');
    // BIND-1010 and XBIND-101 do not mention BIND-101.
    const near = syntheticBundle([section('## Near', 5, 'BIND-1010 XBIND-101')]);
    expect(docPointer(near, 'BIND-101')!.see).toBe('forma explain BIND-101');
  });
});

describe("the plan's literal limits", () => {
  // Plan §6 and step 3.1: the literals, not the modules' own constants, so a
  // bumped constant fails here.
  it('caps the docs index and search at 1500 characters, search at 10 hits, pages at 12000, pointers at 60 lines', () => {
    expect(DOCS_SMALL_CAP).toBe(1500);
    expect(SEARCH_MAX_HITS).toBe(10);
    expect(ANSWER_CAP).toBe(12000);
    expect(DOC_POINTER_MAX_LINES).toBe(60);
  });
});

describe.skipIf(skipTag)('bundle-knowledge --check and the vendored guides', () => {
  it('--check passes on the committed bundle and fails on a one-byte edit of a vendored guide', () => {
    const clean = spawnSync(process.execPath, [SCRIPT, '--tag', TAG, '--check'], { encoding: 'utf8' });
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stdout).toContain('26 docs');

    const copy = path.join(tempDir(), '3.2.0');
    cpSync(BUNDLE_DIR, copy, { recursive: true });
    const guide = path.join(copy, 'docs', 'islands.md');
    const bytes = readFileSync(guide);
    bytes[10] = bytes[10] === 0x61 ? 0x62 : 0x61;
    writeFileSync(guide, bytes);
    const dirty = spawnSync(process.execPath, [SCRIPT, '--tag', TAG, '--check', '--dir', copy], { encoding: 'utf8' });
    expect(dirty.status).toBe(1);
    expect(dirty.stderr).toContain('docs/islands.md: sha256 differs from docs/SOURCES.json');
  });

  it('--check fails on an edited mono doc, which it regenerates from the tag', () => {
    const copy = path.join(tempDir(), '3.2.0');
    cpSync(BUNDLE_DIR, copy, { recursive: true });
    writeFileSync(path.join(copy, 'docs', 'routing.md'), `${readFileSync(path.join(copy, 'docs', 'routing.md'), 'utf8')} `);
    const dirty = spawnSync(process.execPath, [SCRIPT, '--tag', TAG, '--check', '--dir', copy], { encoding: 'utf8' });
    expect(dirty.status).toBe(1);
    expect(dirty.stderr).toContain('docs/routing.md: differs from the regeneration');
  });

  it('refuses --vendor-site without --commit, and with --check', () => {
    for (const args of [['--vendor-site', '/x'], ['--vendor-site', '/x', '--commit', 'abc', '--check']]) {
      const bad = spawnSync(process.execPath, [SCRIPT, '--tag', TAG, ...args], { encoding: 'utf8' });
      expect(bad.status, args.join(' ')).toBe(2);
    }
  });
});
