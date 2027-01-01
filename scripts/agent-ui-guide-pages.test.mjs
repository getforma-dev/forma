// No page that the guides teach is warned of by the build. Seven pages, from a conversation alone to one with a
// question, a table and a tool of the page, each with nothing in it but what the guides say, are built by
// `@getforma/build` with `codeSplitting`, as the starter is. None stops, and none is told that it nears its limit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
/** The application whose page these scripts stand in for: its page, its stylesheet, and the packages as it finds them. */
const APPLICATION = join(ROOT, 'e2e/agent-ui/served-page');
const OUT = 'out/guide-pages';

const script = (catalogs, imports, options) => `import { hydrateWhenReady } from '@getforma/a2ui/adopt';
import { basicCatalog } from '@getforma/a2ui/basic';
import { askPerson, conversation, pageTools, tellPerson } from '@getforma/a2ui/conversation';
${imports}
const main = document.querySelector('main')!;
const talk = conversation({ url: '/agent', catalogs: [${catalogs}], place: main.querySelector('[data-forma-place]'), hydrate: hydrateWhenReady, tell: tellPerson(main.querySelector('#notice')!)${options} });
`;
const TABLE = "import { dataCatalog } from '@getforma/a2ui-data';";
const TOOL = `import { createToolRegistry } from '@getforma/ag-ui';
const registry = createToolRegistry({ consent: () => confirm('Copy it?') });
registry.register({ name: 'copy', description: 'Copies a text.', parameters: { type: 'object', properties: { text: { type: 'string' } } } }, async () => ({ copied: true }), 'side-effects');`;
const QUESTION = "askPerson(talk, main.querySelector('#question')!);\n";
const WITH_TOOL = ', tools: pageTools(registry)';
const PAGES = {
  'a conversation': script('basicCatalog', '', ''),
  'with a question': script('basicCatalog', '', '') + QUESTION,
  'with a table': script('basicCatalog, dataCatalog', TABLE, ''),
  'with a tool': script('basicCatalog', TOOL, WITH_TOOL),
  'with a question and a tool': script('basicCatalog', TOOL, WITH_TOOL) + QUESTION,
  'with a question and a table': script('basicCatalog, dataCatalog', TABLE, '') + QUESTION,
  'with a question, a table and a tool': script('basicCatalog, dataCatalog', `${TABLE}\n${TOOL}`, WITH_TOOL) + QUESTION,
};

/** Builds a page with this script, and gives what the build says of its route. It throws where the build stops. `limit` is a limit of the application's own for agent UI code. */
function built(code, limit) {
  mkdirSync(join(APPLICATION, OUT), { recursive: true });
  writeFileSync(join(APPLICATION, OUT, 'assistant.ts'), code);
  const build = `import { build } from '@getforma/build';
    await build({ app: 'guide-pages', outputDir: '${OUT}/dist', ssr: true, codeSplitting: true,
      entryPoints: [{ entry: 'src/list.tsx', outfile: 'list.js' }, { entry: '${OUT}/assistant.ts', outfile: 'assistant.js', ssr: false }],
      cssEntries: [{ input: 'src/app.css', outfile: 'app.css' }], routes: { '/list': { js: ['list', 'assistant'], css: ['app'] } },
      ${limit === undefined ? '' : `sizeBudgets: { version: 1, defaults: { agentUi: { error: ${limit} } } },`} });`;
  // A limit of its own is what an application may set, and the policy of this repository's own checks does not listen to one.
  const env = { ...process.env, ...(limit !== undefined && { FORMA_SIZE_POLICY: 'application' }) };
  const printed = execFileSync(process.execPath, ['--input-type=module', '-e', build], { cwd: APPLICATION, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const [route] = JSON.parse(readFileSync(join(APPLICATION, OUT, 'dist/size-report.json'), 'utf8')).routes;
  return { route, printed };
}

test('none of the seven pages that the guides teach stops the build or is warned of', { timeout: 300_000 }, t => {
  t.after(() => rmSync(join(APPLICATION, OUT), { recursive: true, force: true }));
  const sizes = [];
  for (const [name, code] of Object.entries(PAGES)) {
    const { route, printed } = built(code);
    const { agentUi, forma } = route.budget.metrics;
    sizes.push(`${name} ${agentUi.actual}`);
    assert.deepEqual([name, agentUi.severity, forma.severity, route.budget.severity], [name, 'ok', 'ok', 'ok'], `${name}: ${agentUi.actual} B of agent UI code, warned of from ${agentUi.effective.warning}`);
    assert(!/Budget exceeded|BUILD-819|warning/i.test(printed), `${name}: ${printed}`);
    // The limit is the one of every page, and the warning begins where the build says.
    assert.deepEqual(agentUi.effective, { warning: 68_157, error: 68_500 });
  }
  t.diagnostic(`agent UI code, gzip: ${sizes.join(', ')}`);
  // The pages differ: each thing that a guide adds is in the page that has it.
  const bytes = sizes.map(size => Number(size.split(' ').at(-1)));
  assert(bytes[0] < bytes[1] && bytes[0] < bytes[2] && bytes[0] < bytes[3] && Math.max(...bytes) === bytes[6], sizes.join(', '));
});

test('red: the same page under a limit that it nears is warned of, and under one that it is over the build stops', { timeout: 120_000 }, t => {
  t.after(() => rmSync(join(APPLICATION, OUT), { recursive: true, force: true }));
  const whole = PAGES['with a question, a table and a tool'];
  const { route: { budget: { metrics: { agentUi: { actual } } } } } = built(whole);
  // It is above the mark of before, 98 % of the limit, where two of the seven were warned of.
  assert(actual > 67_130 && actual <= 68_157, String(actual));
  // A limit a hundred bytes above the page: the page is past 99.5 % of that.
  const near = built(whole, actual + 100).route.budget.metrics.agentUi;
  assert.deepEqual([near.severity, near.effective], ['warning', { warning: Math.floor((actual + 100) * 0.995), error: actual + 100 }]);
  assert.throws(() => built(whole, actual - 1), /BUILD-819/);
});
