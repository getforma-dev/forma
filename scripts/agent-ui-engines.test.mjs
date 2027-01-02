// Which browser test of the agent UI runs in which engine is in one table, in docs/design/agent-ui/CONFORMANCE.md under
// "Three engines". This holds the table to the files that are there, and to what the job `agent-ui-engines` runs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const section = read('docs/design/agent-ui/CONFORMANCE.md').split(/^## /m).find(part => part.startsWith('Three engines'));
/** The rows of the table of files: the file, and whether every pull request runs it in Firefox and WebKit. */
const rows = new Map([...(section ?? '').matchAll(/^\| `([\w./-]+\.(?:spec\.ts|test\.mjs))` \| (yes|no)(?:, [\w ]+)? \|/gm)].map(([, file, each]) => [file, each === 'yes']));
/** The names in `DIFFER` of the config that the job runs. */
const differ = [...(/export const DIFFER = \[([^\]]*)\]/.exec(read('packages/a2ui/playwright.engines.config.ts'))?.[1] ?? '').matchAll(/'([\w-]+)'/g)].map(([, name]) => `packages/a2ui/e2e/${name}.spec.ts`);
const specs = folder => readdirSync(new URL(`../${folder}`, import.meta.url)).filter(name => name.endsWith('.spec.ts')).map(name => `${folder}/${name}`);

/** The steps of a job that run `node --test` and do not name the engine of the job: their tests would start Chromium. */
const withoutEngine = job => job.split(/^ {6}- /m).slice(1).filter(step => /^ {8}run: node --test /m.test(step) && !/^ {8}env:\n {10}FORMA_BROWSER: \$\{\{ matrix\.browser \}\}$/m.test(step)).map(step => step.split('\n')[0]);

/** The files of the folder with the applications that start the engine which `FORMA_BROWSER` names. */
const applications = readdirSync(new URL('../e2e/agent-ui', import.meta.url)).filter(name => name.endsWith('.test.mjs') && read(`e2e/agent-ui/${name}`).includes("from './engine.mjs'")).map(name => `e2e/agent-ui/${name}`);

test('the table names every browser test of the two packages and the applications that run in every engine, each once', () => {
  assert.ok(rows.size > 40, `${rows.size} rows`);
  assert.deepEqual([...rows.keys()].sort(), [...specs('packages/a2ui/e2e'), ...specs('packages/a2ui-data/e2e'), ...applications].sort());
  assert.equal(applications.length, 4);
});

test('what the table gives to every pull request in Firefox and WebKit is what the job runs', () => {
  assert.ok(differ.length > 10, `${differ.length} files in DIFFER`);
  // The job runs all of packages/a2ui-data and the served example, of packages/a2ui the files of the config, and of the examples some tests.
  const always = [...specs('packages/a2ui-data/e2e'), 'e2e/agent-ui/served.test.mjs', 'e2e/agent-ui/examples.test.mjs'];
  assert.deepEqual([...rows].filter(([, each]) => each).map(([file]) => file).sort(), [...differ, ...always].sort());
  const job = read('.github/workflows/ci.yml').split(/^  agent-ui-engines:$/m)[1]?.split(/^  [a-z][a-z0-9-]*:$/m)[0] ?? '';
  for (const command of ['npm run test:engines:differ -w packages/a2ui -- --project=${{ matrix.browser }}', 'npm run test:engines -w packages/a2ui-data -- --project=${{ matrix.browser }}', 'e2e/agent-ui/served.test.mjs']) assert.ok(job.includes(command), command);
  assert.match(job, /browser: \[firefox, webkit\]/);
  assert.deepEqual(withoutEngine(job), []);
  // A pattern that no title has any more would run nothing, and say that all is well.
  const [, pattern] = /--test-name-pattern='([^']+)' e2e\/agent-ui\/examples\.test\.mjs/.exec(job) ?? assert.fail('the job names the tests of the examples');
  const titles = [...read('e2e/agent-ui/examples.test.mjs').matchAll(/^test\('([^']+)'/gm)].map(([, title]) => title);
  for (const words of pattern.split('|')) assert.ok(titles.some(title => title.includes(words)), `no test of the examples has "${words}"`);
  const numbers = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
  const some = numbers[titles.filter(title => new RegExp(pattern).test(title)).length];
  assert.ok(section.includes(`| \`e2e/agent-ui/examples.test.mjs\` | yes, ${some} of its tests |`), `the job runs ${some} tests of the examples`);
  // The decision and the words above the job count them too.
  assert.ok(read('docs/design/agent-ui/ARCHITECTURE.md').split('**D62. ')[1].split('\n**D')[0].includes(`and ${some} tests of the two examples: the job`), 'D62');
  assert.ok(read('.github/workflows/ci.yml').split(/^  agent-ui-engines:$/m)[0].slice(-1500).includes(`and ${some} tests of the two examples.`), 'the comment above the job');
});

test('red: a file that the table leaves out, one that the job does not run, and a step that does not name its engine', () => {
  const without = new Map(rows);
  without.delete('packages/a2ui/e2e/adoption.spec.ts');
  assert.notDeepEqual([...without.keys()].sort(), [...rows.keys()].sort());
  assert.equal(rows.get('packages/a2ui/e2e/adoption.spec.ts'), true);
  assert.equal(rows.get('packages/a2ui/e2e/kernel.spec.ts'), false);
  const step = '      - name: A\n        env:\n          FORMA_BROWSER: ${{ matrix.browser }}\n        run: node --test a.test.mjs\n';
  assert.deepEqual(withoutEngine(step), []);
  assert.deepEqual(withoutEngine(step + step.replace('A', 'B').replace(/ {8}env:\n.*\n/, '')), ['name: B']);
  assert.deepEqual(withoutEngine(step.replace('${{ matrix.browser }}', 'chromium')), ['name: A']);
});
