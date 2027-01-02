// Slow suite: a recipe's code, cut from the recipe itself, written into the
// template it names and checked by `forma check` with the real compiler
// (BB-084). The add-island recipe on minimal, as printed, and on a
// native-router page, in the form the recipe gives for that template.
//
// Scaffolded as tests/slow/check-templates.test.ts does (the same folder
// names, so FORMA_CLI_SLOW_WORK=<dir> shares the apps). Needs the npm registry.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { islandPageForNativeRouter, recipeText, tsxBlocks } from '../recipe-code.js';

const TEMPLATES = ['minimal', 'native-router'] as const;
type Template = (typeof TEMPLATES)[number];

const keep = process.env.FORMA_CLI_SLOW_WORK;
const work = keep ? path.resolve(keep) : mkdtempSync(path.join(tmpdir(), 'forma-cli-slow-recipes-'));
const apps = {} as Record<Template, string>;
const restore = new Map<string, string | null>();

function npm(args: string[], cwd: string): void {
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'forma-cli-test',
    GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
    GIT_COMMITTER_NAME: 'forma-cli-test',
    GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
  };
  const cli = process.env.npm_execpath;
  const r =
    cli && /\.[cm]?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 300_000 })
      : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, env, encoding: 'utf8', timeout: 300_000, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
}

function scaffold(template: Template): string {
  const root = path.join(work, `app-${template}`);
  const admin = path.join(root, 'admin');
  if (!existsSync(path.join(admin, 'node_modules', '@getforma', 'core', 'package.json'))) {
    rmSync(root, { recursive: true, force: true });
    npm(['exec', '--yes', '--', '@getforma/create-app@3.2.0', `app-${template}`, '--template', template], work);
    npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], admin);
  }
  return realpathSync.native(root);
}

/** Writes a file of the app, remembering what to put back. */
function seed(app: string, rel: string, text: string): void {
  const file = path.join(app, 'admin', rel);
  if (!restore.has(file)) restore.set(file, existsSync(file) ? readFileSync(file, 'utf8') : null);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

async function check(app: string): Promise<{ exit: number; data: CheckData }> {
  return checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
}

const where = (data: CheckData) => data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}`);

beforeAll(() => {
  mkdirSync(work, { recursive: true });
  for (const t of TEMPLATES) apps[t] = scaffold(t);
}, 900_000);

afterEach(() => {
  for (const [file, text] of restore) {
    if (text === null) rmSync(file, { force: true });
    else writeFileSync(file, text);
  }
  restore.clear();
});

// Windows holds a program that has just ended for a moment longer.
afterAll(() => {
  if (!keep) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('recipe-code: add-island (BB-084)', () => {
  const text = recipeText('add-island');

  it('as printed, on the About page of minimal (its target): no findings', async () => {
    seed(apps.minimal, 'src/about/app.tsx', tsxBlocks(text));
    const r = await check(apps.minimal);
    expect(where(r.data)).toEqual([]);
    expect(r.data).toMatchObject({ ok: true, total: 0, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } });
    expect(r.exit).toBe(0);
  });

  it('in the form the recipe gives for native-router, on that template\'s About page: no findings but the starter\'s own, the note on its router', async () => {
    seed(apps['native-router'], 'src/about/app.tsx', islandPageForNativeRouter(text));
    const r = await check(apps['native-router']);
    expect(where(r.data)).toEqual(['CHECK-105 admin/package.json:11']);
    expect(r.data).toMatchObject({ ok: true, total: 1, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } });
    expect(r.exit).toBe(0);
  });

  it('what the recipe says of the await form on native-router is true: BUILD-611 at the await line', async () => {
    const page = tsxBlocks(text);
    seed(apps['native-router'], 'src/about/app.tsx', page);
    const r = await check(apps['native-router']);
    const line = page.split('\n').findIndex((l) => l.startsWith('await activateIslands(')) + 1;
    expect(where(r.data)).toContain(`BUILD-611 admin/src/about/app.tsx:${line}`);
    expect(r.exit).toBe(2);
  });
});
