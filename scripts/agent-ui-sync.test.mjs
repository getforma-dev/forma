import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { changedSections, classify, compareTrees, countLines, diffCases, diffSchema, diffSchemaFile, kindOf } from './agent-ui-sync-diff.mjs';
import { code, hasNews, renderReport } from './agent-ui-sync-report.mjs';
import { addRehearsals, checkPackages, checkWatched, compareWeekly, compareWithUpstream, newerVersions } from './agent-ui-sync.mjs';
import { diffGenerated, environmentOf, notTried, readGate, reasonIn, rehearse, REPOSITORY, STANDARDS } from './agent-ui-rehearse.mjs';
import { readManifest, readProvenance, SOURCES, VENDOR_ROOT, writeSource } from './agent-ui-vendor.mjs';

const tree = files => new Map(Object.entries(files).map(([path, value]) => [path, Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))]));
const extras = { irregular: [], newerVersions: [], bridgePackages: [] };
const compare = (standard, before, after, more = {}) => {
  const result = { ...compareTrees(standard, tree(before), tree(after)), ...extras, ...more };
  return { ...result, level: classify(result, standard) };
};
const CONFORMANCE = JSON.parse(readFileSync(new URL('../docs/design/agent-ui/conformance.json', import.meta.url), 'utf8'));
const WATCHED = JSON.parse(readFileSync(new URL('./agent-ui-watch.json', import.meta.url), 'utf8'));
const temporary = t => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-ui-sync-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

// --- Schemas ---------------------------------------------------------------

test('a schema change says what changed: property, type, required, enum value', () => {
  const before = { type: 'object', properties: { id: { type: 'string' }, kind: { enum: ['a', 'b'] }, old: {} }, required: ['id'] };
  const after = { type: 'object', properties: { id: { type: 'number' }, kind: { enum: ['b', 'c'] }, fresh: {} }, required: ['id', 'kind'] };
  assert.deepEqual(diffSchema(before, after), [
    { at: 'id', change: 'type added', to: 'number' },
    { at: 'id', change: 'type removed', from: 'string' },
    { at: 'kind', change: 'enum value added', to: 'c' },
    { at: 'kind', change: 'enum value removed', from: 'a' },
    { at: '', change: 'property removed', from: 'old' },
    { at: '', change: 'property added', to: 'fresh' },
    { at: '', change: 'required property added', to: 'kind' },
  ]);
});

test('a property named like a schema keyword or a prototype key is still a property', () => {
  const before = JSON.parse('{"properties":{"required":{"type":"string"},"constructor":{"type":"string"}}}');
  const after = JSON.parse('{"properties":{"required":{"type":"number"},"__proto__":{"type":"string"},"description":{}}}');
  assert.deepEqual(diffSchema(before, after).map(({ at, change, from, to }) => [at, change, from ?? to]), [
    ['required', 'type added', 'number'], ['required', 'type removed', 'string'],
    ['', 'property removed', 'constructor'], ['', 'property added', '__proto__'], ['', 'property added', 'description'],
  ]);
  assert.deepEqual(diffSchema(JSON.parse('{"constructor":1}'), {}), [{ at: '', change: 'constructor', from: 1, to: undefined }]);
});

test('an edited option is compared with the option it replaced; a new option is named', () => {
  const [a, b, c] = [{ $ref: '#/a' }, { type: 'object', maxProperties: 1 }, { $ref: '#/c' }];
  assert.deepEqual(diffSchema({ oneOf: [a, b] }, { oneOf: [a, { ...b, maxProperties: 2 }] }), [{ at: 'oneOf[1]', change: 'maxProperties', from: 1, to: 2 }]);
  assert.deepEqual(diffSchema({ oneOf: [a, b] }, { oneOf: [c, a, b] }), [{ at: '', change: 'oneOf option added', to: c }]);
});

test('an empty object of names that appears or goes is a change', () => {
  assert.deepEqual(diffSchema({}, { properties: {} }), [{ at: '', change: 'properties', from: undefined, to: {} }]);
  assert.deepEqual(diffSchema({ a: { $defs: {} } }, { a: {} }), [{ at: 'a', change: '$defs', from: {}, to: undefined }]);
});

test('a property named title inside dependentRequired is not wording', () => {
  const [before, after] = [{ dependentRequired: { title: ['a'] } }, { dependentRequired: { title: ['b'] } }];
  assert.deepEqual(diffSchema(before, after), [{ at: '', change: 'dependentRequired', from: { title: ['a'] }, to: { title: ['b'] } }]);
});

test('definitions, components and functions are added, removed and changed by name', () => {
  const file = value => Buffer.from(JSON.stringify(value));
  const result = diffSchemaFile(
    file({ title: 'x', $defs: { Gone: {}, Kept: { type: 'string' }, Same: {} }, components: { Button: { properties: {} } } }),
    file({ title: 'x', $defs: { Kept: { type: 'number' }, Same: {}, New: {} }, components: { Button: { properties: { label: {} } } }, functions: { sum: {} } }),
  );
  assert.deepEqual(result.added, ['New', 'functions/sum']);
  assert.deepEqual(result.removed, ['Gone']);
  assert.deepEqual(result.changed.map(({ name }) => name), ['Kept', 'components/Button']);
});

// --- Conformance cases -----------------------------------------------------

test('conformance cases are compared by name, and a changed case names its parts', () => {
  const path = 'conformance/core/x.yaml';
  const [result] = diffCases(
    tree({ [path]: '- name: gone\n  steps: 1\n- name: edited\n  steps: 1\n  expect: 1\n- name: same\n' }),
    tree({ [path]: '# a comment\n- name: same\n- name: edited\n  steps: 1\n  expect: 2\n- name: twice\n- name: twice\n  steps: 3\n' }),
  );
  assert.deepEqual(result, { suite: path, added: ['twice', 'twice (2)'], removed: ['gone'], changed: [{ name: 'edited', parts: ['expect'] }] });
});

test('an AG-UI case is one file with its expected result, reported once', () => {
  const folder = 'spec/1.0/fixtures/Tool/invalid';
  const { cases, files } = compare('ag-ui',
    { [`${folder}/a.json`]: '{}', [`${folder}/a.expect.json`]: '{"x":1}' },
    { [`${folder}/a.json`]: '{}', [`${folder}/a.expect.json`]: '{"x":2}', [`${folder}/b.json`]: '{}', [`${folder}/b.expect.json`]: '{}' });
  assert.deepEqual(cases, [{ suite: 'spec/1.0/fixtures', added: ['Tool/invalid/b'], removed: [], changed: [{ name: 'Tool/invalid/a', parts: ['expected result'] }] }]);
  assert.equal(files.length, 3);
});

test('every vendored suite file yields named cases', () => {
  for (const standard of SOURCES) {
    const paths = [...readManifest(standard).keys()].filter(path => kindOf(standard, path.slice('upstream/'.length)) === 'suite');
    const suites = new Map(paths.map(path => [path.slice('upstream/'.length), readFileSync(join(VENDOR_ROOT, standard, path))]));
    const cases = diffCases(new Map(), suites);
    const names = cases.flatMap(({ added }) => added);
    assert.ok(names.length > (standard === 'a2ui' ? 1500 : 250), `${standard}: ${names.length} cases`);
    assert.deepEqual(names.filter(name => name.startsWith('(unnamed)')), []);
    // Only the list of allowed skips is not a list of cases.
    assert.deepEqual(cases.filter(({ added }) => added.includes('(whole file)')).map(({ suite }) => suite), standard === 'a2ui' ? ['conformance/allowed_skips.yaml'] : []);
  }
});

test('text changes are counted in lines', () => {
  const count = (a, b) => countLines(a === undefined ? a : Buffer.from(a), b === undefined ? b : Buffer.from(b));
  assert.deepEqual(count('a\nb\nc\nd\n', 'a\nx\nc\ny\nd\nz\n'), { added: 3, removed: 1 });
  assert.deepEqual(count(undefined, 'a\nb\n'), { added: 2, removed: 0 });
  assert.deepEqual(count('a\nb\n', undefined), { added: 0, removed: 2 });
});

test('a changed text names the headings it changed under, and a line of code is no heading', () => {
  const before = '# A\none\n## B\ntwo\n```sh\n# not a heading\n```\n## B\nthree\n';
  const after = before.replace('two', 'TWO').replace('three', 'THREE').replace('# not', '# still not').concat('## C\n');
  assert.deepEqual(changedSections(Buffer.from(before), Buffer.from(after)), ['B', 'B (2)', 'C']);
  assert.deepEqual(changedSections(undefined, Buffer.from('# A\n')), ['A']);
});

// --- The rule for the pin --------------------------------------------------

test('only a schema change or a newer version asks for a decision', () => {
  const schema = 'specification/v1_0/json/common_types.json';
  const level = (before, after, more) => compare('a2ui', before, after, more).level;
  assert.equal(level({ [schema]: '{}' }, { [schema]: '{}' }), 'none');
  assert.equal(level({ [schema]: '{"a":1,"b":2}' }, { [schema]: '{ "b": 2, "a": 1 }' }), 'ordinary', 'formatting alone');
  assert.equal(level({ [schema]: '{}' }, { [schema]: '{"description":"x"}' }), 'minor', 'even wording');
  assert.equal(level({ [schema]: '{}' }, { [schema]: '{ not json' }), 'minor', 'a schema that cannot be read');
  assert.equal(level({}, { [schema]: '{}' }), 'minor', 'a new schema file');
  assert.equal(level({}, { 'conformance/core/x.yaml': '- name: a' }), 'ordinary');
  assert.equal(level({}, { 'conformance/core/x.yaml': '- name: "' }), 'ordinary', 'an unreadable suite');
  assert.equal(level({}, {}, { newerVersions: ['specification/v1_1/'] }), 'minor');
  assert.equal(level({}, {}, { bridgePackages: [{ name: 'p', pinned: '1.0.0', found: '1.0.1' }] }), 'ordinary');
});

test('a schema nested too deeply to print is listed as unreadable', () => {
  const schema = 'spec/1.0/schema.json';
  const nested = depth => `{"$defs":{"A":{"const":${'['.repeat(depth)}${']'.repeat(depth)}}}}`;
  const at = depth => compare('ag-ui', { [schema]: '{}' }, { [schema]: nested(depth) });
  assert.deepEqual(at(20_000).unreadable, [{ path: schema, reason: 'nested more than 200 levels deep' }]);
  assert.equal(at(20_000).level, 'minor');
  assert.deepEqual(at(100).unreadable, []);
  assert.deepEqual(at(100).schemas[0].added, ['A']);
});

test('a higher version folder beside a copied one is found', () => {
  const paths = ['spec/0.9/a', 'spec/1.0/a', 'spec/1.1/a', 'spec/1.1/b', 'spec/draft/a', 'spec/2.0', 'catalogs/v1/a', 'catalogs/v10/a', 'other/v3/a'];
  assert.deepEqual(newerVersions(paths, ['LICENSE', 'spec/1.0/', 'catalogs/v1/', 'conformance/']), ['catalogs/v10/', 'spec/1.1/']);
});

// --- Fetching --------------------------------------------------------------

const git = (folder, ...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
  { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }).trim();

/** A small upstream repository and a vendored copy pinned at its first commit. */
function fixture(t) {
  const folder = temporary(t);
  const upstream = join(folder, 'upstream');
  const root = join(folder, 'vendor');
  mkdirSync(upstream);
  git(upstream, 'init', '--quiet', '--initial-branch=main');
  // GitHub allows both; a plain repository does not by default.
  git(upstream, 'config', 'uploadpack.allowFilter', 'true');
  git(upstream, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const commit = (files, date) => {
    for (const [path, value] of Object.entries(files)) {
      mkdirSync(dirname(join(upstream, path)), { recursive: true });
      writeFileSync(join(upstream, path), typeof value === 'string' ? value : JSON.stringify(value));
    }
    git(upstream, 'add', '--all');
    execFileSync('git', ['-C', upstream, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--message=x'],
      { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    return git(upstream, 'rev-parse', 'HEAD');
  };
  const pinned = commit({
    LICENSE: 'MIT', 'spec/1.0/schema.json': { $defs: { Tool: { type: 'object' } } }, 'docs/spec/1.0/index.mdx': 'one\n', 'outside.txt': 'x',
    'middlewares/a2ui-middleware/src/index.ts': 'one\n', 'middlewares/a2ui-middleware/package.json': { name: '@ag-ui/a2ui-middleware', version: '0.0.16' },
  }, '2026-01-02T00:00:00Z');
  mkdirSync(join(root, 'ag-ui'), { recursive: true });
  const provenance = { ...readProvenance('ag-ui'), commit: pinned, committed: '2026-01-02T00:00:00Z' };
  writeFileSync(join(root, 'ag-ui/PROVENANCE.json'), JSON.stringify(provenance));
  writeSource('ag-ui', upstream, root);
  return { upstream, commit, pinned, options: { root, remote: pathToFileURL(upstream).href } };
}

test('upstream at the pinned commit is "no change"', t => {
  const { pinned, options } = fixture(t);
  const run = compareWithUpstream('ag-ui', { kind: 'given', name: pinned }, options);
  assert.equal(run.level, 'none');
  assert.equal(run.commit, pinned);
  assert.deepEqual(run.files, []);
  assert.match(renderReport({ runs: [run], packages: [] }), /: no change\.\n/);
});

test('a newer upstream commit lists its real differences and nothing outside the included paths', t => {
  const { upstream, commit, options } = fixture(t);
  symlinkSync('/etc/hosts', join(upstream, 'spec-link'));
  mkdirSync(join(upstream, 'spec/1.0/fixtures'), { recursive: true });
  symlinkSync('/etc/hosts', join(upstream, 'spec/1.0/fixtures/link.json'));
  commit({
    'spec/1.0/schema.json': { $defs: { Tool: { type: 'object', required: ['name'] } } }, 'docs/spec/1.0/index.mdx': 'one\ntwo\n', 'outside.txt': 'y',
    'middlewares/a2ui-middleware/package.json': { name: '@ag-ui/a2ui-middleware', version: '0.0.17' },
  }, '2026-01-03T00:00:00Z');
  const run = compareWithUpstream('ag-ui', { kind: 'given', name: 'main' }, options);
  assert.deepEqual(run.files.map(({ path }) => path), ['docs/spec/1.0/index.mdx', 'spec/1.0/schema.json']);
  assert.deepEqual(run.schemas[0].changed, [{ name: 'Tool', changes: [{ at: '', change: 'required', from: undefined, to: ['name'] }] }]);
  assert.deepEqual(run.irregular, ['spec/1.0/fixtures/link.json'], 'a symlink is named, not followed');
  assert.deepEqual(run.bridgePackages, [{ name: '@ag-ui/a2ui-middleware', pinned: '0.0.16', found: '0.0.17' }]);
  assert.equal(run.level, 'minor');
  assert.match(renderReport({ runs: [run], packages: [] }), /\*\*Decision needed: AG-UI\.\*\* .+\n$/, 'the decision ends the report');
});

test('the weekly run compares a newer tag and only names an older or equal one', t => {
  const { upstream, commit, pinned, options } = fixture(t);
  const tagged = () => { const { skipped, level, reference } = compareWeekly('ag-ui', options)[1]; return [reference.name, skipped ?? level]; };
  git(upstream, 'tag', '@ag-ui/x@1.0.0', pinned);
  assert.deepEqual(tagged(), ['@ag-ui/x@1.0.0', 'same']);
  commit({ 'docs/spec/1.0/index.mdx': 'two\n' }, '2026-01-04T00:00:00Z');
  git(upstream, 'tag', 'release/2');
  commit({ 'docs/spec/1.0/index.mdx': 'three\n' }, '2026-01-05T00:00:00Z');
  assert.deepEqual(tagged(), ['release/2', 'ordinary']);
  git(upstream, 'tag', '--delete', 'release/2', '@ag-ui/x@1.0.0');
  git(upstream, 'checkout', '--quiet', '--orphan', 'old');
  commit({ 'docs/spec/1.0/index.mdx': 'zero\n' }, '2025-01-01T00:00:00Z');
  git(upstream, 'tag', 'ancient');
  git(upstream, 'checkout', '--quiet', 'main');
  assert.deepEqual(tagged(), ['ancient', 'older']);
});

test('the name of the newest tag is only printed, whatever git allows in it', t => {
  const { upstream, commit, options } = fixture(t);
  commit({ 'docs/spec/1.0/index.mdx': 'two\n' }, '2026-01-04T00:00:00Z');
  git(upstream, 'tag', '--annotate', '--message=x', 'v2(beta)#1');
  commit({ 'docs/spec/1.0/index.mdx': 'three\n' }, '2026-01-05T00:00:00Z');
  const [, tag] = compareWeekly('ag-ui', options);
  assert.equal(tag.level, 'ordinary');
  assert.equal(tag.commit, git(upstream, 'rev-parse', 'main~1'));
  assert.match(renderReport({ runs: [tag], packages: [] }), /newest tag `v2\(beta\)#1` at /);
});

test('a comparison that fails is a line in the weekly report and does not hide the other', t => {
  const { upstream, commit, options } = fixture(t);
  commit({ 'spec/1.0/schema.json': { $defs: { Tool: { type: 'string' } } } }, '2026-01-03T00:00:00Z');
  const withoutTags = compareWeekly('ag-ui', options);
  assert.deepEqual(withoutTags.map(({ level, failed }) => level ?? failed), ['minor', 'git stopped without a message, as it does when there is nothing to fetch']);
  assert.match(renderReport({ runs: withoutTags, packages: [] }), /\n- \*\*AG-UI\*\*, newest tag: could not be compared: `git stopped [^`]+`\.\n/);

  git(upstream, 'tag', '--annotate', '--message=x', 'blob', 'HEAD:LICENSE');
  const runs = compareWeekly('ag-ui', options);
  assert.deepEqual(runs.map(({ level, failed }) => level ?? failed), ['minor', 'the reference does not lead to a commit']);
  const report = renderReport({ runs, packages: [] });
  assert.match(report, /^<!-- agent-ui-sync: incomplete -->\n/);
  assert.match(report, /newest tag `blob`: could not be compared: `the reference does not lead to a commit`\./);
  assert.match(report, /`type added`: `string`/, 'the default branch is still reported');
  assert.match(report, /\*\*Decision needed: AG-UI\.\*\* .+\n$/);

  git(upstream, 'tag', '--force', 'blob', 'main');
  git(upstream, 'symbolic-ref', 'HEAD', 'refs/heads/gone');
  const [branch, tag] = compareWeekly('ag-ui', options);
  assert.match(branch.failed, /^fatal: .*HEAD/, "git's own reason");
  assert.equal(tag.level, 'minor', 'the tag is still compared');
});

test('a reference that git could read as an option or a refspec is refused', () => {
  for (const name of ['--upload-pack=x', '-x', 'a:b', 'a b', 'a\nb', '']) {
    assert.throws(() => compareWithUpstream('ag-ui', { kind: 'given', name }), /not a commit, tag or branch name/, JSON.stringify(name));
  }
});

test('an edited vendored copy is refused before anything is fetched', t => {
  const root = temporary(t);
  cpSync(join(VENDOR_ROOT, 'ag-ui'), join(root, 'ag-ui'), { recursive: true });
  writeFileSync(join(root, 'ag-ui/upstream/LICENSE'), 'edited');
  assert.throws(() => compareWithUpstream('ag-ui', { kind: 'given', name: 'main' }, { root, remote: 'file:///nonexistent' }), /LICENSE differs from MANIFEST/);
});

test('npm versions: a newer one, a failure and an unusable answer', async () => {
  const answers = { a: { latest: '1.0.1' }, b: { latest: '`@everyone`' } };
  const get = async url => {
    const name = decodeURIComponent(/package\/(.+)\/dist-tags$/.exec(url)[1]);
    if (!answers[name]) throw new Error('offline');
    return { ok: true, json: async () => answers[name] };
  };
  const packages = await checkPackages(['a', 'b', 'c'].map(name => ({ name, version: '1.0.0', why: 'test' })), get);
  assert.deepEqual(packages.map(({ latest }) => latest), ['1.0.1', undefined, undefined]);
  assert.equal(hasNews({ runs: [], packages }), true);
  assert.equal(hasNews({ runs: [], packages: packages.slice(1) }), false);
  assert.match(renderReport({ runs: [], packages }), /1 of 3 differ from npm's latest; 2 could not be checked/);
});

// --- The rehearsal ----------------------------------------------------------

const PROCESSOR = 'conformance/core/message_processor_v1_0.yaml';
const RENDERED = 'conformance/core/adapter_conformance.yaml';
const AGREEMENT = 'conformance/agent/catalog_resolution.yaml';
const DELETION = 'conformance/core/data_deletion.yaml';
const ACTIONS = 'conformance/core/actions.yaml';
/** A name that would be a line of the gate's own. */
const FORGED = 'a: failed\n  STOPS THE GATE b.yaml > c: failed';

/** A newer A2UI: our own copy with `change` made to its files, as a comparison gives it. */
function newer(change) {
  const before = new Map([...readManifest('a2ui').keys()].map(path => [path.slice('upstream/'.length), readFileSync(join(VENDOR_ROOT, 'a2ui', path))]));
  const after = new Map(before);
  change({
    write: (path, value) => after.set(path, Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))),
    json: (path, edit) => { const value = JSON.parse(before.get(path)); edit(value); after.set(path, Buffer.from(JSON.stringify(value))); },
    // A suite in the form of JSON is YAML too.
    suite: (path, edit) => after.set(path, Buffer.from(JSON.stringify(edit(parse(before.get(path).toString('utf8')))))),
  });
  const result = { ...compareTrees('a2ui', before, after), ...extras };
  const commit = 'b'.repeat(40);
  return { standard: 'a2ui', reference: { kind: 'default branch', name: 'HEAD' }, repository: 'https://example.invalid/r', pinned: 'a'.repeat(40), commit, committed: '2027-01-01T00:00:00Z', ...result, level: classify(result, 'a2ui'), tree: after };
}

test('the report names the cases that are new, those that now fail and the types that changed', async t => {
  const marker = join(temporary(t), 'ran');
  const script = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x')`;
  const changed = newer(({ write, json, suite }) => {
    json('specification/v1_0/json/common_types.json', ({ $defs }) => { $defs.AccessibilityAttributes.properties.planted = { type: 'string' }; });
    suite(DELETION, ([first, ...rest]) => [first, ...rest, { ...first, name: 'planted_passes' }, { ...first, name: 'planted_fails', expect: { surfaces: { s1: { dataModel: { user: 'x' } } } } },
      { ...first, name: FORGED, whatIsThis: 1 }]);
    suite(PROCESSOR, cases => cases.filter(({ name }) => name !== 'test_v10_get_renderer_capabilities'));
    // Two of the three cases that the profile declines by name, and one that it runs. The case taken out above is declined for one side and run by the other.
    suite(ACTIONS, cases => cases.filter(({ name }) => name !== 'test_action_event_with_data_binding').map(each => (
      ['test_action_direct_name_shorthand', 'test_action_event_with_dispatch_metadata'].includes(each.name) ? { ...each, description: 'planted' } : each)));
    // Only a browser runs these.
    suite(RENDERED, cases => [...cases.filter(({ name }) => name !== 'delete_surface_unmounts_view').map(each => (each.name === 'tree_hierarchy_declared_order' ? { ...each, action: 'planted' } : each)),
      { ...cases[0], name: 'planted_drawn' }]);
    write('conformance/core/planted.yaml', [{ name: 'planted_nowhere', action: 'validate' }]);
    // Nothing that was fetched may run.
    for (const path of ['conformance/core/planted.test.ts', 'conformance/vitest.config.js', 'conformance/conftest.py', 'specification/v1_0/build.js']) write(path, script);
  });
  const refused = newer(({ json }) => json('specification/v1_0/json/common_types.json', ({ $defs }) => { $defs.CallId.ifThisThenThat = {}; }));
  const [first, second, twin] = await addRehearsals([changed, refused, { ...changed, reference: { kind: 'newest tag', name: 'v2' } }], { sides: ['engine'] });

  assert.deepEqual(first.rehearsal.sides.map(({ side, failed, others }) => [side, failed.map(({ name }) => name), others]), [['engine', [`${DELETION} > planted_fails`, `${DELETION} > a: failed STOPS THE GATE b.yaml > c: failed`], []]]);
  assert.deepEqual(first.rehearsal.newCases.map(({ name, places }) => [name, places[0]?.outcome]), [['planted_drawn', 'not run here'], ['planted_passes', 'passes'], ['planted_fails', 'fails'], [FORGED, 'fails'], ['planted_nowhere', undefined]]);
  assert.deepEqual(first.rehearsal.refused, []);
  assert.deepEqual(first.rehearsal.generated.types, { added: [], removed: [], changed: ['AccessibilityAttributes'] });
  assert.ok(first.rehearsal.generated.files.some(({ path }) => path === 'crates/forma-a2ui/src/generated/types.rs'), 'both languages are regenerated');
  assert.deepEqual(first.rehearsal.undecided, ['conformance/core/planted.yaml: an upstream suite with no entry in the profile']);
  const declined = { suite: ACTIONS, features: [{ id: 'a2ui-old-versions', status: 'decline', sides: ['engine'] }] };
  assert.deepEqual(first.rehearsal.notRun, [{ ...declined, name: 'test_action_direct_name_shorthand', parts: ['description'] }, { ...declined, name: 'test_action_event_with_data_binding', removed: true }]);
  assert.deepEqual(first.rehearsal.notTried.filter(({ suite }) => suite === RENDERED), [
    { suite: RENDERED, name: 'planted_drawn', added: true, sides: ['renderer'] },
    { suite: RENDERED, name: 'tree_hierarchy_declared_order', parts: ['action'], sides: ['renderer'] },
    { suite: RENDERED, name: 'delete_surface_unmounts_view', removed: true, sides: ['renderer'] },
  ]);
  assert.equal(existsSync(marker), false, 'a fetched script did not run');
  const report = renderReport({ runs: [first, second, twin], packages: [] });
  assert.match(report, /- 2 cases fail now:\n {2}- `planted_fails` in `conformance\/core\/data_deletion\.yaml`\. The engine: `[^`]+`\n/);
  assert.match(report, /- 1 question for the profile:\n {2}- `conformance\/core\/planted\.yaml: /);
  assert.match(report, /- Generated types: changed `AccessibilityAttributes`\.\n/);
  assert.match(report, /\n- `planted_passes` in `[^`]+`\. the engine: passes; the validator: not run here\n/);
  assert.match(report, /\n- `planted_nowhere` in `[^`]+`\. The profile has no answer\n/);
  assert.match(report, /\n- removed `test_v10_get_renderer_capabilities` from /);
  assert.match(report, /newest tag `v2` at `b+` \(2027-01-01\): the same files as the default branch\.\n/);

  // A schema that the generator cannot read is a result, and the cases still run.
  assert.deepEqual(second.rehearsal.refused.map(({ script: name }) => name), ['agent-ui-codegen/index.mjs', 'agent-ui-codegen/basic.mjs']);
  assert.match(second.rehearsal.refused[0].reason, /common_types\.json#\/\$defs\/CallId\/ifThisThenThat: unknown keyword/);
  assert.match(second.rehearsal.sides[0].counts, /^\d+ passed, 0 failed, /);
  assert.match(report, /generators refuse the new files, so the rest was tried with what we have:\n {2}- `agent-ui-codegen\/index\.mjs`: `/);
  assert.equal(JSON.parse(readFileSync(new URL('../spec/vendor/a2ui/PROVENANCE.json', import.meta.url), 'utf8')).commit, readProvenance('a2ui').commit);
});

const ALL_CLEAR = /[Nn]o decision needed|every case passes/;
/** A rehearsal in which everything went well. */
const CLEAN = { refused: [], generated: { files: [], types: { added: [], removed: [], changed: [] } }, undecided: [], notRun: [], notTried: [], typeErrors: [], sides: [{ side: 'engine', counts: '1 passed, 0 failed', failed: [], others: [] }], alreadyFailing: [], newCases: [] };

test('a changed or removed case that the profile leaves out by name is work, and no all-clear', () => {
  const run = newer(({ write }) => write('blueprints/README.md', 'x'));
  const written = notRun => renderReport({ runs: [{ ...run, rehearsal: { ...CLEAN, notRun } }], packages: [] });
  assert.match(written([]), /every case passes that the gates of the engine run\.\n[\s\S]+\*\*No decision needed\.\*\* .+\n$/);
  const report = written([
    { suite: 'a.yaml', name: 'one', parts: ['args', 'expect'], features: [{ id: 'x', status: 'decline', sides: ['engine'] }, { id: 'y', status: 'later', sides: ['validator'] }] },
    { suite: 'a.yaml', name: 'two', removed: true, features: [{ id: 'x', status: 'decline' }] },
  ]);
  assert.match(report, /\n- 2 cases that the profile leaves out by name changed or went away upstream\. Read what reopens each entry:\n {2}- `one` in `a\.yaml`\. Changed: `args`, `expect`\. It is declined by `x` for the engine and waits for `y` for the validator\n {2}- `two` in `a\.yaml`\. Upstream removed it\. It is declined by `x`\n/);
  assert.match(report, /\*\*Work needed: A2UI\.\*\* .+\n$/);
  assert.doesNotMatch(report, ALL_CLEAR);
});

test('a suite that no gate of a rehearsal runs is known: the renderer has no browser there, and the validator has a gate beside G2', () => {
  const sidesOf = (suite, standard = 'a2ui') => {
    const { groups } = Object.values(CONFORMANCE.sides).find(suites => suites[suite])[suite];
    return notTried(REPOSITORY, STANDARDS[standard], [{ suite, name: groups.find(({ answer }) => answer === 'run').cases[0] }]).flatMap(({ sides }) => sides);
  };
  assert.deepEqual(sidesOf(RENDERED), ['renderer']);
  assert.deepEqual(sidesOf('conformance/core/index_function.yaml'), ['renderer'], 'the engine runs it too, and that says nothing of the drawing');
  assert.deepEqual(sidesOf(AGREEMENT), ['validator']);
  assert.deepEqual(sidesOf(DELETION), []);
  assert.deepEqual(sidesOf('spec/1.0/fixtures', 'ag-ui'), []);
  const declined = CONFORMANCE.sides.renderer['conformance/adapter/adapter_conformance_v0_9.yaml'].groups[0].cases[0];
  assert.deepEqual(notTried(REPOSITORY, STANDARDS.a2ui, [{ suite: 'conformance/adapter/adapter_conformance_v0_9.yaml', name: declined }]), [], 'nobody runs it');
});

test('a case that only the browser tests run is work when upstream touched it, and no all-clear', () => {
  const run = newer(({ write }) => write('blueprints/README.md', 'x'));
  const report = renderReport({ runs: [{ ...run, rehearsal: { ...CLEAN, notTried: [
    { suite: 'a.yaml', name: 'one', parts: ['action', 'steps'], sides: ['renderer'] },
    { suite: 'a.yaml', name: 'two', added: true, sides: ['validator', 'renderer'] },
    { suite: 'a.yaml', name: 'three', removed: true, sides: ['renderer'] },
  ] } }], packages: [] });
  assert.match(report, /\n- 3 cases that a rehearsal cannot run are new, changed or gone\. Run the checks in section 5 of `docs\/design\/agent-ui\/UPSTREAM\.md`:\n {2}- `one` in `a\.yaml`\. Changed: `action`, `steps`\. For the renderer\n {2}- `two` in `a\.yaml`\. New\. For the validator and the renderer\n {2}- `three` in `a\.yaml`\. Upstream removed it\. For the renderer\n/);
  assert.match(report, /\*\*Work needed: A2UI\.\*\* .+\n$/);
  assert.doesNotMatch(report, ALL_CLEAR);
});

test('a rehearsal that cannot be made is a failure of the report, and not an all-clear', async () => {
  const run = newer(({ write }) => write('conformance/core/x.yaml', '[]'));
  run.tree.set('conformance/../../../../planted', Buffer.from('x'));
  const [rehearsal] = await rehearse([run], { sides: [] });
  assert.match(rehearsal.failed, /is not a path inside the folder/);
  const report = renderReport({ runs: [{ ...run, rehearsal }], packages: [] });
  assert.match(report, /^<!-- agent-ui-sync: incomplete -->\n/);
  assert.match(report, /\*\*Decision not known: A2UI\.\*\* .+\n$/);
  assert.doesNotMatch(report, ALL_CLEAR);
});

test('what runs in a rehearsal knows nothing of the job', () => {
  const job = { PATH: '/bin', HOME: '/home', GH_TOKEN: 'x', GITHUB_TOKEN: 'x', ACTIONS_RUNTIME_TOKEN: 'x', GITHUB_ENV: '/x', GITHUB_PATH: '/x', RUNNER_TEMP: '/x', NODE_OPTIONS: '--require /x' };
  assert.deepEqual(environmentOf(job), { PATH: '/bin', HOME: '/home' });
});

test('what a gate printed is read: counts, failures with their reason, and what else stops it', () => {
  const engine = '\nG2 (FORMA-485) engine: 5 passed, 2 failed, 1 later, 0 declined, 8 in all\n  FAILED a.yaml > x: y: step 0\n  FAILED a.yaml > z: no: failed\n'
    + '  STOPS THE GATE a.yaml > x: y: failed\n  STOPS THE GATE a.yaml > z: failed\n  STOPS THE GATE b.yaml > w: passes and checks little, and weak.json does not list it\n  STOPS THE GATE counts: 5, 1\n';
  const read = readGate({ passed: false, output: engine });
  assert.equal(read.counts, '5 passed, 2 failed, 1 later, 0 declined, 8 in all');
  assert.deepEqual([...read.failed], [['a.yaml > x: y', 'step 0'], ['a.yaml > z', 'no: failed']]);
  assert.deepEqual(read.others, ['b.yaml > w: passes and checks little, and weak.json does not list it']);

  const producer = 'G1 (FORMA-474) producer: 1 passed, 1 failed, 0 later, 0 declined, 2 in all\n  STOPS THE GATE Tool/valid/a: failed: it was read as {"a: failed: b"}\n';
  assert.deepEqual([...readGate({ passed: false, output: producer }, 'fixtures').failed], [['fixtures > Tool/valid/a', 'it was read as {"a: failed: b"}']]);
  assert.deepEqual(readGate({ passed: false, output: producer.split('\n')[0].replace('1 failed', '0 failed') }).others, ['the counts are not those of CONFORMANCE.md']);
  // A gate that never got to its cases has no counts, whatever a case is called.
  const broken = readGate({ passed: false, output: '   Compiling x\nerror[E0063]: missing field `planted`\n --> src/a.rs\n' });
  assert.deepEqual([broken.counts, broken.stopped], [undefined, 'error[E0063]: missing field `planted`']);
  assert.equal(reasonIn({ output: 'file:///x.mjs:3\n\nSchemaError: a#/b: unknown\n    at x', ended: undefined }), 'SchemaError: a#/b: unknown');
  // Cargo ends with an error of its own, which says only that a test failed.
  const stopped = place => `\nrunning 1 test\nx --- FAILED\n\nfailures:\n\n---- x stdout ----\n\nthread 'x' ${place}:\na.yaml: the file yields no cases\nnote: run with \`RUST_BACKTRACE=1\`\n\nerror: test failed, to rerun pass \`-p a --test b\`\n`;
  for (const place of ['panicked at crates/a/tests/b.rs:71:9', '(4711) panicked at crates/a/tests/b.rs:71:9']) {
    assert.equal(readGate({ passed: false, output: stopped(place) }).stopped, 'a.yaml: the file yields no cases');
  }
  assert.equal(reasonIn({ output: '', ended: 'no end after 300 seconds' }), 'no end after 300 seconds');
});

test('a new commit in the header, or a new sentence in a comment, is no changed type', () => {
  const file = (commit, doc, field) => `// Generated.\n// From x at ${commit}.\n\n/** ${doc}. */\nexport interface A {\n  a?: ${field};\n}\n\nexport type B = 'x';\n`;
  const [path, before] = ['packages/x/src/generated/types.ts', file('1', 'one', 'string')];
  const differ = after => diffGenerated(new Map([[path, before]]), new Map([[path, after]]));
  assert.deepEqual(differ(file('2', 'one', 'string')), { files: [], types: { added: [], removed: [], changed: [] } });
  assert.deepEqual(differ(file('2', 'two', 'string')), { files: [{ path, added: 1, removed: 1 }], types: { added: [], removed: [], changed: [] } });
  assert.deepEqual(differ(file('2', 'one', 'number').replace('type B', 'type C')).types, { added: ['C'], removed: ['B'], changed: ['A'] });
});

// --- The discussions we watch -----------------------------------------------

test('the watch list holds each upstream discussion that the profile names, and no other', () => {
  const profile = readFileSync(new URL('../docs/design/agent-ui/profile.json', import.meta.url), 'utf8');
  const named = new Set([...profile.matchAll(/\(#(\d+)\)/g)].map(([, number]) => Number(number)));
  assert.deepEqual(WATCHED.map(({ number }) => number).sort(), [...named].sort());
});

test('of a discussion only its state, a count, a date and the title are taken, and the title stays text', async () => {
  const answers = {
    1: { state: 'open', title: HOSTILE, comments: 3, updated_at: '2026-12-01T00:00:00Z', body: 'planted' },
    2: { state: 'closed', title: 'done', comments: 1, updated_at: '2026-12-02T00:00:00Z' },
    3: { state: '</details> @everyone', title: 'x', comments: 1, updated_at: '2026-12-02T00:00:00Z' },
    4: { state: 'open', title: 'x', comments: '@everyone', updated_at: '2026-12-02T00:00:00Z' },
  };
  const get = async url => {
    const number = /^https:\/\/api\.github\.com\/repos\/o\/r\/issues\/(\d)$/.exec(url)[1];
    if (number === '6') throw new Error('offline');
    return { ok: number !== '5', json: async () => answers[number] };
  };
  const watched = await checkWatched([1, 2, 3, 4, 5, 6].map(number => ({ repository: 'o/r', number, topic: `Topic ${number}`, touches: 'ours' })), get);
  assert.deepEqual(watched.map(({ state }) => state), ['open', 'closed', undefined, undefined, undefined, undefined]);
  const report = renderReport({ runs: [], packages: [], watched });
  assert.match(report, /\*\*Upstream discussions we watch\*\*: 1 open, 1 closed, 4 not known\.\n/);
  assert.match(report, /\n- \[Topic 2\]\(https:\/\/redirect\.github\.com\/o\/r\/issues\/2\), which touches "ours": closed, 1 comment, last change 2026-12-02: `done`\n/);
  assert.match(report, /\n\nAn upstream discussion that touches one of our additions has closed: Topic 2\.\n\n\*\*What changed upstream\*\*\n/, 'a closed discussion is at the top');
  const lastLine = text => text.trimEnd().split('\n').at(-1);
  const unanswered = watched.map(({ repository, number, topic, touches }) => ({ repository, number, topic, touches }));
  assert.equal(lastLine(report), lastLine(renderReport({ runs: [], packages: [], watched: unanswered })), 'a week without an answer from GitHub changes nothing in the line that the workflow posts');
  const outside = report.replace(/`[^`\n]*`/g, '');
  assert.doesNotMatch(outside, /@|closes|planted/);
  assert.equal(outside.split('<details>').length, outside.split('</details>').length);
  assert.equal(hasNews({ runs: [], packages: [], watched }), true);
  assert.equal(hasNews({ runs: [], packages: [], watched: watched.slice(0, 1) }), false);
});

// --- The report ------------------------------------------------------------

const HOSTILE = '`` @everyone closes #1 </details> <!-- \n\n</details>\n# x\u2028- y\u202e ![i](http://x.invalid/i) `';

function hostileRun() {
  const schema = { [HOSTILE]: { enum: [HOSTILE], properties: { [HOSTILE]: { const: HOSTILE } } } };
  const edited = { [HOSTILE]: { enum: ['x'], [HOSTILE]: HOSTILE, properties: { [HOSTILE]: { const: 1 } } } };
  const result = compare('a2ui',
    { 'specification/v1_0/json/a.json': { $defs: schema }, 'conformance/core/x.yaml': JSON.stringify([{ name: HOSTILE, [HOSTILE]: 1 }]) },
    {
      'specification/v1_0/json/a.json': { $defs: edited }, 'conformance/core/x.yaml': JSON.stringify([{ name: HOSTILE, [HOSTILE]: 2 }, { name: `${HOSTILE}2` }]),
      [`${HOSTILE}.md`]: 'x', [`conformance/${HOSTILE}.yaml`]: '{', [`specification/v1_0/json/${HOSTILE.replaceAll('\n', '')}.json`]: '{ @x',
    },
    { irregular: [HOSTILE], newerVersions: [HOSTILE], bridgePackages: [{ name: 'p', pinned: '1', found: HOSTILE }] });
  const commit = 'a'.repeat(40);
  return { standard: 'a2ui', reference: { kind: 'newest tag', name: HOSTILE }, repository: 'https://example.invalid/r', pinned: commit, commit, committed: '2026-01-01T00:00:00Z', ...result };
}

test('upstream text cannot leave its code span', () => {
  const report = renderReport({ runs: [hostileRun()], packages: [] });
  assert.ok(report.split('@everyone').length > 10, 'the hostile text is in the report');
  // What GitHub would read as Markdown or HTML once the code spans are gone.
  const outside = report.replace(/`[^`\n]*`/g, '');
  assert.doesNotMatch(outside, /@|#1|closes|x\.invalid\/i/);
  assert.equal(outside.split('<details>').length, outside.split('</details>').length);
  assert.equal(outside.split('<!--').length, 2, 'only the marker is a comment');
  assert.doesNotMatch(report, /[\u2028\u202e]/);
});

test('every name in a list is printed whole', () => {
  const cases = more => JSON.stringify([{ name: 'a_case', arguments: 1, expectation: 1, ...more }]);
  const run = newer(({ write }) => write('blueprints/README.md', 'x'));
  const result = compare('a2ui',
    { 'specification/v1_0/docs/a.md': '# First heading\none\n# Second heading\none\n', 'conformance/core/x.yaml': cases() },
    { 'specification/v1_0/docs/a.md': '# First heading\ntwo\n# Second heading\ntwo\n', 'conformance/core/x.yaml': cases({ arguments: 2, expectation: 2 }) },
    { newerVersions: ['specification/v1_1/', 'specification/v2_0/'] });
  const report = renderReport({ runs: [{ ...run, ...result, rehearsal: { ...CLEAN, undecided: ['first question', 'second question'], typeErrors: ['first error', 'second error'] } }], packages: [] });
  assert.match(report, /newer version published: `specification\/v1_1\/`, `specification\/v2_0\/`;/);
  assert.match(report, /No case may cover it:\n {2}- `First heading`, `Second heading` in `specification\/v1_0\/docs\/a\.md`\n/);
  assert.match(report, /\+2 −2 lines, under `First heading`, `Second heading`\n/);
  assert.match(report, /changed `a_case` in `conformance\/core\/x\.yaml`: `arguments`, `expectation`\n/);
  assert.match(report, /`first question`\n {2}- `second question`\n[\s\S]+`first error`\n {2}- `second error`\n/);
  assert.doesNotMatch(report, /…/);
});

test('a change in any upstream text that our design documents name is something to read', () => {
  const folder = new URL('../docs/design/agent-ui/', import.meta.url);
  const documents = readdirSync(folder).filter(name => name.endsWith('.md')).map(name => readFileSync(new URL(name, folder), 'utf8')).join('\n');
  const named = SOURCES.flatMap(standard => [...readManifest(standard).keys()].map(path => ({ standard, path: path.slice('upstream/'.length) })))
    // A README is named by its folder, and too many share the name to tell which is meant.
    .filter(({ standard, path }) => kindOf(standard, path) === 'text' && !path.endsWith('README.md') && documents.includes(path.split('/').at(-1)));
  const paths = named.map(({ path }) => path);
  for (const path of ['conformance/conformance_harness_implementation_guide.md', 'blueprints/modules/a2ui_core.blueprint.md', 'docs/spec/1.0/basic/processing.mdx']) assert.ok(paths.includes(path), path);
  const reportOn = (standard, path) => {
    const run = newer(() => {});
    return renderReport({ runs: [{ ...run, standard, ...compare(standard, { [path]: '# Limits\n10,000\n' }, { [path]: '# Limits\n500\n' }), rehearsal: CLEAN }], packages: [] });
  };
  for (const { standard, path } of named) {
    const report = reportOn(standard, path);
    assert.ok(report.includes(`No case may cover it:\n  - \`Limits\` in \`${path}\``), path);
    assert.match(report, /\*\*Work needed: .+\n$/, path);
  }
  for (const path of ['blueprints/features/skill_generator.blueprint.md', 'conformance/test_data/skills/x.skill.md']) assert.match(reportOn('a2ui', path), /\*\*No decision needed\.\*\* .+\n$/, path);
});

test('without a known answer the report says so instead of "no decision needed"', () => {
  const failed = { standard: 'a2ui', reference: { kind: 'default branch', name: 'HEAD' }, failed: HOSTILE };
  const report = renderReport({ runs: [failed], packages: [] });
  assert.equal(hasNews({ runs: [failed], packages: [] }), true);
  assert.match(report, /\*\*Decision not known: A2UI\.\*\* .+\n$/);
  assert.doesNotMatch(report, /[Nn]o decision needed/);
  assert.doesNotMatch(report.replace(/`[^`\n]*`/g, ''), /@|#1|closes/);
});

test('"wording only" is said only when every change is wording', () => {
  const summary = (before, after) => {
    const path = 'spec/1.0/schema.json';
    const result = compare('ag-ui', { [path]: { $defs: { A: before } } }, { [path]: { $defs: { A: after } } });
    const commit = 'a'.repeat(40);
    return renderReport({ runs: [{ standard: 'ag-ui', reference: { kind: 'given', name: 'main' }, commit, committed: '2026-01-01', ...result }], packages: [] });
  };
  assert.match(summary({ title: 'a' }, { title: 'b' }), /1 changed \(wording only\)/);
  const emptied = summary({}, { properties: {} });
  assert.match(emptied, /1 changed;/);
  assert.match(emptied, /`A` in `spec\/1\.0\/schema\.json`: `properties` added: `\{\}`/);
});

test('code() always gives one closed span', () => {
  for (const value of ['', '`', '\n', ' a ', '😀'.repeat(500), undefined, null, { a: '`' }]) assert.match(code(value), /^`[^`\n]+`$/u);
});

test('a long report is shortened until it fits, and says so', () => {
  const run = hostileRun();
  run.files = Array.from({ length: 5000 }, (_, index) => ({ path: `conformance/${index}`, kind: 'other', status: 'added' }));
  const report = renderReport({ runs: [run], packages: [] }, 20_000);
  assert.ok(report.length <= 20_000);
  assert.match(report, /\*\*All files \(5000\)\*\*/);
  assert.match(report, /- \d+ more, not shown here/);
  assert.match(report, /\*\*Decision needed: A2UI\.\*\* .+\n$/);
  assert.ok(renderReport({ runs: [run], packages: [] }).includes('conformance/4999'), 'without a limit nothing is left out');
});

// --- The workflow ----------------------------------------------------------

test('the weekly workflow has least permissions, skips forks and gives the token to one step', async () => {
  const { parse } = await import('yaml');
  const workflow = parse(readFileSync(new URL('../.github/workflows/agent-ui-upstream.yml', import.meta.url), 'utf8'));
  assert.deepEqual(workflow.permissions, { contents: 'read', issues: 'write' });
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(Object.keys(workflow.jobs), ['report']);
  const { report } = workflow.jobs;
  assert.equal(report.if, "github.repository == 'getforma-dev/forma'");
  assert.equal(report.permissions, undefined);
  assert.equal(report.steps.find(step => step.uses?.startsWith('actions/checkout@')).with['persist-credentials'], false);
  assert.deepEqual(report.steps.filter(step => JSON.stringify(step).includes('github.token')).map(step => step.name), ['Open or update the one report issue']);
  assert.doesNotMatch(JSON.stringify(workflow), /secrets\./);
  // An expression inside a script would paste text into the shell.
  for (const step of report.steps) assert.doesNotMatch(step.run ?? '', /\$\{\{/);
});

/** Run one step's script with a stand-in for `gh` that answers from `issue` and records each call that writes. */
async function runStep(t, name, report, issue) {
  const { parse } = await import('yaml');
  const workflow = parse(readFileSync(new URL('../.github/workflows/agent-ui-upstream.yml', import.meta.url), 'utf8'));
  const folder = temporary(t);
  writeFileSync(join(folder, 'report.md'), report);
  writeFileSync(join(folder, 'body'), issue ?? '');
  writeFileSync(join(folder, 'calls'), '');
  writeFileSync(join(folder, 'gh'), `#!/usr/bin/env bash
case "$*" in
  *--method*) printf '%s\\n' "$*" >> "$RUNNER_TEMP/calls" ;;
  *"issues?"*) ${issue === undefined ? ':' : 'echo 7'} ;;
  *"issues/7 --jq .body") cat "$RUNNER_TEMP/body"; echo ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
  const { run } = workflow.jobs.report.steps.find(step => step.name === name);
  const { status, stderr } = spawnSync('bash', ['-e', '-c', run], {
    encoding: 'utf8', env: { PATH: `${folder}:${process.env.PATH}`, RUNNER_TEMP: folder, GITHUB_REPOSITORY: 'o/r', TITLE: 'the title' },
  });
  return { status, stderr, folder, calls: readFileSync(join(folder, 'calls'), 'utf8').split('\n').filter(Boolean) };
}

test('the issue is opened on news, and a changed decision is also a comment', async t => {
  const step = 'Open or update the one report issue';
  const written = async (report, issue) => {
    const { status, stderr, folder, calls } = await runStep(t, step, report, issue);
    assert.equal(status, 0, stderr);
    return calls.map(call => call.replace(folder, '')).map(call => call.replace('api --silent --method ', ''));
  };
  const [news, quiet] = [renderReport({ runs: [hostileRun()], packages: [] }), renderReport({ runs: [], packages: [] })];
  const open = 'POST repos/o/r/issues -f title=the title -F body=@/report.md';
  const edit = 'PATCH repos/o/r/issues/7 -F body=@/report.md';
  assert.deepEqual(await written(quiet), []);
  assert.deepEqual(await written(news), [open]);
  assert.deepEqual(await written(news, news), [edit]);
  assert.deepEqual(await written(news, news.replaceAll('\n', '\r\n')), [edit], 'a body edited on the site has other line ends');
  const [comment, ...rest] = await written(news, quiet);
  assert.match(comment, /^POST repos\/o\/r\/issues\/7\/comments -f body=\*\*Decision needed: A2UI\.\*\* [^`@]+$/);
  assert.deepEqual(rest, [edit]);
});

test('a comparison that failed fails the job, after the issue is written', async t => {
  const { parse } = await import('yaml');
  const step = 'Fail when a comparison could not be made';
  const workflow = parse(readFileSync(new URL('../.github/workflows/agent-ui-upstream.yml', import.meta.url), 'utf8'));
  assert.equal(workflow.jobs.report.steps.at(-1).name, step);
  const failed = { standard: 'a2ui', reference: { kind: 'default branch', name: 'HEAD' }, failed: 'x' };
  assert.equal((await runStep(t, step, renderReport({ runs: [failed], packages: [] }))).status, 1);
  assert.equal((await runStep(t, step, renderReport({ runs: [hostileRun()], packages: [] }))).status, 0);
});
