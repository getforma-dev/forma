/**
 * What upstream's own validator says about many small messages, whole and broken (FORMA-554),
 * and its safety check about many patterns of the `regex` function (FORMA-573).
 *
 * `spec/agent-ui/corpus/validation/upstream-verdicts.json` holds the answers of
 * `@a2ui/web_core`, at the version in `agent-ui-packages.json`. The tests build
 * the same messages and patterns and compare their own answers with it, so they need neither
 * the package nor a network. Run this again when the version, the messages or the patterns change.
 *
 * Usage:
 *   node scripts/a2ui-upstream-verdicts.mjs            ask upstream and write the file
 *   node scripts/a2ui-upstream-verdicts.mjs --check    ask upstream and fail if the file would change
 *
 * The package is a development tool (docs/design/agent-ui/PROFILE.md, "Upstream
 * policy"). The first run installs it, with install scripts off, under
 * `node_modules/.cache/`, which git ignores. No package.json names it.
 *
 * Verified by: packages/a2ui/tests/validation/differential.test.ts > "the recorded answers are for these messages"
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patterns, REFUSALS } from './a2ui-regex-patterns.mjs';
import { breakages, readExamples, seeds } from './agent-ui-codegen/a2ui-corpus.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const FILE = join(ROOT, 'spec/agent-ui/corpus/validation/upstream-verdicts.json');
const CATALOG = JSON.parse(readFileSync(join(ROOT, 'spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'), 'utf8'));

const text = id => ({ id, component: 'Text', text: id });
const create = (components, more = {}) => ({ version: '1.0', createSurface: { surfaceId: 's', catalogId: CATALOG.catalogId, ...(components && { components }), ...more } });
const update = components => ({ version: '1.0', updateComponents: { surfaceId: 's', components } });
const card = (id, child) => ({ id, component: 'Card', child });

/** Trees to break. The surface has a root, `a` and `b` when the message comes. */
const TREES = [
  update([text('a')]),
  update([{ id: 'root', component: 'Column', children: ['a', 'b', 'a'] }, card('a', 'c'), text('c')]),
  update([{ id: 'root', component: 'List', children: { componentId: 'a', path: '/rows' } }]),
  update([{ id: 'a', component: 'Tabs', tabs: [{ title: 't', child: 'c' }] }, { id: 'c', component: 'Text', text: { '@call': 'formatString', args: { value: { '@path': 'x' } } } }]),
  update([{ id: 'b', component: 'Button', child: 'c', action: { event: { name: 'go', context: { n: { '@path': '/n' } } } }, '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/n' } } }, message: 'm' }] }, text('c')]),
];

/** One message at a time, whole or with one thing changed: `{ setup, message }`. `setup` is what the page got before. */
export function* sequences() {
  // Upstream passes over a message with an empty surface id without a word, so its answer says nothing.
  for (const item of everySequence()) if (!Object.values(item.message ?? {}).some(body => body?.surfaceId === '')) yield item;
}

function* everySequence() {
  const setup = [create([{ id: 'root', component: 'Column', children: ['a', 'b'] }, text('a'), text('b')], { dataModel: { n: 1, rows: [{ x: 1 }] } })];
  for (const { messages } of readExamples()) for (const [index, message] of messages.entries()) yield { setup: messages.slice(0, index), message };
  for (const message of TREES) for (const changed of [message, ...breakages(message)]) yield { setup, message: changed };

  // An address is any text with a scheme and no whitespace. The examples have only plain ones.
  for (const rest of ['Käse', '?q={x}', 'a|b', '%zz']) yield { setup, message: update([{ id: 'a', component: 'Text', text: { '@call': 'openUrl', args: { url: `https://example.com/${rest}` } } }]) };

  const all = seeds();
  /** The smallest value of each name. */
  const smallest = (definition, name) => [...new Map(all.get(definition).toReversed().map(value => [value[name], value])).values()];
  for (const call of smallest('BasicFunctionCall', '@call')) for (const changed of [call, ...breakages(call)]) yield { setup, message: update([{ id: 'a', component: 'Text', text: changed }]) };
  for (const component of smallest('BasicComponent', 'component')) {
    for (const changed of [component, ...breakages(component)]) yield { setup, message: update([changed]) };
  }
  const messages = all.get('AgentToRendererMessage').filter(value => JSON.stringify(value).length < 160 && !('callRendererFunction' in value) && !('agentFunctionResponse' in value));
  for (const seed of messages) {
    const named = JSON.parse(JSON.stringify(seed), (key, value) => (key === 'surfaceId' && typeof value === 'string' ? 's' : key === 'catalogId' && typeof value === 'string' ? CATALOG.catalogId : value));
    for (const changed of [named, ...breakages(named)]) yield { setup: 'createSurface' in named ? [] : setup, message: changed };
  }
}

export const digestOf = list => createHash('sha256').update(JSON.stringify(list)).digest('hex');

/** The pinned package, installed if it is not there. */
async function upstream() {
  const { name, version } = JSON.parse(readFileSync(join(import.meta.dirname, 'agent-ui-packages.json'), 'utf8')).find(({ name }) => name === '@a2ui/web_core');
  const folder = join(ROOT, 'node_modules/.cache/a2ui-upstream', version);
  const installed = join(folder, 'node_modules', name);
  if (!existsSync(installed)) {
    mkdirSync(folder, { recursive: true });
    execFileSync('npm', ['install', '--prefix', folder, '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', `${name}@${version}`], { stdio: 'inherit' });
  }
  const found = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version;
  if (found !== version) throw new Error(`${installed} is ${found}, not ${version}`);
  const load = path => import(pathToFileURL(join(installed, path)).href);
  return { name, version, module: await load('src/index.js'), regex: await load('src/common/regex_subset.js') };
}

/** One character for each message: `.` for one that upstream takes, `x` for one that it refuses. */
function answers({ Catalog, MessageProcessor, RELAXED_VALIDATION }, list, validationConfig) {
  const catalog = Catalog.fromJson(CATALOG);
  return list.map(({ setup, message }) => {
    const processor = new MessageProcessor([catalog], undefined, validationConfig && { validationConfig });
    // What came before is not what is asked about.
    for (const earlier of setup) processor.processMessages([earlier], { validationConfig: RELAXED_VALIDATION });
    try {
      processor.processMessages([message]);
      return '.';
    } catch {
      return 'x';
    }
  }).join('');
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const list = [...sequences()];
  const { name, version, module, regex } = await upstream();
  const asked = patterns().map(pattern => regex.analyzeRegex(pattern));
  const written = `${JSON.stringify({
    about: 'Written by `node scripts/a2ui-upstream-verdicts.mjs`. Do not edit. One character for each message: "." taken, "x" refused.',
    package: `${name}@${version}`,
    messages: list.length,
    digest: digestOf(list),
    permissive: answers(module, list),
    strict: answers(module, list, module.STRICT_VALIDATION),
    aboutPatterns: 'The same for the patterns of scripts/a2ui-regex-patterns.mjs. A pattern that is refused has the letter of its reason there.',
    patterns: asked.length,
    regex: asked.map(answer => (answer.ok ? '.' : REFUSALS[answer.reason])).join(''),
  }, null, 2)}\n`;
  const same = existsSync(FILE) && readFileSync(FILE, 'utf8') === written;
  if (process.argv.includes('--check')) {
    if (!same) {
      console.error('upstream-verdicts.json is out of date\nrun `node scripts/a2ui-upstream-verdicts.mjs` and commit the result');
      process.exit(1);
    }
    console.log('upstream-verdicts.json is up to date');
  } else {
    writeFileSync(FILE, written);
    console.log(`${list.length} messages and ${asked.length} patterns, asked of ${name}@${version}`);
  }
}
