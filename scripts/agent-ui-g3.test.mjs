// The rule of gate G3, the trace that every contestant is given, and the result that is written down. No contestant is
// installed or run here. `bench/agent-ui/run.mjs` does that, and only when a person starts it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { Window } from 'happy-dom';
import { TRACE_FILE, digest, drawn, makeTrace, serialize } from '../bench/agent-ui/trace.mjs';
import { rawSchemas } from './agent-ui-codegen/a2ui-corpus.mjs';
import { DECIDER, OPTIONS, ROUNDS, RUNS, TIMINGS, median, percentile, verdict } from './agent-ui-g3.mjs';
import { CEILING_GZIP } from './agent-ui-size.mjs';

/** Twenty samples from `from` to `from + 1.9`: the median is `from + 0.95`, and the 95th percentile `from + 1.8`. */
const around = from => Array.from({ length: RUNS }, (_, index) => from + index / 10);
/** Numbers of a run in which we are ahead in everything. Each test changes one thing. */
const ahead = () => ({
  bytes: { ours: 60_000, decider: 200_000, packages: 60_000 },
  rounds: Array.from({ length: ROUNDS }, () => ({ ours: Object.fromEntries(TIMINGS.map(timing => [timing, around(10)])), decider: Object.fromEntries(TIMINGS.map(timing => [timing, around(20)])) })),
});
const changed = change => {
  const numbers = ahead();
  change(numbers);
  return verdict(numbers);
};
/** Our samples of one timing in every round. */
const oursAre = (timing, samples) => ({ rounds }) => { for (const { ours } of rounds) ours[timing] = samples; };

test('smaller, and slower on no timing, says continue', () => {
  const { reasons, ...said } = verdict(ahead());
  assert.deepEqual(said, { verdict: 'continue', size: 'smaller', timings: { start: 'better', first: 'better', updates: 'better', stream: 'better' } });
  assert.deepEqual(reasons, []);
});

test('larger, or slower on one timing, says stop', () => {
  const larger = changed(({ bytes }) => { bytes.ours = 200_001; });
  assert.equal(larger.verdict, 'stop');
  assert.equal(larger.size, 'larger');
  assert.match(larger.reasons.join(), /Our page is 200001 bytes, and the decider's 200000/);
  assert.deepEqual(larger.options, OPTIONS);

  for (const timing of TIMINGS) {
    const slower = changed(oursAre(timing, around(30)));
    assert.equal(slower.verdict, 'stop', timing);
    assert.equal(slower.timings[timing], 'slower');
    assert.deepEqual(slower.reasons, [`We are slower on "${timing}".`]);
    assert.deepEqual(slower.options, OPTIONS);
    for (const other of TIMINGS) if (other !== timing) assert.equal(slower.timings[other], 'better');
  }
});

test('our packages at the ceiling or over it say stop, however large the decider is', () => {
  for (const packages of [CEILING_GZIP, CEILING_GZIP + 1]) {
    const said = changed(({ bytes }) => { bytes.packages = packages; });
    assert.equal(said.verdict, 'stop');
    assert.equal(said.size, 'larger');
  }
  assert.equal(changed(({ bytes }) => { bytes.packages = CEILING_GZIP - 1; }).verdict, 'continue');
});

test('slower in one round of six says stop, although all rounds together are not slower', () => {
  const said = changed(({ rounds }) => { rounds[3].ours.updates = around(25); });
  assert.equal(said.timings.updates, 'slower');
  assert.equal(said.verdict, 'stop');
});

test('a tie in bytes is not smaller, and a tie in time is neither better nor slower', () => {
  const size = changed(({ bytes }) => { bytes.ours = bytes.decider; });
  assert.equal(size.verdict, 'stop');
  assert.equal(size.size, 'larger');

  const same = changed(oursAre('first', around(20)));
  assert.equal(same.timings.first, 'same');
  assert.equal(same.verdict, 'continue');

  // Our median is exactly their 95th percentile, then a little above it.
  const flat = Array(RUNS).fill(percentile(around(20), 95));
  assert.equal(changed(oursAre('first', flat)).timings.first, 'same');
  assert.equal(changed(oursAre('first', flat.map(time => time + 0.001))).timings.first, 'slower');
  // Our 95th percentile is exactly their median, then a little below it.
  const quick = Array(RUNS).fill(median(around(20)));
  assert.equal(changed(oursAre('first', quick)).timings.first, 'same');
  assert.equal(changed(oursAre('first', quick.map(time => time - 0.001))).timings.first, 'better');
});

test('better in five rounds of six is not better', () => {
  const said = changed(({ rounds }) => { rounds[0].ours.stream = around(20); });
  assert.equal(said.timings.stream, 'same');
  assert.equal(said.verdict, 'continue');
});

test('a number that is missing is no continue', () => {
  const holes = {
    'no numbers at all': numbers => { delete numbers.bytes; delete numbers.rounds; },
    'our bytes': ({ bytes }) => { delete bytes.ours; },
    "the decider's bytes": ({ bytes }) => { bytes.decider = Number.NaN; },
    'the bytes of the packages': ({ bytes }) => { bytes.packages = null; },
    'nothing was loaded': ({ bytes }) => { bytes.ours = 0; },
    'a round': ({ rounds }) => { rounds.pop(); },
    'a round without a contestant': ({ rounds }) => { delete rounds[2].decider; },
    'a timing': ({ rounds }) => { delete rounds[5].ours.start; },
    'a run': ({ rounds }) => { rounds[1].decider.first.pop(); },
    'a time that is no number': ({ rounds }) => { rounds[0].ours.updates[7] = undefined; },
    'a time of nothing': ({ rounds }) => { rounds[0].ours.updates[7] = 0; },
  };
  for (const [hole, make] of Object.entries(holes)) {
    const said = changed(make);
    assert.equal(said.verdict, 'stop', hole);
    assert.ok([said.size, ...Object.values(said.timings)].includes('missing'), hole);
    assert.deepEqual(said.options, OPTIONS, hole);
  }
});

test('the percentile is by nearest rank, and does not depend on the order', () => {
  const samples = [15, 20, 35, 40, 50];
  assert.deepEqual([5, 30, 40, 50, 95, 100].map(percent => percentile(samples, percent)), [15, 20, 20, 35, 50, 50]);
  assert.equal(percentile(around(1).toReversed(), 95), around(1)[18]);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([9, 1, 5]), 5);
});

const trace = makeTrace();
const messages = [trace.opening, ...trace.updates.map(({ message }) => message)];

test('the trace that is written down is the one that trace.mjs makes', () => {
  assert.equal(readFileSync(TRACE_FILE, 'utf8'), serialize(trace));
});

test("every message of the trace is valid by upstream's schema", () => {
  const schemas = rawSchemas();
  const judge = schemas('AgentToRendererMessage');
  for (const [index, message] of messages.entries()) assert.equal(judge(message), undefined, `message ${index}`);
  assert.notEqual(judge({ ...trace.opening, version: 1 }), undefined);

  // The schema of a message leaves its components and its function calls open. The catalog closes them.
  const isComponent = schemas('BasicComponent'), isCall = schemas('BasicFunctionCall');
  const components = messages.flatMap(({ createSurface, updateComponents }) => (createSurface ?? updateComponents)?.components ?? []);
  const calls = [];
  JSON.stringify(components, (_, value) => {
    if (value?.['@call']) calls.push(value);
    return value;
  });
  assert.equal(components.length, trace.opening.createSurface.components.length + 20);
  assert.ok(calls.length >= 40, `${calls.length} calls`);
  for (const component of components) assert.equal(isComponent(component), undefined, component.id);
  for (const call of calls) assert.equal(isCall(call), undefined, JSON.stringify(call));
  const caption = components.find(({ variant }) => variant === 'caption');
  assert.notEqual(isComponent({ ...caption, variant: 'nope' }), undefined);
  assert.notEqual(isCall({ ...calls[0], args: { nope: 1 } }), undefined);
});

/** What `measure.picture()` of the pages sees of this HTML. `<shadow-box>` has what is in it in a shadow root. */
function pictureOf(html) {
  const window = new Window({ url: 'http://localhost/' });
  const { document } = window;
  document.body.innerHTML = `<main>${html}</main>`;
  for (const box of document.querySelectorAll('shadow-box')) {
    const inside = box.innerHTML;
    box.innerHTML = '';
    box.attachShadow({ mode: 'open' }).innerHTML = inside;
  }
  const page = createContext({ document, Node: window.Node, getComputedStyle: window.getComputedStyle.bind(window), addEventListener() {} });
  runInContext(readFileSync(new URL('../bench/agent-ui/pages/measure.js', import.meta.url), 'utf8'), page);
  return JSON.parse(runInContext('JSON.stringify(measure.picture())', page));
}

test('the picture has the words, the controls, the images and the lines, also those in a shadow root', () => {
  const words = '<p>High <b>water</b></p>', control = '<input value="Tern">', image = '<img src="/slip.svg">', line = '<hr>';
  const whole = { words: 'Highwater', controls: ['=Tern'], drawings: ['image http://localhost/slip.svg', 'line'] };
  assert.deepEqual(pictureOf(words + control + image + line), whole);
  assert.deepEqual(pictureOf(`<shadow-box>${line}${words}</shadow-box><div>${control}<shadow-box>${image}</shadow-box></div>`), whole);
  assert.deepEqual(pictureOf(`${words}${control}${image}<div role="separator"></div>`), whole);
  // Whoever leaves one out, hides it, or shows another one has another picture.
  assert.deepEqual(pictureOf(words + control + line).drawings, ['line']);
  assert.deepEqual(pictureOf(words + control + image).drawings, ['image http://localhost/slip.svg']);
  assert.deepEqual(pictureOf(`<div style="display: none">${image}${line}</div>`).drawings, []);
  assert.deepEqual(pictureOf('<img src="/other.svg">').drawings, ['image http://localhost/other.svg']);
});

test('a checkout on Windows keeps the bytes of the trace', () => {
  const said = execFileSync('git', ['check-attr', 'text', 'eol', '--', 'bench/agent-ui/trace.json'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.match(said, /text: set\n.*eol: lf\n/);
});

test('the trace is a whole screen: 18 components, 14 functions, bindings, a template, checks, and 200 updates of six kinds', () => {
  const { components, dataModel } = trace.opening.createSurface;
  const catalog = JSON.parse(readFileSync(new URL('../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json', import.meta.url), 'utf8'));
  assert.deepEqual([...new Set(components.map(({ component }) => component))].sort(), Object.keys(catalog.components).sort());
  const written = JSON.stringify(components);
  // A function is called by its own object, or in the text of `formatString`.
  for (const name of Object.keys(catalog.functions)) assert.match(written, new RegExp(`"@call":"${name}"|\\$\\{${name}\\(`), name);
  assert.ok(components.some(({ children }) => children?.path === '/jobs') && dataModel.jobs.length === 12);
  assert.ok(components.filter(component => component['@checks']).length >= 5);
  assert.ok(drawn(trace.opening) >= 150 && drawn(trace.opening) <= 250, `${drawn(trace.opening)} components`);
  assert.deepEqual(Object.entries(Object.groupBy(trace.updates, ({ kind }) => kind)).map(([kind, of]) => [kind, of.length]),
    [['value', 60], ['text', 60], ['row added', 20], ['rule', 20], ['row gone', 20], ['component', 20]]);
});

test('every update changes something, and the trace can be played again', () => {
  const play = state => {
    for (const { kind, message: { updateDataModel, updateComponents } } of trace.updates) {
      const before = JSON.stringify(state);
      if (updateComponents) for (const component of updateComponents.components) state.components[component.id] = component;
      else {
        const keys = updateDataModel.path.slice(1).split('/');
        const last = keys.pop();
        keys.reduce((value, key) => value[key], state.data)[last] = structuredClone(updateDataModel.value);
      }
      assert.notEqual(JSON.stringify(state), before, `${kind} ${JSON.stringify(updateDataModel?.path)}`);
    }
    return JSON.stringify(state);
  };
  const { components, dataModel } = trace.opening.createSurface;
  const state = { data: structuredClone(dataModel), components: Object.fromEntries(components.map(component => [component.id, component])) };
  const end = play(state);
  assert.equal(play(state), end);
  assert.equal(state.data.jobs.length, 12);
});

const written = JSON.parse(readFileSync(new URL('../bench/agent-ui/results.json', import.meta.url), 'utf8'));
/** Throws unless the result has the verdict of the rule, and a run that decides is of this trace and under our ceiling. */
function assertResult(result) {
  const numbers = {
    bytes: { ours: result.bytes.forma.total.gzip, decider: result.bytes[DECIDER].total.gzip, packages: result.packages.gzip },
    rounds: result.rounds.default.map(round => ({ ours: round.forma, decider: round[DECIDER] })),
  };
  assert.deepEqual(result.verdict, verdict(numbers, result.packages.ceilingGzip));
  assert.match(result.trace.sha256, /^[0-9a-f]{64}$/);
  if (result.dry) assert.match(result.note, /decides nothing/);
  else {
    assert.equal(result.clean, true);
    assert.equal(result.trace.sha256, digest(serialize(trace)));
    assert.equal(result.packages.ceilingGzip, CEILING_GZIP);
  }
}

test('the result that is written down has the verdict of the rule, and says of a dry run that it decides nothing', () => {
  assertResult(written);
});

test('a result that decides cannot bring its own ceiling, trace or verdict', () => {
  const numbers = ahead();
  const decides = change => {
    const result = {
      dry: false, clean: true, trace: { sha256: digest(serialize(trace)) }, verdict: verdict(numbers),
      bytes: { forma: { total: { gzip: numbers.bytes.ours } }, [DECIDER]: { total: { gzip: numbers.bytes.decider } } },
      packages: { gzip: numbers.bytes.packages, ceilingGzip: CEILING_GZIP },
      rounds: { default: numbers.rounds.map(({ ours, decider }) => ({ forma: ours, [DECIDER]: decider })) },
    };
    change(result);
    return () => assertResult(result);
  };
  assert.doesNotThrow(decides(() => {}));
  assert.throws(decides(result => { result.packages.ceilingGzip = CEILING_GZIP + 1; }));
  assert.throws(decides(result => { result.trace.sha256 = '0'.repeat(64); }));
  assert.throws(decides(result => { result.clean = false; }));
  assert.throws(decides(result => { result.verdict = { ...result.verdict, size: 'larger' }; }));
});
