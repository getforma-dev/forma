// The recipes (plan §6 "Recipes", step 3.4): exactly eight, each at most 1,200
// tokens (ceil(chars/4)), every link and `forma docs` slug resolving, no
// command outside @getforma/cli 3.2.1, code recipes naming their target
// template; served by `forma docs recipes/<name>` with headings and anchors,
// listed by `forma docs recipes`, found by `forma docs --search`; carried by
// the bundle generator, whose --check catches an edited recipe.

import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { CliRefusal } from '../src/core/codes.js';
import { docsIndex, recipesIndex } from '../src/core/docs.js';
import { loadBundle } from '../src/core/knowledge.js';
import { toJson } from '../src/core/render.js';
import { DOCS_SMALL_CAP, docsIndexAnswer, docsPage, docsSearch, docsText, recipesIndexAnswer } from '../src/commands/docs.js';
import { checkBundle, PACKAGE_DIR, REPO_ROOT } from '../scripts/bundle-knowledge.mjs';
import { outline, RECIPES } from '../scripts/docs-bundle.mjs';
import {
  checkRecipe,
  checkRecipes,
  CLI_COMMANDS,
  estimateTokens,
  RECIPE_MAX_TOKENS,
  RECIPE_TEMPLATE,
  recipeContext,
} from '../scripts/check-recipes.mjs';
import { tempDir } from './fixtures.js';

const TAG = 'v3.2.0';
const BUNDLE_DIR = path.join(PACKAGE_DIR, 'knowledge', '3.2.0');
const RECIPES_DIR = path.join(BUNDLE_DIR, 'recipes');
const bundle = loadBundle('3.2.0');
const ctx = recipeContext(BUNDLE_DIR, PACKAGE_DIR);
const recipeText = (name: string) => readFileSync(path.join(RECIPES_DIR, `${name}.md`), 'utf8');
const tagPresent = spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${TAG}^{commit}`], { cwd: REPO_ROOT }).status === 0;
const skipTag = !tagPresent && process.env.CI !== 'true';

function capture() {
  let out = '';
  let err = '';
  return { stdout: { write: (c: string) => (out += c) }, stderr: { write: (c: string) => (err += c) }, out: () => out, err: () => err };
}

describe('the eight recipes', () => {
  it('are exactly add-page, add-island, add-prop-field, add-layout, form-post, browser-page, testing and deploy', () => {
    expect(RECIPES).toEqual(['add-page', 'add-island', 'add-prop-field', 'add-layout', 'form-post', 'browser-page', 'testing', 'deploy']);
    expect(recipesIndex(bundle)!.documents.map((d) => d.slug)).toEqual(RECIPES.map((n: string) => `recipes/${n}`));
    expect(CLI_COMMANDS).toEqual(['check', 'verify', 'explain', 'docs', 'info', 'agents', 'new', 'add']);
  });

  it('each passes the validator: budget, links, commands and target template', () => {
    expect(checkRecipes(BUNDLE_DIR, PACKAGE_DIR)).toEqual([]);
    for (const name of RECIPES) {
      const text = recipeText(name);
      expect(estimateTokens(text), name).toBeLessThanOrEqual(RECIPE_MAX_TOKENS);
      expect(estimateTokens(text), name).toBe(Math.ceil(Array.from(text).length / 4));
      const template = (RECIPE_TEMPLATE as Record<string, string>)[name];
      if (template) expect(text, name).toMatch(new RegExp(`^Template: ${template}\\b`, 'm'));
    }
  });

  it('index headings and line ranges that match the files', () => {
    for (const doc of recipesIndex(bundle)!.documents) {
      const text = readFileSync(path.join(RECIPES_DIR, `${doc.slug.slice('recipes/'.length)}.md`), 'utf8');
      expect(doc.lines, doc.slug).toBe(text.split('\n').length - 1);
      expect(doc.headings, doc.slug).toEqual(outline(text).map(({ level, text: t, anchor, line, end }: { level: number; text: string; anchor: string; line: number; end: number }) => ({ level, text: t, anchor, line, end })));
      expect(doc.headings[0]).toMatchObject({ level: 1, line: 1 });
    }
  });
});

describe('the recipe validator', () => {
  const good = recipeText('add-page');
  const problems = (text: string, name = 'add-page') => checkRecipe(name, text, ctx);

  it('refuses a recipe over 1,200 tokens', () => {
    expect(problems(`${good}${'x'.repeat(4 * RECIPE_MAX_TOKENS)}\n`).join('\n')).toMatch(/tokens; the limit is 1200/);
  });

  it('refuses dead links: unknown slug, unknown anchor, unknown recipe, unknown site slug, another version, blob/main', () => {
    for (const [link, why] of [
      ['[x](nope)', /dead link nope/],
      ['[x](islands#nope)', /no section #nope in islands/],
      ['[x](recipes/add-route)', /no document recipes\/add-route/],
      ['[x](https://getforma.dev/docs/3.2/nope/)', /unknown site docs slug nope/],
      ['[x](https://getforma.dev/docs/3.1/islands/)', /not 3\.2/],
      ['[x](https://github.com/getforma-dev/forma/blob/main/README.md)', /not v3\.2\.0/],
      ['[x](https://example.com/)', /link outside the docs/],
    ] as const) {
      expect(problems(`${good}\n${link}\n`).join('\n'), link).toMatch(why);
    }
    expect(problems(`${good}\n[x](islands#browser-only-components-browseronly) [y](recipes/testing) [z](https://getforma.dev/docs/3.2/islands/)\n`)).toEqual([]);
  });

  it('reports a malformed % escape in a blob/v3.2.0 link as a problem line, not a crash', () => {
    const bad = `${good}\n[x](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/RO%ZZUTING.md)\n`;
    expect(problems(bad).join('\n')).toMatch(/malformed % escape/);
    expect(checkRecipe('add-page', bad, { ...ctx, repoFileExists: () => true }).join('\n')).toMatch(/^add-page:\d+: repository link with a malformed % escape/m);
  });

  it.skipIf(skipTag)('checks a blob/v3.2.0 link against the tag', () => {
    expect(problems(`${good}\n[x](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/ROUTING.md)\n`)).toEqual([]);
    expect(problems(`${good}\n[x](https://github.com/getforma-dev/forma/blob/v3.2.0/docs/NOPE.md)\n`).join('\n')).toMatch(/does not exist at v3\.2\.0/);
  });

  it('refuses a `forma docs` slug that does not resolve', () => {
    expect(problems(`${good}\nRead \`forma docs nope#x\`.\n`).join('\n')).toMatch(/`forma docs nope#x` does not resolve/);
    expect(problems(`${good}\nRead \`forma docs islands#getting-props-to-the-island\`.\n`)).toEqual([]);
  });

  it('refuses a command that @getforma/cli does not have', () => {
    expect(problems(`${good}\nRun \`forma add page settings --write\`.\n`)).toEqual([]);
    for (const line of ['Run `forma scaffold`.', '```bash\nnpx --offline --no-install @getforma/cli upgrade\n```', 'Then forma dev.']) {
      expect(problems(`${good}\n${line}\n`).join('\n'), line).toMatch(/not a command of @getforma\/cli \(/);
    }
  });

  it('refuses a code recipe that does not name its target template, or names another', () => {
    expect(problems(good.replace(/^Template: minimal/m, 'For: minimal')).join('\n')).toMatch(/no "Template: <name>" line/);
    expect(problems(good.replace(/^Template: minimal/m, 'Template: dashboard')).join('\n')).toMatch(/names template dashboard; it targets minimal/);
    expect(problems(recipeText('testing').replace(/, native-router/, ''), 'testing').join('\n')).toMatch(/does not name native-router/);
  });
});

describe('forma docs recipes', () => {
  it('reads a recipe by its slug, from knowledge/3.2.0/recipes/', () => {
    const data = docsPage(bundle, 'recipes/add-page');
    expect(data).toMatchObject({ kind: 'document', ref: 'recipes/add-page', path: 'knowledge/3.2.0/recipes/add-page.md', truncated: false });
    expect(data.text.split('\n')[0]).toBe('# Recipe: add a server-rendered page');
    expect(docsPage(bundle, 'recipes/add-page.md').lines).toEqual(data.lines);
  });

  it('reads a recipe section by its anchor', () => {
    const data = docsPage(bundle, 'recipes/add-layout#3-srcmainrs');
    expect(data.kind).toBe('section');
    expect(data.heading).toBe('3. src/main.rs');
    expect(data.text).toContain('enum Leaf');
  });

  it('lists the eight recipes, and the docs index points at the list within 1,500 characters', () => {
    const list = recipesIndexAnswer(bundle);
    expect(Object.keys(list.documents)).toEqual(RECIPES.map((n: string) => `recipes/${n}`));
    expect(list.next).toEqual(['forma docs recipes/<name>']);
    expect(docsText(list).split('\n')[0]).toBe('Forma 3.2.0 recipes (bundled): 8 recipes');
    const index = docsIndexAnswer(bundle);
    expect(Object.keys(index.documents)).toEqual(docsIndex(bundle)!.documents.map((d) => d.slug));
    expect(index.next).toContain('forma docs recipes');
    expect(Math.max(toJson(index).length, docsText(index).length)).toBeLessThanOrEqual(DOCS_SMALL_CAP);
  });

  it('refuses an unknown recipe or anchor with CLI-016', () => {
    for (const [target, next] of [
      ['recipes/add-route', 'forma docs recipes'],
      ['recipes/add-page#nope', 'forma docs recipes/add-page'],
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
  });

  it('finds recipe text with --search', () => {
    const data = docsSearch(bundle, 'add_count');
    expect(data.hits.map((h) => h.ref)).toContain('recipes/form-post#2-the-handler-srcmainrs');
  });

  it('answers through the door', async () => {
    const list = capture();
    expect(await run(['docs', 'recipes', '--json'], { cwd: tempDir(), reexec: false, stdout: list.stdout, stderr: list.stderr })).toBe(0);
    expect(Object.keys(JSON.parse(list.out()).documents)).toHaveLength(8);
    const one = capture();
    expect(await run(['docs', 'recipes/deploy', '--json'], { cwd: tempDir(), reexec: false, stdout: one.stdout, stderr: one.stderr })).toBe(0);
    expect(JSON.parse(one.out())).toMatchObject({ kind: 'document', ref: 'recipes/deploy', path: 'knowledge/3.2.0/recipes/deploy.md' });
  });
});

describe.skipIf(skipTag)('the bundle carries the recipes', () => {
  it('--check refuses a recipe file that is not one of the eight', () => {
    const copy = path.join(tempDir(), '3.2.0');
    cpSync(BUNDLE_DIR, copy, { recursive: true });
    writeFileSync(path.join(copy, 'recipes', 'extra.md'), '# Extra\n');
    expect(checkBundle({ tag: TAG, dir: copy }).problems).toEqual([
      'recipes/extra.md: not one of the recipes (add-page, add-island, add-prop-field, add-layout, form-post, browser-page, testing, deploy)',
    ]);
  });

  it('--check reports manifest.json when a recipe changes without a regeneration', () => {
    const copy = path.join(tempDir(), '3.2.0');
    cpSync(BUNDLE_DIR, copy, { recursive: true });
    const file = path.join(copy, 'recipes', 'deploy.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('one binary', 'one program'));
    expect(checkBundle({ tag: TAG, dir: copy }).problems).toEqual(['manifest.json: differs from the regeneration']);
  });
});
