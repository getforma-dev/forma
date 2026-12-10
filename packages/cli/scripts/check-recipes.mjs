#!/usr/bin/env node
// Checks the recipes (plan §6 "Recipes", step 3.4): knowledge/<version>/recipes/<name>.md.
//
//   node scripts/check-recipes.mjs [bundle folder]   default: knowledge/3.2.0
//
// Each recipe must:
//   - be at most RECIPE_MAX_TOKENS tokens, estimated as ceil(characters / 4)
//     (characters are Unicode code points; the repository has no tokenizer);
//   - have only links that resolve: a bundled doc slug (`islands`,
//     `islands#anchor`), another recipe (`recipes/<name>`), a site page
//     (https://getforma.dev/docs/<minor>/<slug>/, slug from
//     templates/docs-slugs.json "site") or a monorepo file at the tag
//     (https://github.com/getforma-dev/forma/blob/v<version>/<path>); every
//     `forma docs <slug>` it names resolves too;
//   - name no command outside CLI_COMMANDS, the commands of @getforma/cli 3.2.1;
//   - name its target template on a `Template: <name>` line (code recipes), or
//     every template on a `Templates:` line (testing, deploy).
//
// Exit 0 pass, 1 fail, 2 bad arguments.
//
// Verified by: tests/recipes.test.ts

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fencedLines, RECIPE_PREFIX, RECIPES } from './docs-bundle.mjs';

export const RECIPE_MAX_TOKENS = 1200;
/** The commands of @getforma/cli 3.2.1 (plan §9); `forma add` is 3.2.3 and is never named. */
export const CLI_COMMANDS = Object.freeze(['check', 'verify', 'explain', 'docs', 'info', 'agents', 'new']);
export const TEMPLATES = Object.freeze(['minimal', 'native-router', 'dashboard']);
/** The template each code recipe targets; the others (testing, deploy) cover all three. */
export const RECIPE_TEMPLATE = Object.freeze({
  'add-page': 'minimal',
  'add-island': 'minimal',
  'add-prop-field': 'minimal',
  'add-layout': 'native-router',
  'form-post': 'minimal',
  'browser-page': 'dashboard',
});

const SITE_DOCS = /^https:\/\/getforma\.dev\/docs\/(\d+\.\d+)\/([a-z0-9-]+)\/?(?:\.md)?(?:#.*)?$/;
const REPO_BLOB = /^https:\/\/github\.com\/getforma-dev\/forma\/blob\/([^/]+)\/([^#]+)(?:#.*)?$/;
const INLINE_LINK = /\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g;
const COMMAND = /(?<![\w./@-])forma\s+([a-z][\w-]*)/g;
const PACKAGE_COMMAND = /@getforma\/cli(?:@[\w.-]+)?\s+([a-z][\w-]*)/g;
const DOCS_MENTION = /(?<![\w./@-])forma docs ([a-z0-9][\w/#.-]*)/g;

/** The estimate the budget uses: ceil(code points / 4). */
export function estimateTokens(text) {
  return Math.ceil(Array.from(text).length / 4);
}

const withoutCodeSpans = (line) => line.replace(/(`+)[\s\S]*?\1/g, '');

/**
 * Problems with one recipe (empty when it passes).
 * ctx: { version, docs: Map<slug, Set<anchor>>, recipes: Map<name, Set<anchor>>,
 *        siteSlugs: Set<slug>, repoFileExists?: (ref, decodedPath) => boolean | null }
 */
export function checkRecipe(name, text, ctx) {
  const problems = [];
  const minor = ctx.version.split('.').slice(0, 2).join('.');
  const tokens = estimateTokens(text);
  if (tokens > RECIPE_MAX_TOKENS) problems.push(`${name}: about ${tokens} tokens; the limit is ${RECIPE_MAX_TOKENS}`);

  const resolveSlug = (target) => {
    const [slug, anchor] = target.replace(/\.md(?=#|$)/, '').split('#');
    const anchors = slug.startsWith(RECIPE_PREFIX) ? ctx.recipes.get(slug.slice(RECIPE_PREFIX.length)) : ctx.docs.get(slug);
    if (!anchors) return `no document ${slug}`;
    if (anchor !== undefined && anchor !== '' && !anchors.has(anchor.toLowerCase())) return `no section #${anchor} in ${slug}`;
    return null;
  };

  fencedLines(text).forEach(({ text: line, code }, i) => {
    if (code) return;
    for (const m of withoutCodeSpans(line).matchAll(INLINE_LINK)) {
      const dest = m[1];
      const at = `${name}:${i + 1}`;
      const site = SITE_DOCS.exec(dest);
      const blob = REPO_BLOB.exec(dest);
      if (site) {
        if (site[1] !== minor) problems.push(`${at}: site link to docs ${site[1]}, not ${minor}: ${dest}`);
        else if (!ctx.siteSlugs.has(site[2])) problems.push(`${at}: unknown site docs slug ${site[2]}`);
      } else if (blob) {
        if (blob[1] !== `v${ctx.version}`) problems.push(`${at}: repository link to ${blob[1]}, not v${ctx.version}: ${dest}`);
        else {
          let file = null;
          try {
            file = decodeURI(blob[2]);
          } catch {
            problems.push(`${at}: repository link with a malformed % escape: ${dest}`);
          }
          if (file !== null && ctx.repoFileExists && ctx.repoFileExists(blob[1], file) === false) problems.push(`${at}: ${blob[2]} does not exist at ${blob[1]}`);
        }
      } else if (/^[a-z][a-z0-9+.-]*:/i.test(dest)) {
        problems.push(`${at}: link outside the docs, the site's ${minor} docs and blob/v${ctx.version}: ${dest}`);
      } else {
        const why = resolveSlug(dest);
        if (why) problems.push(`${at}: dead link ${dest} (${why})`);
      }
    }
  });

  text.split('\n').forEach((line, i) => {
    const at = `${name}:${i + 1}`;
    for (const re of [COMMAND, PACKAGE_COMMAND]) {
      for (const m of line.matchAll(re)) {
        if (!CLI_COMMANDS.includes(m[1])) problems.push(`${at}: names \`forma ${m[1]}\`, not a command of @getforma/cli 3.2.1 (${CLI_COMMANDS.join(', ')})`);
      }
    }
    for (const m of line.matchAll(DOCS_MENTION)) {
      const target = m[1].replace(/[.,;:]+$/, '');
      const why = resolveSlug(target);
      if (why) problems.push(`${at}: \`forma docs ${target}\` does not resolve (${why})`);
    }
  });

  const expected = RECIPE_TEMPLATE[name];
  if (expected) {
    const named = /^Template: ([a-z-]+)/m.exec(text)?.[1];
    if (!named) problems.push(`${name}: no "Template: <name>" line naming its target template`);
    else if (named !== expected) problems.push(`${name}: names template ${named}; it targets ${expected}`);
  } else {
    const line = /^Templates: (.*)$/m.exec(text)?.[1] ?? '';
    const missing = TEMPLATES.filter((t) => !new RegExp(`(^|[^\\w-])${t}([^\\w-]|$)`).test(line));
    if (missing.length) problems.push(`${name}: its "Templates:" line does not name ${missing.join(', ')}`);
  }
  return problems;
}

const anchorsOf = (index) => new Map((index?.documents ?? []).map((d) => [d.slug, new Set(d.headings.map((h) => h.anchor))]));

/** The context checkRecipe needs, read from a bundle folder and the package. */
export function recipeContext(bundleDir, packageDir) {
  const read = (rel) => JSON.parse(readFileSync(path.join(bundleDir, rel), 'utf8'));
  const docsIndex = read('docs/index.json');
  const recipes = new Map(
    [...anchorsOf(read('recipes/index.json'))].map(([slug, anchors]) => [slug.slice(RECIPE_PREFIX.length), anchors]),
  );
  const siteSlugs = new Set(JSON.parse(readFileSync(path.join(packageDir, 'templates', 'docs-slugs.json'), 'utf8')).site);
  const repoRoot = path.resolve(packageDir, '..', '..');
  const repoFileExists = (ref, file) => {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${ref}^{commit}`], { cwd: repoRoot, stdio: 'ignore' });
    } catch {
      return null; // the tag is not in this clone: cannot tell
    }
    try {
      execFileSync('git', ['cat-file', '-e', `refs/tags/${ref}:${file}`], { cwd: repoRoot, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  return { version: docsIndex.forma_version, docs: anchorsOf(docsIndex), recipes, siteSlugs, repoFileExists };
}

/** Every problem with the recipes of a bundle folder. */
export function checkRecipes(bundleDir, packageDir) {
  const ctx = recipeContext(bundleDir, packageDir);
  const problems = [];
  const names = [...ctx.recipes.keys()];
  if (names.join(' ') !== RECIPES.join(' ')) problems.push(`recipes/index.json lists ${names.join(', ')}; expected ${RECIPES.join(', ')}`);
  for (const name of RECIPES) {
    let text;
    try {
      text = readFileSync(path.join(bundleDir, 'recipes', `${name}.md`), 'utf8');
    } catch {
      problems.push(`${name}: recipes/${name}.md is missing`);
      continue;
    }
    problems.push(...checkRecipe(name, text, ctx));
  }
  return problems;
}

function main(argv) {
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (argv.length > 1) {
    console.error('usage: check-recipes.mjs [bundle folder]');
    return 2;
  }
  const bundleDir = path.resolve(argv[0] ?? path.join(packageDir, 'knowledge', '3.2.0'));
  const problems = checkRecipes(bundleDir, packageDir);
  if (problems.length) {
    for (const p of problems) console.error(`check-recipes: ${p}`);
    return 1;
  }
  const sizes = RECIPES.map((n) => `${n} ${estimateTokens(readFileSync(path.join(bundleDir, 'recipes', `${n}.md`), 'utf8'))}`);
  console.log(`check-recipes: ok (${RECIPES.length} recipes; tokens, ceil(chars/4): ${sizes.join(', ')})`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
