// Which browser test of the agent UI runs in which engine is in one table, in docs/design/agent-ui/CONFORMANCE.md under
// "Three engines". This holds the table to the files that are there, and to what the job `agent-ui-engines` runs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const section = read('docs/design/agent-ui/CONFORMANCE.md').split(/^## /m).find(part => part.startsWith('Three engines'));
/** The rows of the table of files: the file, and whether every pull request runs it in Firefox and WebKit. */
const rows = new Map([...(section ?? '').matchAll(/^\| `([\w./-]+\.(?:spec\.ts|test\.mjs))` \| (yes|no) \|/gm)].map(([, file, each]) => [file, each === 'yes']));
/** The names in `DIFFER` of the config that the job runs. */
const differ = [...(/export const DIFFER = \[([^\]]*)\]/.exec(read('packages/a2ui/playwright.engines.config.ts'))?.[1] ?? '').matchAll(/'([\w-]+)'/g)].map(([, name]) => `packages/a2ui/e2e/${name}.spec.ts`);
const specs = folder => readdirSync(new URL(`../${folder}`, import.meta.url)).filter(name => name.endsWith('.spec.ts')).map(name => `${folder}/${name}`);

test('the table names every browser test of the two packages and the served example, each once', () => {
  assert.ok(rows.size > 40, `${rows.size} rows`);
  assert.deepEqual([...rows.keys()].sort(), [...specs('packages/a2ui/e2e'), ...specs('packages/a2ui-data/e2e'), 'e2e/agent-ui/served.test.mjs'].sort());
});

test('what the table gives to every pull request in Firefox and WebKit is what the job runs', () => {
  assert.ok(differ.length > 10, `${differ.length} files in DIFFER`);
  // The job runs all of packages/a2ui-data and the served example, and of packages/a2ui the files of the config.
  const always = [...specs('packages/a2ui-data/e2e'), 'e2e/agent-ui/served.test.mjs'];
  assert.deepEqual([...rows].filter(([, each]) => each).map(([file]) => file).sort(), [...differ, ...always].sort());
  const job = read('.github/workflows/ci.yml').split(/^  agent-ui-engines:$/m)[1]?.split(/^  [a-z][a-z0-9-]*:$/m)[0] ?? '';
  for (const command of ['npm run test:engines:differ -w packages/a2ui -- --project=${{ matrix.browser }}', 'npm run test:engines -w packages/a2ui-data -- --project=${{ matrix.browser }}', 'e2e/agent-ui/served.test.mjs']) assert.ok(job.includes(command), command);
  assert.match(job, /browser: \[firefox, webkit\]/);
});

test('red: a file that the table leaves out, and one that the job does not run', () => {
  const without = new Map(rows);
  without.delete('packages/a2ui/e2e/adoption.spec.ts');
  assert.notDeepEqual([...without.keys()].sort(), [...rows.keys()].sort());
  assert.equal(rows.get('packages/a2ui/e2e/adoption.spec.ts'), true);
  assert.equal(rows.get('packages/a2ui/e2e/kernel.spec.ts'), false);
});
