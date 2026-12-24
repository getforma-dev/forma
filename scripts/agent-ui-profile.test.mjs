import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  answerFor, checkProfile, expectedCounts, firstPending, fitProfile, generatedFiles, judgeRun, readProfile, readUpstream, resolveProfile, staleFiles, suitesFor,
} from './agent-ui-profile.mjs';

const profile = readProfile();
const upstream = await readUpstream(profile);
const reference = JSON.parse(readFileSync(new URL('./fixtures/agent-ui-reference-skips.json', import.meta.url), 'utf8'));
const SIDES = ['engine', 'renderer', 'validator', 'reader', 'producer'];
const PROCESSOR = 'conformance/core/message_processor_v1_0.yaml';
const STREAMS = 'spec/1.0/conformance/streams';
const readStream = name => JSON.parse(readFileSync(new URL(`../spec/vendor/ag-ui/upstream/${STREAMS}/${name}.json`, import.meta.url), 'utf8'));

test('every upstream case has one explained answer', () => {
  assert.deepEqual(checkProfile(profile, upstream), []);
});

test('the inventory is the whole of upstream, not a part of it', () => {
  const count = path => upstream.suites.get(path).length;
  assert.equal(upstream.suites.size, 92);
  assert.equal([...upstream.suites.values()].flat().length, 2625);
  assert.equal(count(STREAMS), 68);
  assert.equal(count('conformance/core/data_model.yaml'), 52);
  assert.equal(count(PROCESSOR), 87);
  assert.equal(count('conformance/agent/builder/builder.yaml'), 22);
  assert.equal(upstream.features.length > 100, true);
});

test('conformance.json and the generated tables say what profile.json says', () => {
  const files = generatedFiles(profile, upstream);
  assert.deepEqual(Object.keys(files).sort(), ['CONFORMANCE.md', 'PROFILE.md', 'conformance.json']);
  assert.deepEqual(staleFiles(files), [], 'run node scripts/agent-ui-profile.mjs --write');
  assert.deepEqual(staleFiles({ ...files, 'conformance.json': '{}\n' }), ['conformance.json']);
});

test('a harness gets every case of its suites exactly once', () => {
  let suites = 0;
  for (const side of SIDES) for (const { path, cases } of suitesFor(side)) {
    suites += 1;
    assert.deepEqual([...cases].sort(), upstream.suites.get(path).map(({ name }) => name).sort(), `${side} ${path}`);
  }
  assert.ok(suites > 70);
});

test('what a gate must print', () => {
  const rows = expectedCounts(profile, resolveProfile(profile, upstream)).map(({ gate, side, run, later, declined }) => `${gate} ${side} ${run}/${later}/${declined}`);
  assert.deepEqual(rows, [
    'G1 reader 273/7/7', 'G1 producer 219/0/0',
    'G2 engine 691/128/267', 'G2 validator 407/123/98',
    'adapter renderer 43/1/20', 'catalogs validator 13/0/15',
  ]);
});

test('fitting to a newer upstream changes the counts, takes out what is gone, and leaves what a person decides', () => {
  assert.deepEqual(fitProfile(profile, upstream), { changes: [], profile });
  const gone = 'test_v10_get_renderer_capabilities';
  const newer = { ...upstream, suites: new Map(upstream.suites) };
  newer.suites.set(PROCESSOR, [...upstream.suites.get(PROCESSOR).filter(({ name }) => name !== gone), { name: 'one', action: 'process_messages' }, { name: 'two', action: 'process_messages' }]);
  newer.suites.delete('conformance/core/add_catalog.yaml');
  newer.suites.set('conformance/core/planted.yaml', [{ name: 'three' }]);
  const now = upstream.suites.get(PROCESSOR).length;
  const { changes, profile: fitted } = fitProfile(profile, newer);
  assert.deepEqual([...changes].sort(), [
    `a2ui-catalog-agreement: ${PROCESSOR} has no case '${gone}' any more`,
    `a2ui-server-scope: ${PROCESSOR} has no case '${gone}' any more`,
    'conformance/core/add_catalog.yaml: upstream has no such suite any more',
    `${PROCESSOR}: ${now} cases before, ${now + 1} now`,
  ]);
  assert.deepEqual(checkProfile(fitted, newer), ['conformance/core/planted.yaml: an upstream suite with no entry in the profile']);
});

// ---------------------------------------------------------------- each fault goes red

const feature = (copy, id) => copy.features.find(entry => entry.id === id);
const suite = (copy, path) => copy.suites.find(entry => entry.path === path);

const FAULTS = [
  ['a suite without an owner', copy => { delete suite(copy, PROCESSOR).sides.engine.owner; }, /message_processor_v1_0\.yaml: no owner on the engine side/],
  ['a suite without a gate', copy => { suite(copy, PROCESSOR).sides.engine.gate = 'G9'; }, /no gate on the engine side/],
  ['a suite the profile forgot', copy => { copy.suites = copy.suites.filter(({ path }) => path !== PROCESSOR); }, /message_processor_v1_0\.yaml: an upstream suite with no entry/],
  ['a suite with neither a side nor a status', copy => { feature(copy, 'a2ui-a2a').covers = []; }, /a2a_integration\.yaml > .*: nothing in the profile says/],
  ['an adopted suite that no side runs', copy => { suite(copy, 'conformance/core/data_model.yaml').sides = {}; }, /data_model\.yaml > .*adopts it, but the suite has no side and no owner/],
  ['a suite that is not upstream', copy => { suite(copy, PROCESSOR).path = 'conformance/core/gone.yaml'; }, /gone\.yaml: no such suite upstream/],
  ['a wrong case count', copy => { suite(copy, PROCESSOR).cases = 83; }, /84 cases upstream, 83 in the profile/],
  ['a case name upstream does not have', copy => { feature(copy, 'agui-role-fatal').covers[0].cases = ['unknown-enum-value-role']; }, /has no case 'unknown-enum-value-role'/],
  ['Later without a reason', copy => { delete feature(copy, 'agui-reasoning').reason; }, /agui-reasoning: later, but no reason/],
  ['Later without a reopening event', copy => { delete feature(copy, 'agui-reasoning').reopens; }, /agui-reasoning: later, but no event that reopens it/],
  ['Later without a ticket', copy => { feature(copy, 'agui-reasoning').ticket = []; }, /agui-reasoning: no owning ticket/],
  ['Decline without a reason', copy => { feature(copy, 'a2ui-a2a').reason = ''; }, /a2ui-a2a: decline, but no reason/],
  ['a feature without a use', copy => { feature(copy, 'a2ui-metadata').use = null; }, /a2ui-metadata: adopt, but no Forma use/],
  ['two answers for one case', copy => { feature(copy, 'agui-subagents').covers.push({ suite: STREAMS, cases: ['chunk-expansion-assembles'] }); }, /chunk-expansion-assembles \(reader\): answered by agui-text and agui-subagents/],
  ['two answers for one suite', copy => { feature(copy, 'a2ui-url-policy').covers.push({ suite: 'conformance/core/expressions.yaml' }); }, /expressions\.yaml > .*answered by a2ui-functions and a2ui-url-policy/],
  ['a skip nobody explains', copy => { feature(copy, 'a2ui-old-versions').id = 'renamed'; }, /validator_v0_8\.yaml > .*: nothing in the profile says/],
  ['a name the version rule already answers', copy => { feature(copy, 'a2ui-old-versions').covers.push({ suite: PROCESSOR, cases: ['test_v091_version_string_compatibility'] }); }, /already answered by its protocol version/],
  ['an upstream feature nobody claims', copy => { feature(copy, 'a2ui-url-policy').upstream = []; }, /F-CORE-47: an upstream feature no entry answers for/],
  ['an addition without a version field', copy => { delete feature(copy, 'forma-changes-only').versionField; }, /forma-changes-only: an addition says where it travels/],
];

for (const [name, plant, expected] of FAULTS) {
  test(`red: ${name}`, () => {
    const copy = structuredClone(profile);
    plant(copy);
    assert.match(checkProfile(copy, upstream).join('\n'), expected);
  });
}

test('red: a case that upstream adds and the profile has not counted', () => {
  const suites = new Map(upstream.suites).set(STREAMS, [...upstream.suites.get(STREAMS), { name: 'new-stream' }]);
  assert.match(checkProfile(profile, { ...upstream, suites }).join('\n'), /streams: 69 cases upstream, 68 in the profile/);
});

// ---------------------------------------------------------------- the lookup

test('a harness hears run, later or declined, with the reason', () => {
  assert.deepEqual(answerFor('engine', 'conformance/core/validator_v1_0.yaml', 'test_v10_unknown_component_type'), { answer: 'run', rules: 'strict', feature: 'a2ui-validation', ticket: 'FORMA-554' });
  const later = answerFor('reader', STREAMS, 'reasoning-span-and-message');
  assert.deepEqual([later.answer, later.ticket], ['later', 'FORMA-522']);
  assert.match(later.reason, /remote agent/);
  assert.match(later.reopens, /gateway/);
  const declined = answerFor('engine', 'conformance/core/validator_v0_9.yaml', 'test_validator_0_9');
  assert.equal(declined.answer, 'declined');
  assert.match(declined.reason, /1\.x only/);
  assert.throws(() => answerFor('engine', PROCESSOR, 'no such case'), /has no case 'no such case'/);
  assert.throws(() => answerFor('reader', PROCESSOR, 'test_batch_message_array_and_wrapper'), /does not run on the reader side/);
  assert.throws(() => answerFor('browser', PROCESSOR, 'x'), /no side 'browser'/);
});

test('one case may have two answers on two sides', () => {
  const name = 'test_batch_message_array_and_wrapper';
  assert.equal(answerFor('engine', PROCESSOR, name).answer, 'run');
  assert.equal(answerFor('validator', PROCESSOR, name).answer, 'declined');
});

test("a case's own version and mark win over its suite's", () => {
  assert.equal(answerFor('engine', PROCESSOR, 'test_v091_version_string_compatibility').answer, 'declined');
  assert.equal(answerFor('engine', 'conformance/core/data_model.yaml', upstream.suites.get('conformance/core/data_model.yaml')[0].name).answer, 'run', 'labelled 0.9, but the same in every version');
  assert.equal(answerFor('engine', PROCESSOR, 'test_batch_multi_stage_lifecycle_pipeline').rules, 'permissive', 'no mark');
  assert.equal(answerFor('engine', PROCESSOR, 'test_batch_atomic_rollback_on_candidate_topology_cycle').rules, 'strict', 'marked strict');
  assert.equal(answerFor('validator', PROCESSOR, 'test_batch_multi_stage_lifecycle_pipeline').rules, 'streaming', 'the validator has no permissive mode');
});

test('a case waits for the ticket whose module makes it pass', () => {
  const streams = upstream.suites.get(STREAMS).filter(({ name }) => answerFor('reader', STREAMS, name).answer === 'run');
  const expectsState = streams.filter(({ name }) => 'state' in readStream(name).expect);
  assert.equal(expectsState.length, 8);
  for (const { name } of expectsState) assert.equal(answerFor('reader', STREAMS, name).ticket, 'FORMA-473', name);
  for (const [path, name] of [
    ['conformance/core/error_responses.yaml', 'test_error_response_create_surface_incompatible_catalog_version'],
    ['conformance/core/functions.yaml', 'test_evaluate_function_v10_catalog_of_other_protocol_version_errors'],
    [PROCESSOR, 'test_v10_call_naming_catalog_of_other_protocol_version_errors'],
    [PROCESSOR, 'test_v10_update_components_mismatched_catalog_protocol_version_error'],
  ]) assert.equal(answerFor('engine', path, name).ticket, 'FORMA-480', `${name} needs the check of a catalog's version`);
});

test('every case marked strict or permissive runs that way on the engine', () => {
  let marked = 0;
  for (const { path } of suitesFor('engine')) for (const { name, rules } of upstream.suites.get(path)) {
    const answer = answerFor('engine', path, name);
    if (!rules || answer.answer !== 'run') continue;
    assert.equal(answer.rules, rules, name);
    marked += 1;
  }
  assert.ok(marked > 80, `${marked} marked cases`);
});

// ---------------------------------------------------------------- what the first implementation skipped

const tally = answers => answers.reduce((sum, { answer }) => ({ ...sum, [answer]: (sum[answer] ?? 0) + 1 }), {});

test('none of the 72 A2UI cases the first implementation skipped by name is lost', () => {
  const names = Object.values(reference.a2uiByName).flat();
  assert.equal(new Set(names).size, 72);
  const homes = [['engine', PROCESSOR], ['engine', 'conformance/core/actions.yaml'], ['renderer', 'conformance/core/adapter_conformance.yaml'], ['renderer', 'conformance/core/index_function.yaml']];
  const answers = names.map(name => {
    const [side, path] = homes.find(([, suitePath]) => upstream.suites.get(suitePath).some(entry => entry.name === name));
    return answerFor(side, path, name);
  });
  assert.deepEqual(tally(answers), { run: 69, declined: 2, later: 1 });
  for (const name of reference.a2uiByName['needs-metadata']) {
    const path = [PROCESSOR, 'conformance/core/actions.yaml'].find(suitePath => upstream.suites.get(suitePath).some(entry => entry.name === name));
    assert.equal(answerFor('engine', path, name).ticket, 'FORMA-480', name);
  }
});

test('none of the 8 A2UI cases it skipped by version is lost', () => {
  const answers = Object.entries(reference.a2uiByVersion).flatMap(([path, names]) => names.map(name => answerFor('engine', path, name)));
  assert.equal(answers.length, 8);
  assert.deepEqual(tally(answers), { run: 4, declined: 4 });
});

test('none of the 32 AG-UI streams it skipped is lost', () => {
  const answers = Object.values(reference.streams).flat().map(name => answerFor('reader', STREAMS, name));
  assert.equal(answers.length, 32);
  assert.deepEqual(tally(answers), { declined: 7, run: 18, later: 7 });
});

// ---------------------------------------------------------------- the pending list

const everything = outcome => Object.fromEntries(suitesFor('reader').map(({ path, cases }) => [path, Object.fromEntries(
  cases.filter(name => answerFor('reader', path, name).answer === 'run').map(name => [name, outcome]))]));
const withOutcome = (name, outcome) => { const run = everything('passed'); run[STREAMS][name] = outcome; return run; };
const pending = names => ({ 'FORMA-470': { [STREAMS]: names } });
const CHUNKS = 'chunk-expansion-assembles';

test('a run where everything passes needs no pending list', () => {
  assert.deepEqual(judgeRun('reader', everything('passed')), []);
});

test('a harness that did nothing explains nothing', () => {
  assert.equal(judgeRun('reader', {}).length, 273);
  assert.deepEqual(judgeRun('reader', everything('failed'), firstPending('reader')), [], 'the first pending list covers a harness with nothing built');
});

test('a failure or a skip is red unless it is pending', () => {
  for (const outcome of ['failed', 'skipped']) {
    assert.match(judgeRun('reader', withOutcome(CHUNKS, outcome)).join('\n'), new RegExp(`${CHUNKS}: ${outcome}`));
    assert.deepEqual(judgeRun('reader', withOutcome(CHUNKS, outcome), pending([CHUNKS])), []);
  }
});

test('a pending case that passes must leave the list', () => {
  assert.deepEqual(judgeRun('reader', everything('passed'), pending([CHUNKS])), [`${STREAMS} > ${CHUNKS}: passes, so take it off the pending list of FORMA-470`]);
});

test('a pending list cannot name what the profile leaves out, or nothing at all', () => {
  const problems = judgeRun('reader', withOutcome(CHUNKS, 'failed'), pending([CHUNKS, 'reasoning-span-and-message', 'no-such-stream']));
  assert.deepEqual(problems, ['reasoning-span-and-message', 'no-such-stream'].map(name => `${STREAMS} > ${name}: pending, but the profile does not run it on the reader side`));
  assert.match(judgeRun('reader', everything('passed'), { later: {} }).join(), /not a ticket/);
});

test('a case the profile leaves out must not run, and an unknown case is reported', () => {
  assert.match(judgeRun('reader', withOutcome('reasoning-span-and-message', 'passed')).join(), /ran, but the profile says later/);
  assert.match(judgeRun('reader', withOutcome('no-such-stream', 'passed')).join(), /no such case upstream/);
});

test('a harness may judge one suite at a time', () => {
  const run = { [STREAMS]: everything('passed')[STREAMS] };
  assert.deepEqual(judgeRun('reader', run, {}, { suites: [STREAMS] }), []);
  assert.equal(judgeRun('reader', run).length, 219);
});

test('a gate passes with the work of a later gate still unbuilt, and only then', () => {
  const suites = suitesFor('validator');
  const outcomes = Object.fromEntries(suites.map(({ path, gate, cases }) => [path, Object.fromEntries(
    cases.filter(name => answerFor('validator', path, name).answer === 'run').map(name => [name, gate === 'G2' ? 'passed' : 'failed']))]));
  const judge = wanted => judgeRun('validator', outcomes, {}, { suites: suites.filter(({ gate }) => gate === wanted).map(({ path }) => path) });
  assert.deepEqual(judge('G2'), []);
  assert.equal(judge('catalogs').length, 13);
  outcomes['conformance/core/validator_v1_0.yaml'].test_v10_unknown_component_type = 'failed';
  assert.equal(judge('G2').length, 1);
});
