// CI runs the one command in four jobs side by side. These hold that the parts
// are the whole list, and that the list is what the one command runs (FORMA-613).
import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import { ROOT } from './check-core-partition.mjs';
import { PARTS, partPlan, pieces, planFile, validatePlan } from './check-scheduler-admission.mjs';
import { checkJobs } from './check-release-ci.mjs';

const read = path => readFileSync(join(ROOT, path), 'utf8');
const plan = validatePlan();
const ids = pieces(plan).map(row => row.id);

test('the parts together are the whole list, each in its order', () => {
  const parts = PARTS.map(part => partPlan(plan, part));
  assert.deepEqual(ids.filter(id => parts.some(part => part.includes(id))), ids);
  for (const part of parts) assert.deepEqual(part, ids.filter(id => part.includes(id)));
  // Only what several parts need is done more than once: the installation and the builds. `create-app` is built for
  // the framework and for the test of the starter, which runs it.
  const shared = Object.fromEntries(ids.map(id => [id, PARTS.filter((_, n) => parts[n].includes(id))]).filter(([, names]) => names.length > 1));
  assert.deepEqual(shared, { s00: PARTS, 's11-packages': PARTS, 's11-create-app': ['framework', 'agent-ui-apps'] });
  // What is long in a browser and what builds applications are two jobs: together they took 13 minutes 45.
  assert.deepEqual(parts.slice(2), [['s00', 's11-packages', 's32-agent-ui-pages'], ['s00', 's11-packages', 's11-create-app', 's33']]);
});

test('a stage in no part, in an unknown one or in no list is refused', () => {
  const refused = (change, message) => {
    const altered = structuredClone(plan); change(altered);
    assert.throws(() => validatePlan(ROOT, altered), message);
  };
  const row = (altered, id) => pieces(altered).find(each => each.id === id);
  for (const id of ids) refused(altered => { row(altered, id).parts = []; }, new RegExp(`stage ${id} is in no part`));
  refused(altered => { delete row(altered, 's33').parts; }, /stage s33 is in no part/);
  refused(altered => { row(altered, 's33').parts = ['agent']; }, /stage s33 is in no part/);
  refused(altered => { altered.stages.find(each => each.id === 's08').split.pop(); }, /stage s08-agent-ui is in no list/);
  refused(altered => { row(altered, 's08-agent-ui').id = 's08-framework'; }, /listed twice/);
});

// The real check.sh with stages that only write their name down.
function runCheck(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'forma-check-parts-')));
  try {
    const source = join(root, 'source'), log = join(root, 'log');
    mkdirSync(join(source, 'scripts'), { recursive: true });
    for (const file of ['scripts/check.sh', 'scripts/check-scheduler-admission.mjs', 'scripts/check-core-partition.mjs', planFile]) cpSync(join(ROOT, file), join(source, file));
    // The names stay, for the plan is compared with them; the bodies are gone.
    const names = [...read('scripts/check-stages.sh').matchAll(/^    [a-z0-9-]+\)$/gm)].map(match => `${match[0]}\n;;`).join('\n');
    writeFileSync(join(source, 'scripts/check-stages.sh'), `forma_check_stage() {\n  echo "$1" >> "$STAGE_LOG"\n  if [ "$1" = "\${FAIL_AT:-}" ]; then return 7; fi\n  case "$1" in\n${names}\n  esac\n}\n`);
    const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=check', '-c', 'user.email=check@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: source }).status, 0);
    git('init', '--quiet'); git('add', '.'); git('commit', '--quiet', '-m', 'fixture');
    run((args, env = {}) => {
      rmSync(log, { force: true }); writeFileSync(log, '');
      const result = spawnSync('bash', ['scripts/check.sh', ...args], { cwd: source, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: root, STAGE_LOG: log, ...env } });
      return { ...result, ran: readFileSync(log, 'utf8').split('\n').filter(Boolean) };
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('the one command runs the whole list, and with the name of a part that part', () => runCheck(check => {
  const whole = check([]);
  assert.equal(whole.status, 0, whole.stderr);
  assert.deepEqual(whole.ran, plan.serial);
  assert.match(whole.stdout, /check: every gate passed in/);
  assert.doesNotMatch(whole.stdout, /Not in this part/);
  for (const part of PARTS) {
    const one = check([part]), own = partPlan(plan, part);
    assert.equal(one.status, 0, one.stderr);
    assert.deepEqual(one.ran, own);
    assert(one.stdout.includes(`R17 runs the part ${part}: ${own.length} stages`), one.stdout);
    for (const id of own) assert.match(one.stdout, new RegExp(`^check: ${id} took \\d+s$`, 'm'));
    // At the end, what the jobs beside it run, and nothing else.
    const [, rest] = one.stdout.split(`Not in this part (${part}), but in the jobs beside it:\n`);
    assert.deepEqual([...rest.matchAll(/^  (\S+)  \S/gm)].map(match => match[1]), ids.filter(id => !own.includes(id)));
    assert.match(rest, new RegExp(`every gate of the part ${part} passed in`));
  }
}));

test('a stage that fails ends its part, and an unknown part runs nothing', () => runCheck(check => {
  const failed = check(['agent-ui'], { FAIL_AT: 's11-packages' });
  assert.equal(failed.status, 7);
  assert.equal(failed.ran.at(-1), 's11-packages');
  assert.doesNotMatch(failed.stdout, /passed in/);
  for (const args of [['agent'], ['framework', 'agent-ui']]) {
    const refused = check(args);
    assert.notEqual(refused.status, 0);
    assert.deepEqual(refused.ran, []);
    assert.match(refused.stderr, /framework(\|| or )agent-ui(\|| or )agent-ui-pages(\|| or )agent-ui-apps/);
  }
}));

test('a stage in two pieces runs what its pieces run', () => {
  // The commands themselves, from the real catalogue with functions in place of the programs.
  const commands = id => {
    const result = spawnSync('bash', ['-euc', `step() { :; }\ncargo() { echo "cargo $*"; }\nnpm() { echo "npm $*"; }\nnode() { echo "node $*"; }\nsource scripts/check-stages.sh\nsource() { :; }\nforma_check_build_package() { echo "build $1"; }\nforma_check_stage ${id}`], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split('\n');
  };
  const split = Object.fromEntries(plan.stages.filter(row => row.split).map(row => [row.id, row.split.map(piece => piece.id)]));
  assert.deepEqual(Object.keys(split), ['s08', 's11', 's12', 's32']);
  assert.deepEqual(commands('s08'), split.s08.flatMap(commands));
  assert.deepEqual(split.s08.flatMap(commands), ['cargo test --locked -p forma-server --all-features', 'cargo test --locked -p forma-ag-ui -p forma-a2ui --all-features']);
  assert.deepEqual(commands('s11'), split.s11.flatMap(commands));
  assert.deepEqual(commands('s11-create-app'), ['build packages/create-app']);
  assert.deepEqual(commands('s11').map(line => line.replace('build ', '')).sort(), [...JSON.parse(read('package.json')).workspaces].sort());
  // What needs a browser is in the one piece, and the rest in the other.
  const [still, pages] = split.s32.map(commands);
  assert.deepEqual(commands('s32'), [...still, ...pages]);
  assert.deepEqual(pages, ['npm run test:browser -w packages/a2ui -w packages/a2ui-data']);
  assert.equal(still.length, 4); assert(!still.some(command => command.includes('browser')), still.join('\n'));
  assert.deepEqual(commands('s12'), ['npm test --workspaces']);
  const workspaces = split.s12.flatMap(id => {
    const [command, ...rest] = commands(id);
    assert.deepEqual(rest, []); assert.match(command, /^npm test( -w \S+)+$/);
    return [...command.matchAll(/ -w (\S+)/g)].map(match => match[1]);
  });
  assert.deepEqual(workspaces.sort(), [...JSON.parse(read('package.json')).workspaces].sort());
});

test('CI has one job for each part, and the release asks for all of them', () => {
  const { jobs } = parse(read('.github/workflows/ci.yml'));
  const { check } = jobs;
  const legs = check.strategy.matrix.include;
  assert.deepEqual(legs.map(({ job, part }) => ({ job, part })), [{ job: 'check', part: 'framework' }, { job: 'check-agent-ui', part: 'agent-ui' }, { job: 'check-agent-ui-pages', part: 'agent-ui-pages' }, { job: 'check-agent-ui-apps', part: 'agent-ui-apps' }]);
  assert.deepEqual(Object.keys(check.strategy.matrix), ['include']);
  assert.equal(check.name, '${{ matrix.job }}');
  // The split brings the time down, not a higher limit; without one a job may run for six hours.
  assert.equal(check['timeout-minutes'], '${{ matrix.minutes }}');
  for (const { job, minutes } of legs) assert(minutes > 0 && minutes <= 25, `${job} may take ${minutes} minutes`);
  assert(!('if' in check) && !('continue-on-error' in check));
  const commands = check.steps.filter(step => step.run?.includes('npm run check'));
  assert.equal(commands.length, 1);
  assert.equal(commands[0].run, 'npm run check -- ${{ matrix.part }}');
  assert(!('if' in commands[0]) && !('continue-on-error' in commands[0]));
  // Every step that names the browser, its version or its caches is left out of the one part without a browser test.
  const browser = check.steps.filter(step => /playwright|chromium/i.test(JSON.stringify({ ...step, with: step.with?.key })) && !step.uses?.startsWith('actions/upload'));
  assert.equal(browser.length, 5);
  assert.deepEqual(check.steps.filter(step => step.if === "matrix.part != 'agent-ui'"), browser);
  // The legs of a matrix have one job id, so only this key gives each a Rust cache of its own; a shared key would overrule it.
  const caches = check.steps.filter(step => step.uses?.startsWith('Swatinem/rust-cache@'));
  assert.deepEqual(caches.map(step => [step.with?.key, step.with?.['shared-key']]), [['${{ matrix.job }}', undefined]]);
  // Two uploads of one run cannot share a name, so each names its part or belongs to one.
  for (const step of check.steps.filter(step => step.uses?.startsWith('actions/upload-artifact@')))
    assert(step.with.name.endsWith('-${{ matrix.part }}') || step.if === "always() && matrix.part == 'framework'", step.with.name);
  // A job that needs a job of a matrix waits for every leg of it.
  assert.deepEqual(Object.keys(jobs).filter(name => [jobs[name].needs].flat().includes('check')), ['test-32bit', 'test-release', 'msrv']);
  const job = name => ({ name, status: 'completed', conclusion: 'success', steps: [{ name: commands[0].name, conclusion: 'success' }] });
  const refusal = names => { try { checkJobs({ jobs: names.map(job) }); } catch (error) { return error.message; } };
  assert.match(refusal([]) ?? '', /unreadable/);
  assert.match(refusal(['check-agent-ui']), /CI job check did not run/);
  assert.match(refusal(['check']), /CI job check-agent-ui did not run/);
  assert.match(refusal(['check', 'check-agent-ui']), /CI job check-agent-ui-pages did not run/);
  assert.match(refusal(['check', 'check-agent-ui', 'check-agent-ui-pages']), /CI job check-agent-ui-apps did not run/);
  assert.match(refusal(['check', 'check-agent-ui', 'check-agent-ui-pages', 'check-agent-ui-apps']), /CI job release-workflow did not run/);
});
