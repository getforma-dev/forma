#!/usr/bin/env node
// Checks the portable forma-stack skill (plan step K.5).
//
//   node scripts/check-skill.mjs [path/to/SKILL.md]   default: skills/forma-stack/SKILL.md
//
// The skill must have YAML frontmatter with `name` (forma-stack) and a non-empty
// `description`, be at most 150 lines, name no /Users/ or home path, and every
// https://getforma.dev/docs/<minor>/<slug> URL must use a slug from
// templates/docs-slugs.json "site" (the site's `agents` page is the one extra
// page allowed: the v0 block lives there). Exit 0 pass, 1 fail, 2 bad arguments.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MAX_LINES = 150;
const EXTRA_PAGES = ['agents'];
const HOME_PATH = /\/Users\/|\/home\/[a-z_][\w-]*\/|~\/|[A-Za-z]:\\Users\\/;
const DOCS_URL = /https:\/\/getforma\.dev\/docs\/([^/\s)`'"]*)\/?([^\s)`'"<>]*)/g;

/** @returns {{ problems: string[], lines: number }} */
export function checkSkill(source, { slugs }) {
  const problems = [];
  const text = source.replace(/\r\n/g, '\n');
  const lines = text.replace(/\n$/, '').split('\n');
  if (lines.length > MAX_LINES) problems.push(`skill is ${lines.length} lines; the limit is ${MAX_LINES}`);

  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!fm) {
    problems.push('missing frontmatter (--- block at the top)');
  } else {
    const field = (k) => {
      const m = new RegExp(`^${k}:[ \\t]*(.*)$`, 'm').exec(fm[1]);
      return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
    };
    if (field('name') !== 'forma-stack') problems.push('frontmatter name must be forma-stack');
    if (!field('description')) problems.push('frontmatter description is missing or empty');
  }

  lines.forEach((l, i) => {
    if (HOME_PATH.test(l)) problems.push(`line ${i + 1}: workstation or home path`);
  });

  const known = new Set([...slugs, ...EXTRA_PAGES]);
  lines.forEach((l, i) => {
    for (const m of l.matchAll(DOCS_URL)) {
      const slug = m[2].replace(/[#?].*$/, '').replace(/\.md$/, '').replace(/\/$/, '');
      if (m[2] === '' && l[m.index + m[0].length] === '<') continue; // the <slug> placeholder
      if (!/^\d+\.\d+$/.test(m[1])) problems.push(`line ${i + 1}: docs URL without a version: ${m[0]}`);
      else if (!known.has(slug)) problems.push(`line ${i + 1}: unknown docs slug "${slug}"`);
    }
  });
  return { problems, lines: lines.length };
}

function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (argv.length > 1) {
    console.error('usage: check-skill.mjs [path/to/SKILL.md]');
    return 2;
  }
  const file = argv[0] ? path.resolve(argv[0]) : path.join(root, 'skills/forma-stack/SKILL.md');
  const slugs = JSON.parse(readFileSync(path.join(root, 'templates/docs-slugs.json'), 'utf8')).site;
  const { problems, lines } = checkSkill(readFileSync(file, 'utf8'), { slugs });
  if (problems.length) {
    for (const p of problems) console.error(`check-skill: ${p}`);
    return 1;
  }
  console.log(`check-skill: ok (${lines} lines)`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
