// The testing kits in a browser: the stage and its test of tests/testing/examples, and the route for a scripted agent
// that docs/agent-ui/by-hand-page.md shows, each run as it stands there, against the published files. The test beside
// them is tests/testing/examples.test.ts.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compileFunction } from 'node:vm';
import type { Page } from '@playwright/test';
import { test as base, expect } from './support/engine.js';
import { formaClientPlugin } from '@getforma/compiler';
import { message, refuse, scriptAgent, type ScriptedAgent } from '@getforma/ag-ui/testing';
import { build } from 'esbuild';
import ts from 'typescript';
import { namedExamples } from '../../../scripts/agent-ui-readme.mjs';
import { writeExamples } from '../tests/testing/examples.js';
import { HERE } from './support/page.js';

const PACKAGE = resolve(import.meta.dirname, '..');

/** The script of a page, bundled as an application's build does it. */
async function bundle(source: { entryPoints: string[] } | { stdin: { contents: string; resolveDir: string } }): Promise<string> {
  const { outputFiles } = await build({ ...source, absWorkingDir: PACKAGE, bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'silent', jsx: 'transform', jsxFactory: 'h', plugins: [formaClientPlugin()] });
  return outputFiles[0]!.text;
}

/** The module of an example, with what it imports. Playwright shows a test under the name of its file. */
function run<T>(name: string, code: string, modules: Record<string, unknown>): T {
  const { outputText } = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exported = {};
  compileFunction(outputText, ['exports', 'require'], { filename: join(PACKAGE, 'tests/testing/examples', name) })(exported, (module: string) => modules[module]);
  return exported as T;
}

const serve = async (page: Page, script: string): Promise<void> => void await page.route('**/*', route => {
  const { pathname } = new URL(route.request().url());
  if (pathname === '/stage.js') return route.fulfill({ contentType: 'text/javascript', body: script });
  return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><meta charset="utf-8"><title>Stage</title><body><script type="module" src="/stage.js"></script>' });
});

const { folder, remove } = writeExamples();
const [stage, spec] = await bundle({ entryPoints: [join(folder, 'stage.ts')] }).then(script => [script, readFileSync(join(folder, 'stage.spec.ts'), 'utf8')] as const).finally(remove);

// The test of the example is one of this file. What is its own is the server that has the page.
const test = base.extend<{ stage: void }>({
  baseURL: HERE,
  stage: [async ({ page }, use) => { await serve(page, stage); await use(); }, { auto: true }],
});
run('stage.spec.ts', spec, { '@playwright/test': { expect, test } });

base('the page of an application talks to a scripted agent, as the page for work by hand routes it', async ({ page }) => {
  const { answerWith } = run<{ answerWith(page: Page, agent: ScriptedAgent): Promise<void> }>('answer-with.ts', namedExamples(readFileSync(resolve(PACKAGE, '../../docs/agent-ui/by-hand-page.md'), 'utf8')).get('answer-with.ts')!, {});
  await serve(page, await bundle({ stdin: { resolveDir: PACKAGE, contents: `
    import { createAgUiClient, selectMessages, text } from '@getforma/ag-ui';
    const client = createAgUiClient({ url: '/agent', families: [text()] });
    globalThis.say = async (runId, content) => {
      const { status, failure } = await client.run({ threadId: 't', runId, messages: [{ id: 'm-' + runId, role: 'user', content }] });
      return [status, failure?.code, selectMessages(client.store).map(({ content }) => content)];
    };` } }));
  const agent = scriptAgent(message('a', 'Two ', 'seats.'), refuse(409, 'THREAD_BUSY'));
  await answerWith(page, agent);
  await page.goto(HERE);
  const say = (runId: string, content: string): Promise<unknown> => page.evaluate(([runId, content]) => (globalThis as unknown as { say(runId?: string, content?: string): unknown }).say(runId, content), [runId, content]);
  expect(await say('r1', 'Seats?')).toEqual(['finished', undefined, ['Seats?', 'Two seats.']]);
  expect(await say('r2', 'And now?')).toEqual(['rejected', 'THREAD_BUSY', ['Seats?', 'Two seats.']]);
  expect(agent.requests.map(({ runId, messages }) => [runId, messages.length])).toEqual([['r1', 1], ['r2', 1]]);
});
