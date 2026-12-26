// Upstream's compact notation, Express, against the JSON that the kit asks a model for: pairs of both for the same
// screens, as texts to count, and the count.
//
//   node evals/agent-ui/express-pairs.mjs pairs <folder>                    upstream's own pairs of both notations
//   node evals/agent-ui/express-pairs.mjs ours <recording.jsonl> <folder>   recorded answers, and the same screens in Express
//   node evals/agent-ui/express-pairs.mjs prompts <folder>                  what a model is told about the Basic Catalog, in three forms
//   node evals/agent-ui/express-pairs.mjs count <file>...                   the tokens of each text, as the model's provider counts them
//
// Upstream's cases are read as data. Nothing of upstream is run: the Express of our own screens is written here, after
// the rules that `conformance/agent/express/compiler.yaml` states, and no compiler has read it. It is an estimate.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

const ROOT = resolve(import.meta.dirname, '../..');
const read = path => readFileSync(resolve(ROOT, path), 'utf8');
const [, , command, ...rest] = process.argv;
const write = (folder, name, text) => { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, name), text); console.log(`${name}: ${text.length} characters`); };
/** JSON as a model writes it: a blank after each colon and comma. */
const spaced = value => JSON.stringify(value, null, 1).replace(/\n\s*/g, ' ').replace(/([[{]) /g, '$1').replace(/ ([\]}])/g, '$1');

/** The settings of each component in the order of the catalog's instructions, which is the order of its document. */
function orders(instructions) {
  const order = new Map();
  for (const [, name, body] of instructions.matchAll(/^(\w+) \{\n([\s\S]*?)\n\}/gm)) order.set(name, [...body.matchAll(/^ {2}"?([@\w]+)"?\??:/gm)].map(([, setting]) => setting));
  return order;
}

const isName = text => /^[\p{ID_Start}_][\p{ID_Continue}]*$/u.test(text);
/** A value in Express: a path as `$/path`, a call as `name(...)`, an action as `Event(...)`, a map with bare keys. */
function express(value) {
  if (Array.isArray(value)) return `[${value.map(express).join(', ')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (typeof value['@path'] === 'string') return `$${value['@path']}`;
  if (typeof value['@call'] === 'string') return `${value['@call']}(${Object.entries(value.args ?? {}).map(([name, argument], at, all) => (all.length === 1 ? express(argument) : `${name}=${express(argument)}`)).join(', ')})`;
  if (value.event) return `Event(${[JSON.stringify(value.event.name), ...(value.event.context ? [express(value.event.context)] : []), ...(value.event.userMessage ? [`userMessage=${express(value.event.userMessage)}`] : [])].join(', ')})`;
  if (value.functionCall) return express(value.functionCall);
  if (typeof value.componentId === 'string' && typeof value.path === 'string') return `_template($${value.path}, ${value.componentId})`;
  return `{${Object.entries(value).map(([key, inner]) => `${isName(key) ? key : JSON.stringify(key)}: ${express(inner)}`).join(', ')}}`;
}
/** A child is a variable, not a text. */
const CHILDREN = new Set(['child', 'children', 'trigger', 'content']);
const reference = (name, value) => (CHILDREN.has(name) ? (Array.isArray(value) ? `[${value.join(', ')}]` : typeof value === 'string' ? value : express(value)) : express(value));
function component({ id, component: name, ...settings }, order) {
  const known = order.get(name) ?? [];
  const names = Object.keys(settings).sort((one, other) => (known.indexOf(one) + 1 || 99) - (known.indexOf(other) + 1 || 99));
  // Positional while the settings come in the catalog's order without a gap, by name after that.
  let positional = true;
  const written = names.map((setting, at) => {
    positional &&= known[at] === setting;
    return positional ? reference(setting, settings[setting]) : `${setting}=${reference(setting, settings[setting])}`;
  });
  return `${id} = ${name}(${written.join(', ')})`;
}
function leaves(value, path, lines) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0) for (const [key, inner] of Object.entries(value)) leaves(inner, `${path}/${key}`, lines);
  else lines.push(`$${path || '/'} = ${express(value)}`);
}
function block(messages, order) {
  const lines = [];
  for (const message of messages) {
    const create = message.createSurface, update = message.updateComponents, data = message.updateDataModel;
    if (create) {
      lines.push(`surface(${JSON.stringify(create.surfaceId)})`);
      if (create.dataModel) leaves(create.dataModel, '', lines);
      for (const one of create.components ?? []) lines.push(component(one, order));
    } else if (update) {
      lines.push(`surface(${JSON.stringify(update.surfaceId)}, update=true)`);
      for (const one of update.components) lines.push(component(one, order));
    } else if (data) {
      lines.push(`surface(${JSON.stringify(data.surfaceId)}, update=true)`, `$${data.path ?? '/'} = ${express(data.value)}`);
    }
  }
  return `<a2ui>\n${lines.join('\n')}\n</a2ui>`;
}

if (command === 'pairs') {
  const cases = parse(read('spec/vendor/a2ui/upstream/conformance/agent/express/compiler.yaml'));
  const pairs = cases.filter(({ action, input, expect }) => action === 'compile' && typeof input === 'string' && Array.isArray(expect));
  console.log(`${pairs.length} pairs`);
  write(rest[0], 'pairs.express.txt', pairs.map(({ input }) => `<a2ui>\n${input}\n</a2ui>`).join('\n'));
  write(rest[0], 'pairs.json.txt', pairs.map(({ expect }) => spaced({ messages: expect })).join('\n'));
} else if (command === 'ours') {
  const order = new Map([...orders(read('packages/a2ui/src/generated/basic-instructions.md')), ...orders(read('packages/a2ui/tests/fixtures/workshop/generated/instructions.md'))]);
  const runs = readFileSync(rest[0], 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  // A model writes the components and the data. These are the messages that the kit writes from them.
  const up = new Set(JSON.parse(read('evals/agent-ui/requests.json')).filter(({ shown }) => shown).map(({ id }) => id));
  const messagesOf = ({ components, dataModel, updateDataModel = [] }, isUp) => isUp
    ? [...updateDataModel.map(update => ({ updateDataModel: { surfaceId: 'main', ...update } })), ...(components ? [{ updateComponents: { surfaceId: 'main', components } }] : [])]
    : [{ createSurface: { surfaceId: 'main', components, dataModel } }];
  // One answer for each request: the first run whose first answer was valid.
  const taken = new Map();
  for (const run of runs) if (!taken.has(run.request) && run.outcomes[0] === 'valid') taken.set(run.request, { model: run.model, answer: run.calls[0].tool[0][1] });
  const answers = [...taken.values()].map(({ answer }) => answer);
  // The files begin with the smallest model, so most of the sample is its: say so beside the count.
  const models = [...new Set([...taken.values()].map(({ model }) => model))].map(name => `${name} ${[...taken.values()].filter(({ model }) => model === name).length}`);
  console.log(`${answers.length} answers: ${models.join(', ')}. ${answers.filter(answer => !answer.includes('\n')).length} are not formatted over several lines.`);
  write(rest[1], 'ours.json.txt', answers.join('\n'));
  write(rest[1], 'ours.express.txt', [...taken].map(([request, { answer }]) => block(messagesOf(JSON.parse(answer), up.has(request)), order)).join('\n'));
} else if (command === 'prompts') {
  const document = JSON.parse(read('spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json'));
  const instructions = read('packages/a2ui/src/generated/basic-instructions.md');
  write(rest[0], 'basic.document.txt', JSON.stringify(document, null, 2));
  write(rest[0], 'basic.signatures.txt', instructions);
  // The least that an Express prompt says of a catalog: each component and function as a call, with no sentence.
  const calls = [...orders(instructions)].map(([name, settings]) => `${name}(${settings.join(', ')})`);
  const functions = Object.keys(document.functions ?? {}).map(name => `${name}(...)`);
  write(rest[0], 'basic.positional.txt', [...calls, ...functions].join('\n'));
} else if (command === 'count') {
  // The installed Claude Code command line counts: the tokens of a prompt are in the usage of its answer. One call a text.
  const folder = mkdtempSync(join(tmpdir(), 'forma-agent-ui-count-'));
  writeFileSync(join(folder, 'system.md'), 'Answer with the one word OK.');
  const env = Object.fromEntries(['HOME', 'PATH', 'USER', 'TMPDIR', 'LANG', 'SHELL'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
  const tokens = text => {
    const { stdout } = spawnSync('claude', ['--print', '--model', 'claude-haiku-5-5', '--system-prompt-file', join(folder, 'system.md'), '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json'], { cwd: folder, env, input: text, encoding: 'utf8', maxBuffer: 1 << 26 });
    const { usage } = JSON.parse(stdout);
    return usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  };
  // What the command line adds of its own is in every count, so it is taken off: a prompt of one letter is one token.
  const own = tokens('x') - 1;
  for (const file of rest) console.log(`${file}: ${tokens(readFileSync(file, 'utf8')) - own} tokens`);
  rmSync(folder, { recursive: true, force: true });
} else {
  console.error('usage: express-pairs.mjs pairs <folder> | ours <recording.jsonl> <folder> | prompts <folder> | count <file>...');
  process.exit(2);
}
