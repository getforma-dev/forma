// The page and the server promise one answer: which messages are taken and what a surface holds then, which patterns
// run, what a text is when it is read as Markdown, and what a patch makes of a state. Both get the same inputs, made from the fixtures by small changes.
// FUZZ_SECONDS makes a run longer, and FUZZ_SEED gives another one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { basicCatalog } from '../../packages/a2ui/dist/basic.js';
import { callFunction, FORMA_VALIDATION, MessageProcessor, newBudget, STRICT_VALIDATION } from '../../packages/a2ui/dist/engine.js';
import { catalogFromDocument } from '../../packages/a2ui/dist/testing.js';
import { readMarkdown } from '../../packages/a2ui/src/basic/markdown.ts';
import { createAgUiClient, selectState, state } from '../../packages/ag-ui/dist/index.js';
import { scriptAgent } from '../../packages/ag-ui/dist/testing.js';
import { campaign } from '../../packages/shared/fuzz.ts';
import { wellFormed } from '../../packages/shared/json.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = path => JSON.parse(readFileSync(`${ROOT}${path}`, 'utf8'));
const folder = path => readdirSync(`${ROOT}${path}`).filter(file => file.endsWith('.json')).map(file => read(`${path}/${file}`));
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Its lines. `readline` would also end one at U+2028. */
async function* linesOf(stream) {
  let rest = '';
  for await (const chunk of stream.setEncoding('utf8')) {
    const whole = (rest + chunk).split('\n');
    rest = whole.pop();
    yield* whole;
  }
}
function start() {
  const { stdin, stdout } = spawn('cargo', ['run', '--locked', '--quiet', '--release', '-p', 'forma-a2ui', '--example', 'verdicts'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'] });
  // It may be gone before it has read everything. `ask` says so.
  stdin.on('error', () => {});
  return { stdin, answers: linesOf(stdout) };
}
let server = start();
after(() => server.stdin.end());

async function answerTo(input) {
  server.stdin.write(`${JSON.stringify(input)}\n`);
  const { value, done } = await server.answers.next();
  return done ? undefined : JSON.parse(value);
}

/** The catalogs that the server's side has now. */
let known = { catalogs: [] };

/** What the server's side says about one input. When it ends there, the next input meets a new one, which knows the same. */
async function ask(input) {
  const answer = await answerTo(input);
  if (answer === undefined) {
    server = start();
    await answerTo(known);
    assert.fail('the server\'s side ended');
  }
  if (input.catalogs !== undefined) known = input;
  return answer;
}
// Cargo may have to build it first, and no input is to wait for that.
await ask(known);

/** The input as it comes over the wire: half a character is none. */
const wire = value => JSON.parse(wellFormed(JSON.stringify(value)));

const depth = value => (typeof value === 'object' && value !== null ? 1 + Math.max(0, ...Object.values(value).map(depth)) : 0);

const BASIC = 'spec/vendor/a2ui/upstream/catalogs/basic/v1';
const CORPUS = 'spec/agent-ui/corpus/validation';
const files = readdirSync(`${ROOT}${CORPUS}`).filter(file => file.endsWith('.json')).map(name => ({ name, ...read(`${CORPUS}/${name}`) })).filter(({ cases }) => cases !== undefined);
const groups = [
  { name: 'the gallery', documents: [read(`${BASIC}/catalog.json`)], lists: folder(`${BASIC}/examples`).map(({ messages }) => messages) },
  ...files.map(({ name, catalogs, cases }) => ({ name, documents: Object.values(catalogs).map(it => (typeof it === 'string' ? read(it) : it)), lists: cases.map(({ messages }) => messages) })),
];

/**
 * Where a server refuses what a page takes, on purpose: a text that is not in the `format` of its catalog
 * (ARCHITECTURE.md, D20), and an id or a path of more than 1,024 bytes (SECURITY.md, section 6).
 */
const STRICTER = /must be (an absolute address|a date|a time)|longer than 1024 bytes/;

/** What the page says about these messages, in the form of `examples/verdicts.rs`. */
function judged(messages, catalogs, validation) {
  const processor = new MessageProcessor({ catalogs, validation });
  let refusal = null;
  processor.onReport(({ level, message }) => { if (level === 'error') refusal = message; });
  const verdicts = messages.map(message => {
    refusal = null;
    processor.processMessages([message]);
    return refusal;
  });
  const surfaces = processor.surfaceIds().map(id => {
    const surface = processor.surface(id);
    return [id, { components: Object.fromEntries(surface.componentIds().map(id => [id, surface.component(id).definition()])), data: surface.dataModel.get('/') }];
  });
  return wire({ verdicts, surfaces: Object.fromEntries(surfaces) });
}

test('an input that ends the server\'s side is the only one that fails', { timeout: 60_000 }, async () => {
  const document = { catalogId: 'urn:test:one', protocolVersion: '1.0', components: { Mark: { type: 'object', properties: { component: { const: 'Mark' } } } } };
  await ask({ catalogs: [document] });
  // The example stops at a catalog that is none.
  await assert.rejects(ask({ catalogs: [{}] }), /the server's side ended/);
  const { forma } = await ask({ messages: [{ version: '1.0', createSurface: { surfaceId: 's', catalogId: 'urn:test:one', components: [{ id: 'root', component: 'Mark' }] } }] });
  assert.deepEqual(forma.verdicts, [null]);
});

for (const { name, documents, lists } of groups) {
  test(`the page and the server give one answer to messages like those of ${name}`, { timeout: Infinity }, async () => {
    const catalogs = documents.map(catalogFromDocument);
    await ask({ catalogs: documents });
    await campaign(lists.filter(messages => JSON.stringify(messages).length < 20_000), async input => {
      if (!Array.isArray(input)) return false;
      const messages = wire(input);
      const says = await ask({ messages });
      const page = { forma: judged(messages, catalogs, FORMA_VALIDATION), strict: judged(messages, catalogs, STRICT_VALIDATION) };
      for (const settings of ['forma', 'strict']) {
        const [ours, theirs] = [page[settings], says[settings]];
        const other = messages.findIndex((_, index) => (ours.verdicts[index] === null) !== (theirs.verdicts[index] === null));
        if (other >= 0 && ours.verdicts[other] === null && STRICTER.test(theirs.verdicts[other])) return false;
        // Which of several faults a report names may differ, so the words are here for the reader only.
        assert.equal(other, -1, `${settings}, message ${other}: the page says ${ours.verdicts[other]}, the server ${theirs.verdicts[other]}`);
        assert.deepEqual(ours.surfaces, theirs.surfaces, settings);
      }
      return page.forma.verdicts.every(verdict => verdict === null);
    });
  });
}

test('the page and the server give one answer to a pattern', { timeout: Infinity }, async () => {
  const patterns = JSON.stringify(read('packages/a2ui/tests/fixtures/regex.json')).match(/(?<="(?:pattern|inside|outside)":)"(?:[^"\\]|\\.)*"/g).map(text => JSON.parse(text));
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: basicCatalog.id } });
  const surface = processor.surface('s');
  // What reads a pattern is a file that a page loads with its first pattern. This asks what it answers, so it is here first.
  await basicCatalog.functions.regex.load();
  await campaign(patterns, async input => {
    if (typeof input !== 'string') return false;
    const pattern = wire(input);
    let refused = null;
    try {
      callFunction({ '@call': 'regex', args: { value: 'a', pattern } }, { surface, scope: { path: '/' }, read: path => surface.dataModel.get(path), isUserActivated: false, inAction: false, budget: newBudget() });
    } catch (error) {
      refused = /refuses its pattern: (\w+)\.$/.exec(error.message)?.[1] ?? error.message;
    }
    assert.equal(refused, await ask({ pattern }), JSON.stringify(pattern));
    return refused === null;
  });
});

test('the page and the server read one text as Markdown', { timeout: Infinity }, async () => {
  // A server writes the elements of a text into the first HTML, and the page takes over what it would have drawn itself.
  const { texts } = read('spec/agent-ui/corpus/markdown/cases.json');
  const isWords = tree => tree.length === 0 || (tree.length === 1 && tree[0].tag === 'p' && tree[0].nodes.every(node => typeof node === 'string'));
  await campaign(texts, async input => {
    if (typeof input !== 'string') return false;
    const text = wire(input);
    const tree = readMarkdown(text, () => {});
    assert.deepEqual(await ask({ markdown: text }), wire(tree), JSON.stringify(text));
    // Taken: a text with a sign that makes an element. The others are words alone.
    return !isWords(tree);
  });
});

test('the page and the server make the same of a patch', { timeout: Infinity }, async () => {
  const vectors = ['tests', 'spec_tests'].flatMap(file => read(`packages/ag-ui/tests/fixtures/json-patch/${file}.json`)).map(({ doc, patch }) => ({ doc, patch }));
  // Its parent is there, so nothing but the rule about these names refuses it.
  vectors.push({ doc: { a: { b: 1 } }, patch: [{ op: 'add', path: '/a/constructor', value: 1 }] });
  await campaign(vectors, async input => {
    if (!isObject(input) || input.doc === undefined || !Array.isArray(input.patch)) return false;
    const { doc, patch } = wire(input);
    const ids = { threadId: 't', runId: 'r' };
    const { fetch } = scriptAgent([{ type: 'RUN_STARTED', ...ids }, { type: 'STATE_SNAPSHOT', snapshot: doc }, { type: 'STATE_DELTA', delta: patch }, { type: 'RUN_FINISHED', ...ids }]);
    const client = createAgUiClient({ url: '/run', families: [state()], fetch });
    const { status } = await client.run({ ...ids, messages: [] });
    const isTaken = status === 'finished' && client.store.warnings().length === 0;
    const says = await ask({ state: doc, patch, result: isTaken ? selectState(client.store) : null });
    // To ask for a state takes an event, which is a few levels deeper than the state.
    if (isTaken && depth(selectState(client.store)) > 60) assert.notEqual(says, null);
    else if (isTaken) assert.equal(says, true, `the page has ${JSON.stringify(selectState(client.store))}`);
    else assert.equal(says, null, `the page says ${JSON.stringify([status, client.store.failure(), client.store.warnings()])}`);
    return isTaken;
  });
});
