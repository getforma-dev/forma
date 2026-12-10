#!/usr/bin/env node
// Checks the managed AGENTS.md block (plan step K.4, Appendix A).
//
//   node scripts/check-block.mjs          templates/agents-block.md (the 3.2.1 block)
//   node scripts/check-block.mjs --v0     templates/agents-block.v0.md (agents page v0)
//   node scripts/check-block.mjs --file <path> [--v0]
//
// The block must be at most 4,800 characters and its docs index (from the
// "## 5. Docs" heading to the END marker) at most 1,500; it opens with one BEGIN
// marker carrying the version stamp (`3.2.0 cli=<this package's version>`, or
// `3.2.0 v0`) and closes with one END marker; every docs slug it names is in
// templates/docs-slugs.json (the v0 block against `site`, the pages getforma.dev
// serves; the CLI block against `bundle`, the docs the CLI ships), and the index
// lists each of them once; in v0 every
// URL is https://getforma.dev/docs/<minor>/<slug>.md (or that page's anchor)
// with a known slug. Characters are Unicode code points, newlines LF.
// Exit 0 when the block passes, 1 when it does not, 2 on bad arguments.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LIMITS = Object.freeze({ block: 4800, docsIndex: 1500 });

const BEGIN = /^<!-- BEGIN:forma-agent-rules (\d+\.\d+\.\d+) (?:cli=(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)|(v0)) -->$/;
const END = '<!-- END:forma-agent-rules -->';
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

const chars = (s) => [...s].length;

/**
 * @param {string} source the block file's text
 * @param {{ v0: boolean, slugs: string[], cliVersion: string }} opts
 * @returns {{ problems: string[], stats: { chars: number, docsIndex: number, listed: number } }}
 */
export function checkBlock(source, { v0, slugs, cliVersion }) {
  const problems = [];
  const known = new Set(slugs);
  const text = `${source.replace(/\r\n/g, '\n').trimEnd()}\n`;
  const lines = text.slice(0, -1).split('\n');
  const stats = { chars: chars(text), docsIndex: 0, listed: 0 };

  if (stats.chars > LIMITS.block) problems.push(`block is ${stats.chars} characters; the limit is ${LIMITS.block}`);

  // Markers and the version stamp.
  const begins = lines.filter((l) => l.includes('BEGIN:forma-agent-rules'));
  const ends = lines.filter((l) => l.includes('END:forma-agent-rules') && !l.includes('BEGIN:'));
  if (begins.length !== 1) problems.push(`expected one BEGIN marker, found ${begins.length}`);
  if (ends.length !== 1) problems.push(`expected one END marker, found ${ends.length}`);
  if (lines.at(-1) !== END) problems.push(`the last line must be exactly ${END}`);
  const stamp = BEGIN.exec(lines[0]);
  let framework = null;
  if (!stamp) {
    problems.push('the first line must be <!-- BEGIN:forma-agent-rules X.Y.Z cli=X.Y.Z --> (or X.Y.Z v0)');
  } else {
    framework = stamp[1];
    if (v0 && !stamp[3]) problems.push('a v0 block must be stamped "v0", not cli=');
    if (!v0 && stamp[3]) problems.push('the CLI block must be stamped cli=<version>, not v0');
    if (!v0 && stamp[2] && stamp[2] !== cliVersion) {
      problems.push(`stamp cli=${stamp[2]} differs from this package's version ${cliVersion}`);
    }
    const mm = (v) => v.split('.').slice(0, 2).join('.');
    if (mm(framework) !== mm(cliVersion)) problems.push(`stamped Forma ${framework} is not this CLI's minor (${mm(cliVersion)})`);
    if (lines[1] !== `# Forma ${framework} rules for coding agents`) {
      problems.push(`the second line must be "# Forma ${framework} rules for coding agents"`);
    }
  }
  const minor = framework ? framework.split('.').slice(0, 2).join('.') : null;
  const docsBase = `https://getforma.dev/docs/${minor}/`;

  // The docs index.
  const heads = lines.map((l, i) => [l, i]).filter(([l]) => l.startsWith('## 5. Docs'));
  if (heads.length !== 1) {
    problems.push(`expected one "## 5. Docs" heading, found ${heads.length}`);
  } else {
    const start = heads[0][1];
    const endAt = lines.lastIndexOf(END) === -1 ? lines.length : lines.lastIndexOf(END);
    const index = lines.slice(start, endAt);
    stats.docsIndex = chars(`${index.join('\n')}\n`);
    if (stats.docsIndex > LIMITS.docsIndex) {
      problems.push(`docs index is ${stats.docsIndex} characters; the limit is ${LIMITS.docsIndex}`);
    }
    const listed = new Map();
    for (const line of index.slice(1)) {
      if (line.trim() === '') continue;
      const m = /^([a-z]+): (\S.*)$/.exec(line);
      if (!m) {
        problems.push(`docs index line is not "group: entries": ${line}`);
        continue;
      }
      for (const token of m[2].split(' ')) {
        let slug = token;
        if (v0) {
          const url = token.startsWith(docsBase) && token.endsWith('.md') ? token.slice(docsBase.length, -3) : null;
          if (url === null) {
            problems.push(`v0 docs index entry is not ${docsBase}<slug>.md: ${token}`);
            continue;
          }
          slug = url;
        }
        if (!SLUG.test(slug) || !known.has(slug)) problems.push(`unknown docs slug: ${slug}`);
        listed.set(slug, (listed.get(slug) ?? 0) + 1);
      }
    }
    stats.listed = listed.size;
    for (const [slug, n] of listed) if (n > 1) problems.push(`docs slug listed ${n} times: ${slug}`);
    // The v0 block is the site's agents page, so it does not list itself.
    for (const slug of known) if (!listed.has(slug) && !(v0 && slug === 'agents')) problems.push(`docs index does not list ${slug}`);
  }

  // Slugs named in the text ("docs `html-runtime`").
  for (const m of text.matchAll(/\bdocs `([^`]+)`/g)) {
    if (!known.has(m[1])) problems.push(`unknown docs slug in the text: ${m[1]}`);
  }

  // URLs: only getforma.dev docs pages (or their anchors) with known slugs; the
  // `<slug>.md` pattern itself may be written out.
  for (const m of text.matchAll(/https?:\/\/(?:<[a-z]+>|[^\s`)\]<>"])+/g)) {
    const url = m[0];
    if (minor === null || !url.startsWith(docsBase)) {
      problems.push(`URL outside ${docsBase ?? 'the docs'}: ${url}`);
      continue;
    }
    const rest = url.slice(docsBase.length);
    const page = /^([^/#]+)\.md$/.exec(rest);
    const anchor = /^([^/#]+)\/#(?:<code>|[A-Za-z0-9-]+)$/.exec(rest);
    const slug = page?.[1] ?? anchor?.[1];
    if (slug === undefined) problems.push(`URL is not ${docsBase}<slug>.md or a page anchor: ${url}`);
    else if (slug !== '<slug>' && !known.has(slug)) problems.push(`URL names an unknown docs slug: ${url}`);
    else if (slug === '<slug>' && !page) problems.push(`placeholder URL must be ${docsBase}<slug>.md: ${url}`);
  }
  return { problems, stats };
}

function main(argv) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pkgDir = path.resolve(here, '..');
  let v0 = false;
  let file = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--v0') v0 = true;
    else if (argv[i] === '--file' && argv[i + 1]) file = argv[++i];
    else {
      console.error(`check-block: unknown argument ${argv[i]}\nusage: node scripts/check-block.mjs [--v0] [--file <path>]`);
      return 2;
    }
  }
  file ??= path.join(pkgDir, 'templates', v0 ? 'agents-block.v0.md' : 'agents-block.md');
  const slugsJson = JSON.parse(readFileSync(path.join(pkgDir, 'templates', 'docs-slugs.json'), 'utf8'));
  const slugs = v0 ? slugsJson.site : slugsJson.bundle;
  const { version } = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const { problems, stats } = checkBlock(readFileSync(file, 'utf8'), { v0, slugs, cliVersion: version });
  const name = path.relative(process.cwd(), file) || file;
  if (problems.length > 0) {
    console.error(`check-block: ${name} fails:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    return 1;
  }
  console.log(
    `check-block: ${name} passes: ${stats.chars} of ${LIMITS.block} characters, docs index ${stats.docsIndex} of ${LIMITS.docsIndex}, ${stats.listed} known slugs listed`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
