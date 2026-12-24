// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { answerFor, judgeRun, suitesFor, type Outcomes, type Pending } from '../../../../scripts/agent-ui-profile.mjs';
import { FORMA_VALIDATION, MessageProcessor, PERMISSIVE_VALIDATION, STRICT_VALIDATION, type A2uiReport, type Catalog, type ValidationConfig } from '../../src/engine.js';
import { catalogsFor } from './catalogs.js';
import { alwaysRefused, decorate, operationOf, PLANTED, undecorated, UNKNOWN_PROPERTIES, unknownKind, unknownSetting } from './decorate.js';
import { expand, schemaMessages } from './drivers/messages.js';
import { runSuites, type Run } from './harness.js';
import { engineSuites, isFields, type Case, type Fields, type Suite } from './suites.js';

// Gate G2, the engine's half: `cargo test -p forma-a2ui --test conformance` holds the validator's. CONFORMANCE.md says
// what each must print. It is judged with no pending list, so nothing unfinished can pass it.
const text = (path: string): string => readFileSync(resolve(__dirname, path), 'utf8');
/** Past the console that a test runner may hold back. Each entry is one line, whatever upstream named a case: the upstream report reads them. */
const print = (...lines: string[]): void => void process.stdout.write(`${lines.map(line => line.replace(/[\r\n]/g, ' ')).join('\n')}\n`);
const UPSTREAM = '../../../../spec/vendor/a2ui/upstream';

/** Every suite file upstream ships, whoever runs it. */
const suiteFiles = (): string[] => ['conformance', 'specification/v1_0/test/cases'].flatMap(folder =>
  readdirSync(resolve(__dirname, UPSTREAM, folder), { recursive: true, encoding: 'utf8' }).map(file => `${folder}/${file.replaceAll('\\', '/')}`))
  .filter(file => /^conformance\/(?!test_data\/)[^/]+\/.*\.yaml$|^specification\/.*\.json$/.test(file));

const G2 = suitesFor('engine').filter(({ gate }) => gate === 'G2');

interface Facts {
  outcomes: Outcomes;
  pending: Pending;
  /** The suite files upstream ships, and those the profile lists. */
  files: readonly string[];
  listed: readonly string[];
  /** The cases that the engine's files hold. */
  there: Record<string, readonly string[]>;
  /** The passes that check little, as `suite > case`, and the list that says which they may be. */
  thin: readonly string[];
  weak: Record<string, readonly string[]>;
  /** CONFORMANCE.md */
  page: string;
}

function counts(outcomes: Outcomes, suites = G2) {
  const count = { passed: 0, failed: 0, later: 0, declined: 0, all: 0 };
  for (const { path, cases } of suites) for (const name of cases) {
    const { answer } = answerFor('engine', path, name);
    count[answer === 'run' ? (outcomes[path]?.[name] === 'passed' ? 'passed' : 'failed') : answer] += 1;
    count.all += 1;
  }
  return count;
}

const line = ({ passed, failed, later, declined, all }: ReturnType<typeof counts>): string => `${passed} passed, ${failed} failed, ${later} later, ${declined} declined, ${all} in all`;

/** What stands in the way of the gate. */
function problemsOf({ outcomes, pending, files, listed, there, thin, weak, page }: Facts): string[] {
  const suites = new Set(G2.map(({ path }) => path));
  const known = new Map(G2.map(({ path, cases }) => [path, new Set(cases)]));
  const allowed = Object.entries(weak).flatMap(([suite, names]) => names.map(name => `${suite} > ${name}`));
  const [, ...wanted] = /^\| G2 \(FORMA-485\) \| engine \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/m.exec(page) ?? [];
  const { passed, later, declined, all } = counts(outcomes);
  return [
    ...Object.entries(pending).flatMap(([ticket, bySuite]) => Object.entries(bySuite).filter(([suite]) => suites.has(suite))
      .flatMap(([suite, names]) => names.map(name => `${suite} > ${name}: pending for ${ticket}`))),
    ...judgeRun('engine', outcomes, {}, { suites: [...suites] }),
    ...files.filter(file => !listed.includes(file)).map(file => `${file}: upstream has this suite, and the profile does not list it`),
    ...listed.filter(file => !files.includes(file)).map(file => `${file}: the profile lists this suite, and upstream has no such file`),
    ...G2.flatMap(({ path, cases }) => {
      const names = there[path] ?? [];
      return [
        ...names.filter(name => !known.get(path)?.has(name)).map(name => `${path} > ${name}: upstream has it, and the profile does not say what to do with it`),
        ...cases.filter(name => !names.includes(name)).map(name => `${path} > ${name}: the profile has it, and upstream's file does not`),
        ...names.filter((name, index) => names.indexOf(name) !== index).map(name => `${path} > ${name}: two cases have this name`),
      ];
    }),
    ...thin.filter(name => !allowed.includes(name)).map(name => `${name}: passes and checks little, and weak.json does not list it`),
    ...allowed.filter(name => !thin.includes(name)).map(name => `${name}: weak.json lists it, and it is not a pass that checks little`),
    ...([passed, later, declined, all].join() === wanted.join() ? [] : [`counts: ${[passed, later, declined, all].join(', ')} run and pass, later, declined and all, and CONFORMANCE.md says ${wanted.join(', ') || 'nothing'}`]),
  ];
}

let suites: Suite[];
let run: Run;
let facts: Facts;

beforeAll(async () => {
  suites = engineSuites();
  // A case that the profile does not know cannot be run. It is reported from `there`.
  const known = new Map(G2.map(({ path, cases }) => [path, new Set(cases)]));
  run = await runSuites(suites.map(({ path, cases }) => ({ path, cases: cases.filter(({ name }) => known.get(path)?.has(name)) })));
  const profile = JSON.parse(text('../../../../docs/design/agent-ui/profile.json')) as { suites: { path: string; protocol: string }[] };
  facts = {
    outcomes: run.outcomes,
    pending: JSON.parse(text('pending.json')) as Pending,
    files: suiteFiles(),
    listed: profile.suites.filter(({ protocol }) => protocol === 'a2ui').map(({ path }) => path),
    there: Object.fromEntries(suites.map(({ path, cases }) => [path, cases.map(({ name }) => name)])),
    thin: run.thin,
    weak: JSON.parse(text('weak.json')) as Record<string, string[]>,
    page: text('../../../../docs/design/agent-ui/CONFORMANCE.md'),
  };
}, 120_000);

it('G2: 0 failed, 0 unexplained, nothing pending', () => {
  const problems = problemsOf(facts);
  const thin = (path: string): number => run.thin.filter(name => name.startsWith(`${path} > `)).length;
  print(
    `G2 (FORMA-485) engine: ${line(counts(run.outcomes))}`,
    ...G2.map(suite => `  ${suite.path}: ${line(counts(run.outcomes, [suite]))}`),
    ...[...run.failures].map(([name, why]) => `  FAILED ${name}: ${why.split('\n')[0]}`),
    ...problems.map(problem => `  STOPS THE GATE ${problem}`),
    `  ${run.thin.length} of the passes check little: the case refuses nothing, and all it expects is that what was sent is there. weak.json names them:`,
    ...G2.filter(({ path }) => thin(path) > 0).map(({ path }) => `    ${path}: ${thin(path)}`),
  );
  expect(problems).toEqual([]);
});

it('red: each thing that the gate is there for stops it', () => {
  const [path, name] = ['conformance/core/data_deletion.yaml', 'test_data_deletion_nested_pointer_sibling_preservation'];
  const place = `${path} > ${name}`;
  const problems = (change: Partial<Facts>): string[] => problemsOf({ ...facts, ...change });
  const outcome = (value: 'failed' | 'skipped'): Outcomes => ({ ...facts.outcomes, [path]: { ...facts.outcomes[path], [name]: value } });
  const names = facts.there[path]!;
  const counted = /counts: /;
  expect(problems({})).toEqual([]);
  expect(problems({ outcomes: outcome('failed') })).toEqual([`${place}: failed`, expect.stringMatching(counted)]);
  expect(problems({ outcomes: outcome('skipped') })).toEqual([`${place}: skipped, and neither the profile nor the pending list says why`, expect.stringMatching(counted)]);
  expect(problems({ pending: { 'FORMA-476': { [path]: [name] } } })).toEqual([`${place}: pending for FORMA-476`]);
  // The key of a later gate is its own.
  expect(problems({ pending: { 'FORMA-503': { 'conformance/agent/catalog_resolution.yaml': ['x'] } } })).toEqual([]);
  expect(problems({ there: { ...facts.there, [path]: [...names, 'a_new_case'] } })).toEqual([`${path} > a_new_case: upstream has it, and the profile does not say what to do with it`]);
  expect(problems({ there: { ...facts.there, [path]: [...names, name] } })).toEqual([`${place}: two cases have this name`]);
  expect(problems({ there: { ...facts.there, [path]: names.filter(each => each !== name) } })).toEqual([`${place}: the profile has it, and upstream's file does not`]);
  expect(problems({ files: [...facts.files, 'conformance/core/a_new_suite.yaml'] })).toEqual(['conformance/core/a_new_suite.yaml: upstream has this suite, and the profile does not list it']);
  expect(problems({ files: facts.files.filter(file => file !== path) })).toEqual([`${path}: the profile lists this suite, and upstream has no such file`]);
  expect(problems({ thin: [...facts.thin, place] })).toEqual([`${place}: passes and checks little, and weak.json does not list it`]);
  expect(problems({ thin: facts.thin.slice(1) })).toEqual([`${facts.thin[0]}: weak.json lists it, and it is not a pass that checks little`]);
  expect(problems({ page: facts.page.replace(/(\| engine \| )\d+/, '$10') })).toEqual([expect.stringMatching(counted)]);
  expect(problems({ page: '' })).toEqual([expect.stringMatching(/says nothing$/)]);
});

/** A category becomes another one that the harness knows. A word it does not know would fail before anything is compared. */
const otherCategory = (category: unknown): string => (category === 'DataError' ? 'CatalogError' : 'DataError');

/**
 * The case with another expectation. Each value under a member `expect...` is changed, and so is the case's `valid`.
 * The components that must be valid and those that must not change places.
 */
function spoil(value: unknown, inside = false, top = true): unknown {
  if (Array.isArray(value)) return inside && value.length === 0 ? ['~'] : value.map(item => spoil(item, inside, false));
  if (isFields(value)) {
    if (inside && Object.keys(value).length === 0) return { '~': null };
    const { validComponents, invalidComponents, ...members } = value;
    const swapped = { ...members, ...(invalidComponents !== undefined && { validComponents: invalidComponents }), ...(validComponents !== undefined && { invalidComponents: validComponents }) };
    if (validComponents !== undefined || invalidComponents !== undefined) return swapped;
    return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, inside && key === 'category' ? otherCategory(member) : spoil(member, inside || key.startsWith('expect') || (top && key === 'valid'), false)]));
  }
  if (!inside) return value;
  if (value === null) return { '~': '~' };
  return typeof value === 'boolean' ? !value : typeof value === 'number' ? (value === 0 ? 1 : -2 * value) : `${String(value)}~`;
}

it('every pass that counts fails when what its case expects is changed', async () => {
  // A case that nothing checks would still pass.
  const unchanged: string[] = [];
  const spoiled = suites.map(({ path, cases }) => ({ path, cases: cases.flatMap(testCase => {
    if (run.outcomes[path]?.[testCase.name] !== 'passed' || run.thin.includes(`${path} > ${testCase.name}`)) return [];
    const changed = spoil(testCase) as Case;
    if (JSON.stringify(changed) !== JSON.stringify(testCase)) return [changed];
    unchanged.push(testCase.action === 'measure_growth' ? testCase.action : testCase.name);
    return [];
  }) }));
  const { outcomes, failures } = await runSuites(spoiled);
  expect(Object.entries(outcomes).flatMap(([path, cases]) => Object.entries(cases).filter(([, outcome]) => outcome === 'passed').map(([name]) => `${path} > ${name}`))).toEqual([]);
  // Each has to fail because something was compared, and not because the harness cannot read the change.
  expect([...failures].filter(([, why]) => why.includes('knows no error category'))).toEqual([]);
  // A timing case expects a ratio and no value.
  expect(unchanged).toEqual(Array(3).fill('measure_growth'));
}, 120_000);

/** The kinds of message that 1.0 has. */
const KINDS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface', 'callRendererFunction', 'agentFunctionResponse'];

interface Scenario { name: string; catalogs: Catalog[]; messages: unknown[] }

const listOf = (messages: unknown): unknown[] => (messages === undefined ? [] : Array.isArray(messages) ? messages : isFields(messages) && Array.isArray(messages.messages) ? messages.messages : [messages]);

/** The messages of a case that sends some, in the order in which its driver sends them. */
function scenarioOf(testCase: Case): Scenario | undefined {
  const { name, action, messages, payload, steps } = testCase;
  if (action === 'schema') {
    const { catalog, before, message } = schemaMessages(testCase);
    return { name, catalogs: [catalog], messages: [...listOf(before), message] };
  }
  const sent = action === 'measure_growth' ? JSON.parse(expand(payload as unknown[], (testCase.sizes as number[])[0]!)) as unknown[]
    : ['process_messages', 'validate', 'get_renderer_data_model'].includes(action) ? [...listOf(steps).flatMap(step => listOf((step as Fields).messages ?? (step as Fields).payload)), ...listOf(messages ?? payload)]
      : [];
  return sent.length === 0 ? undefined : { name, catalogs: catalogsFor(testCase, sent), messages: sent };
}

/** PROFILE.md, "Validation, rule by rule", written out: what each settings of the engine survive. Reading it from them would test nothing. */
const SETTINGS: [string, ValidationConfig, { kinds: boolean; properties: boolean }][] = [
  ['the default', FORMA_VALIDATION, { kinds: true, properties: true }],
  ['permissive', PERMISSIVE_VALIDATION, { kinds: false, properties: true }],
  ['strict', STRICT_VALIDATION, { kinds: false, properties: false }],
];

const UNKNOWN_SETTING = 'a setting the catalog does not give (PROFILE.md)';

function open(catalogs: Catalog[], validation: ValidationConfig) {
  const processor = new MessageProcessor({ catalogs, validation, locale: 'en-US' });
  const reports: A2uiReport[] = [];
  processor.onReport(report => reports.push(report));
  /** The reports of one message: errors, and warnings. */
  const send = (message: unknown) => {
    reports.length = 0;
    processor.processMessages(message);
    return { errors: reports.filter(({ level }) => level === 'error'), warnings: reports.filter(({ level }) => level === 'warning').map(({ message }) => message) };
  };
  /** Whether the catalog of the first component of a message that was taken has its type. Only permissive settings take one that it has not. */
  const knowsFirst = (message: unknown): boolean => {
    const { surfaceId, components } = (message as Record<string, Fields>)[operationOf(message)]!;
    const component = Array.isArray(components) && components.length > 0 ? processor.surface(String(surfaceId))?.component(String((components[0] as Fields).id)) : undefined;
    return component?.catalog()?.components[String(component.type())] !== undefined;
  };
  /** All that an application can see of the surfaces, after the run has ended. */
  const seen = () => {
    reports.length = 0;
    processor.complete();
    const surfaces = processor.surfaceIds().map(id => {
      const surface = processor.surface(id)!;
      return { id, catalogId: surface.catalogId, sendDataModel: surface.sendDataModel, metadata: surface.metadata(), data: surface.dataModel.get('/'), components: surface.componentIds().sort().map(each => surface.component(each).definition()) };
    });
    return { surfaces, sent: processor.getRendererDataModel(), open: [...reports] };
  };
  return { send, knowsFirst, seen };
}

it('messages decorated with what a newer peer adds give the same result, and what is refused is refused', () => {
  const scenarios = suites.flatMap(({ path, cases }) => cases.filter(({ name }) => run.outcomes[path]?.[name] === 'passed').flatMap(testCase => scenarioOf(testCase) ?? []));
  const summary: string[] = [];
  for (const [label, validation, survives] of SETTINGS) {
    const kinds = new Map<string, number>();
    const refused = new Map<string, number>();
    for (const { name, catalogs, messages } of scenarios) {
      const where = `${label}: ${name}`;
      const plain = open(catalogs, validation);
      const decorated = open(catalogs, validation);
      const warnings: string[] = [];
      let valid = 0;
      const refuse = (what: string, message: unknown): void => {
        expect(decorated.send(message).errors, `${where}: ${what} is refused`).toHaveLength(1);
        refused.set(what, (refused.get(what) ?? 0) + 1);
      };
      for (const message of messages) {
        const expected = plain.send(message);
        // Only a valid message is decorated. One that is refused goes as it is, and must be refused in the same words.
        if (expected.errors.length > 0 || !KINDS.includes(operationOf(message))) {
          expect(decorated.send(message).errors, where).toEqual(expected.errors);
          continue;
        }
        valid += 1;
        kinds.set(operationOf(message), (kinds.get(operationOf(message)) ?? 0) + 1);
        for (const [what, each] of Object.entries(alwaysRefused(message))) refuse(what, each);
        if (plain.knowsFirst(message)) refuse(UNKNOWN_SETTING, unknownSetting(message));
        if (!survives.properties) refuse('an unknown property', decorate(message, { properties: true }));
        if (survives.kinds) {
          const beside = decorated.send(unknownKind(message));
          expect(beside.errors, `${where}: an unknown kind is passed over`).toEqual([]);
          warnings.push(...beside.warnings);
        } else refuse('an unknown message kind', unknownKind(message));
        const got = decorated.send(decorate(message, { properties: survives.properties }));
        expect(got.errors, `${where}: the decorated message is taken`).toEqual([]);
        warnings.push(...got.warnings);
      }
      const after = decorated.seen();
      const before = plain.seen();
      expect(undecorated(after), where).toEqual(undecorated(before));
      // What is unknown in an extension point is kept.
      for (const { metadata, components } of after.surfaces) {
        for (const kept of [metadata, ...components.map(each => each!['@metadata'])]) expect(Object.keys((kept as { extensions?: object } | undefined)?.extensions ?? {}), where).toEqual(expect.arrayContaining(PLANTED));
      }
      if (valid > 0 && survives.properties) for (const name of UNKNOWN_PROPERTIES) expect(warnings, `${where}: a warning names ${name}`).toContainEqual(expect.stringMatching(new RegExp(`^${name} `)));
      if (valid > 0 && survives.kinds) expect(warnings.join('\n'), where).toContain('futureSurfaceOperation');
    }
    expect([...kinds.keys()].sort(), label).toEqual(expect.arrayContaining(['createSurface', 'deleteSurface', 'updateComponents', 'updateDataModel']));
    expect(refused.get(UNKNOWN_SETTING), `${label}: ${UNKNOWN_SETTING}`).toBeGreaterThan(0);
    summary.push(`  ${label}: ${[...kinds.values()].reduce((sum, count) => sum + count, 0)} valid messages decorated, ${[...refused.values()].reduce((sum, count) => sum + count, 0)} refusals held`);
  }
  print(`G2: the messages of ${scenarios.length} cases, with what a newer peer adds`, ...summary);
}, 120_000);
