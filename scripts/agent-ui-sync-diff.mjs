/**
 * What changed between two copies of a vendored standard (FORMA-458).
 *
 * Pure functions: a copy is a Map from upstream path to bytes. Everything in
 * the newer copy is untrusted data. It is parsed as JSON or YAML, compared and
 * named; it is never run. Names from it leave here as plain strings, and
 * agent-ui-sync-report.mjs makes them safe to print.
 *
 * Verified by: scripts/agent-ui-sync.test.mjs
 */
import { diff, isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';

// The first pattern that matches decides how a file is compared. Anything else is only listed.
const KINDS = {
  a2ui: [
    ['schema', /^specification\/v1_0\/json\/.+\.json$|^catalogs\/basic\/v1\/catalog\.json$/],
    ['suite', /^conformance\/(?!test_data\/).+\.yaml$|^specification\/v1_0\/test\/cases\/.+\.json$/],
    ['text', /\.md$/],
  ],
  'ag-ui': [
    ['schema', /^(docs\/)?spec\/1\.0\/schema\.json$/],
    ['suite', /^spec\/1\.0\/(conformance\/streams|fixtures)\/.+\.json$/],
    ['bridge', /^middlewares\/a2ui-middleware\//],
    ['text', /\.mdx?$/],
  ],
};

export function kindOf(standard, path) {
  return KINDS[standard].find(([, pattern]) => pattern.test(path))?.[0] ?? 'other';
}

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
// Upstream may name a property `__proto__` or `constructor`; only own keys count.
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);
const keysOf = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])];
const without = (a, b) => a.filter(value => !b.some(other => isDeepStrictEqual(value, other)));

/** Names added to, removed from and changed between two Maps. */
function diffNames(before, after) {
  return {
    added: [...after.keys()].filter(name => !before.has(name)),
    removed: [...before.keys()].filter(name => !after.has(name)),
    changed: [...before.keys()].filter(name => after.has(name) && !isDeepStrictEqual(before.get(name), after.get(name))),
  };
}

// JSON Schema keywords, and the `args` and `instructions` of an A2UI catalog, by the shape of their value. A keyword not named here is
// followed when it holds an object, and compared as one value when it does not.
const NAMED_SCHEMAS = new Map([
  ['properties', 'property'], ['patternProperties', 'property pattern'], ['dependentSchemas', 'dependent schema'],
  ['$defs', 'definition'], ['definitions', 'definition'], ['args', 'argument'],
]);
const VALUE_SETS = new Map([['required', 'required property'], ['enum', 'enum value'], ['type', 'type']]);
const SCHEMA_LISTS = new Set(['oneOf', 'anyOf', 'allOf', 'prefixItems']);
const PLAIN_VALUES = new Set(['const', 'default', 'examples', 'dependentRequired']);
const WORDING = new Set(['title', 'description', '$comment', 'examples', 'instructions']);

/** The changes between two schemas, as `{ at, change, from?, to? }`. `at` is the place inside the definition. */
export function diffSchema(before, after, at = '') {
  if (!isObject(before) || !isObject(after)) {
    return isDeepStrictEqual(before, after) ? [] : [{ at, change: 'schema', from: before, to: after }];
  }
  const inside = name => (at ? `${at}/${name}` : name);
  return keysOf(before, after).flatMap(key => {
    const from = own(before, key);
    const to = own(after, key);
    if (isDeepStrictEqual(from, to)) return [];
    if (NAMED_SCHEMAS.has(key) && isObject(from ?? {}) && isObject(to ?? {})) {
      const label = NAMED_SCHEMAS.get(key);
      const names = keysOf(from ?? {}, to ?? {});
      // An empty object that appeared or went has no name to report, but it is a change.
      if (names.length === 0) return [{ at, change: key, from, to }];
      return names.flatMap(name => {
        if (!Object.hasOwn(from ?? {}, name)) return [{ at, change: `${label} added`, to: name }];
        if (!Object.hasOwn(to ?? {}, name)) return [{ at, change: `${label} removed`, from: name }];
        return diffSchema(from[name], to[name], inside(name));
      });
    }
    if (VALUE_SETS.has(key) && from !== undefined && to !== undefined) return diffSet(VALUE_SETS.get(key), [from].flat(), [to].flat(), at);
    if (SCHEMA_LISTS.has(key) && Array.isArray(from) && Array.isArray(to)) return diffSchemaList(key, from, to, at, inside);
    if (isObject(from) && isObject(to) && !PLAIN_VALUES.has(key)) return diffSchema(from, to, inside(key));
    if (WORDING.has(key)) return [{ at, change: `${key} reworded`, wording: true }];
    return [{ at, change: key, from, to }];
  });
}

function diffSet(label, from, to, at) {
  const changes = [
    ...without(to, from).map(value => ({ at, change: `${label} added`, to: value })),
    ...without(from, to).map(value => ({ at, change: `${label} removed`, from: value })),
  ];
  return changes.length > 0 ? changes : [{ at, change: `${label} order` }];
}

function diffSchemaList(key, from, to, at, inside) {
  const removed = without(from, to);
  const added = without(to, from);
  // The same number on both sides: most likely the same options, edited.
  if (removed.length > 0 && removed.length === added.length) {
    return removed.flatMap((schema, index) => diffSchema(schema, added[index], inside(`${key}[${from.indexOf(schema)}]`)));
  }
  const changes = [
    ...added.map(schema => ({ at, change: `${key} option added`, to: schema })),
    ...removed.map(schema => ({ at, change: `${key} option removed`, from: schema })),
  ];
  return changes.length > 0 ? changes : [{ at, change: `${key} order` }];
}

const DEFINITION_FOLDERS = ['$defs', 'definitions', 'components', 'functions'];
export const SCHEMA_ITSELF = '(top level)';

/** The named definitions of a schema or a catalog, and what is left of the document around them. */
function definitionsOf(schema) {
  const definitions = new Map();
  if (!isObject(schema)) return definitions.set(SCHEMA_ITSELF, schema);
  const folders = DEFINITION_FOLDERS.filter(folder => isObject(own(schema, folder)));
  definitions.set(SCHEMA_ITSELF, Object.fromEntries(Object.entries(schema).filter(([key]) => !folders.includes(key))));
  for (const folder of folders) {
    for (const [name, definition] of Object.entries(schema[folder])) definitions.set(folder === '$defs' ? name : `${folder}/${name}`, definition);
  }
  return definitions;
}

// The vendored schemas nest 12 levels. Far beyond that, comparing or printing one would exhaust the stack.
const DEEPEST = 200;

function parseSchema(bytes) {
  const schema = JSON.parse(bytes.toString('utf8'));
  let level = [schema];
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth > DEEPEST) throw new Error(`nested more than ${DEEPEST} levels deep`);
    level = level.flatMap(value => (typeof value === 'object' && value !== null ? Object.values(value) : []));
  }
  return schema;
}

/** Definitions added, removed and changed between two texts of one schema file. A missing file has no definitions. */
export function diffSchemaFile(before, after) {
  const read = bytes => (bytes === undefined ? new Map() : definitionsOf(parseSchema(bytes)));
  const [from, to] = [read(before), read(after)];
  const { added, removed, changed } = diffNames(from, to);
  return { added, removed, changed: changed.map(name => ({ name, changes: diffSchema(from.get(name), to.get(name)) })) };
}

const FILE_CASE = /^(spec\/1\.0\/(?:conformance\/streams|fixtures))\/(.+?)(\.expect)?\.json$/;
/** Files that together make one case share a stem: `x.json` and `x.expect.json`. */
const stem = path => path.replace(/(\.expect)?\.json$/, '');

/** The cases of the given suite files: suite, then case name, then the case. */
function casesOf(files) {
  const suites = new Map();
  const suite = name => suites.get(name) ?? suites.set(name, new Map()).get(name);
  for (const [path, bytes] of files) {
    const text = bytes.toString('utf8');
    const single = FILE_CASE.exec(path);
    if (single) {
      const cases = suite(single[1]);
      cases.set(single[2], { ...cases.get(single[2]), [single[3] ? 'expected result' : 'input']: text });
      continue;
    }
    const document = path.endsWith('.json') ? JSON.parse(text) : parse(text, { logLevel: 'error' });
    const list = Array.isArray(document) ? document : document?.tests;
    // A suite file that is not a list of cases, such as the list of allowed skips, is one unnamed case.
    if (!Array.isArray(list)) { suite(path).set('(whole file)', document); continue; }
    const cases = suite(path);
    for (const entry of list) {
      const name = String(entry?.name ?? entry?.id ?? entry?.description ?? '(unnamed)');
      let unique = name;
      for (let copy = 2; cases.has(unique); copy += 1) unique = `${name} (${copy})`;
      cases.set(unique, entry);
    }
  }
  return suites;
}

/** Cases added, removed and changed, per suite. `changed` names the parts of the case that differ. */
export function diffCases(before, after) {
  const [from, to] = [casesOf(before), casesOf(after)];
  return [...new Set([...from.keys(), ...to.keys()])].sort().map(suite => {
    const [old, now] = [from.get(suite) ?? new Map(), to.get(suite) ?? new Map()];
    const { added, removed, changed } = diffNames(old, now);
    const parts = (a, b) => (isObject(a) && isObject(b) ? keysOf(a, b).filter(key => !isDeepStrictEqual(own(a, key), own(b, key))) : []);
    return { suite, added, removed, changed: changed.map(name => ({ name, parts: parts(old.get(name), now.get(name)) })) };
  });
}

/** Lines added and removed, as a line diff counts them. */
export function countLines(before, after) {
  const lines = bytes => (bytes === undefined || bytes.length === 0 ? [] : bytes.toString('utf8').replace(/\n$/, '').split('\n'));
  const [from, to] = [lines(before), lines(after)];
  // The line diff needs memory for lines times differences, so equal ends are cut off first.
  while (from.length > 0 && to.length > 0 && from.at(-1) === to.at(-1)) { from.pop(); to.pop(); }
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start += 1;
  const [old, now] = [from.slice(start), to.slice(start)];
  if (old.length === 0 || now.length === 0 || old.length + now.length > 8000) return { added: now.length, removed: old.length };
  const operations = diff(old, now).map(([operation]) => operation);
  // node:util's diff is told "actual, expected", so +1 marks a line only the older text has.
  return { added: operations.filter(value => value === -1).length, removed: operations.filter(value => value === 1).length };
}

/** The text under each heading of a Markdown file. What stands in a code block is no heading. */
function sectionsOf(bytes) {
  const sections = new Map();
  let name = '(before the first heading)';
  let fence;
  for (const line of bytes === undefined ? [] : bytes.toString('utf8').split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark !== undefined && (fence === undefined || mark.startsWith(fence))) fence = fence === undefined ? mark : undefined;
    const heading = fence === undefined && /^#{1,6}\s+(.+?)\s*#*$/.exec(line)?.[1];
    if (heading) {
      name = heading;
      for (let copy = 2; sections.has(name); copy += 1) name = `${heading} (${copy})`;
    }
    sections.set(name, `${sections.get(name) ?? ''}${line}\n`);
  }
  return sections;
}

/** The headings whose text was added, taken away or changed. No test covers a text, so a person has to read these. */
export function changedSections(before, after) {
  const { added, removed, changed } = diffNames(sectionsOf(before), sectionsOf(after));
  return [...changed, ...added, ...removed];
}

/** Everything that differs between two copies of one standard. */
export function compareTrees(standard, before, after) {
  const files = [...new Set([...before.keys(), ...after.keys()])].sort().flatMap(path => {
    const [old, now] = [before.get(path), after.get(path)];
    if (old && now && old.equals(now)) return [];
    return [{ path, kind: kindOf(standard, path), status: old ? (now ? 'changed' : 'removed') : 'added' }];
  });
  const ofKind = kind => files.filter(file => file.kind === kind);
  const unreadable = [];
  // Upstream can publish a file that does not parse. That is a finding, not a crash.
  const attempt = (path, work) => {
    try { return [work()].flat(); } catch (error) { unreadable.push({ path, reason: String(error?.message ?? error) }); return []; }
  };

  const schemas = ofKind('schema').flatMap(({ path, status }) => attempt(path, () => ({ path, status, ...diffSchemaFile(before.get(path), after.get(path)) })));
  const stems = new Map(ofKind('suite').map(({ path }) => [stem(path), path]));
  const cases = [...stems].flatMap(([key, path]) => {
    const pick = tree => [`${key}.json`, `${key}.expect.json`, path].filter((name, index, all) => tree.has(name) && all.indexOf(name) === index).map(name => [name, tree.get(name)]);
    return attempt(path, () => diffCases(pick(before), pick(after)));
  });
  const counted = kind => ofKind(kind).map(({ path, status }) => ({ path, status, ...countLines(before.get(path), after.get(path)) }));
  const text = counted('text').map(file => ({ ...file, sections: changedSections(before.get(file.path), after.get(file.path)) }));
  return { files, schemas, cases: mergeSuites(cases), text, bridge: counted('bridge'), unreadable };
}

// Suites whose cases are single files arrive one case at a time.
function mergeSuites(entries) {
  const suites = new Map();
  for (const { suite, added, removed, changed } of entries) {
    const all = suites.get(suite) ?? { suite, added: [], removed: [], changed: [] };
    all.added.push(...added);
    all.removed.push(...removed);
    all.changed.push(...changed);
    suites.set(suite, all);
  }
  return [...suites.values()].filter(({ added, removed, changed }) => added.length + removed.length + changed.length > 0);
}

const schemaDiffers = ({ added, removed, changed }) => added.length + removed.length + changed.length > 0;

/**
 * The rule for the pin.
 * `none`: nothing differs. `ordinary`: the pin may move in a normal reviewed change.
 * `minor`: a 1.0 schema changed inside its version, or a newer version exists, so a
 * recorded decision comes first. A schema that cannot be read counts as changed.
 */
export function classify({ files, schemas, unreadable, newerVersions, irregular, bridgePackages }, standard) {
  const schemaUnread = unreadable.some(({ path }) => kindOf(standard, path) === 'schema');
  if (newerVersions.length > 0 || schemaUnread || schemas.some(schemaDiffers)) return 'minor';
  const moved = bridgePackages.some(({ pinned, found }) => pinned !== found);
  return files.length + irregular.length > 0 || moved ? 'ordinary' : 'none';
}
