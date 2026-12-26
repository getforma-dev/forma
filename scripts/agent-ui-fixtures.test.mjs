// What is committed of a run is made up: SECURITY.md, AS-16. A recording of a real one has what a person wrote and what
// an application answered, and it would go out with the repository and with the packages.
//
// A file of data is read when it has an event of AG-UI, a message of A2UI or a recording of the inspector in it, and
// each one in the folders of the agent UI, whatever it has. Upstream's files, under spec/vendor, are published already.
//
// | It looks for | Allowed is |
// |---|---|
// | A recording that a page made, with everything left in | One with stand-ins, which says `scrubbed`. One that is written by hand begins at the stand-in for a date, 2001-01-01 |
// | An e-mail address | One at a name that is reserved for examples (RFC 2606): example.com, example.org, example.net, .example, .test, .invalid. And one of single letters, a@b.cd |
// | An address on the web | Such a name, this machine, or one of HOSTS |
// | A card number: 13 to 19 digits with the right last one | The numbers that payment providers print for tests |
// | A bank account (IBAN), a phone number with its country, an IP address | Phone numbers with 555, and the addresses reserved for documents (RFC 5737) |
// | A key or a token: of a cloud, a model provider, a code host or a chat, a JWT, a private key, a bearer | None |
// | The home folder of a person | None |
//
// It cannot know a name or a street. Whoever writes a fixture invents them, and whoever reviews one asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const FOLDERS = /^(packages\/(ag-ui|a2ui|a2ui-data)|crates\/forma-(ag-ui|a2ui)|spec\/(agent-ui|derived)|(bench|e2e|evals)\/agent-ui)\//;
const DATA = /\.(json|jsonl|ndjson|sse|har|log|txt|csv|ya?ml)$/;
/** What a package says of itself, its author too, and what it installs. */
const MANIFEST = /(^|\/)(package|package-lock|tsconfig[\w.]*)\.json$/;
/** An operation of A2UI, the type of an event of AG-UI, or the format of a recording. */
const IS_RUN = /"(createSurface|updateComponents|updateDataModel|deleteSurface)"\s*:|"(RUN_(STARTED|FINISHED|ERROR)|(TEXT_MESSAGE|TOOL_CALL|STATE|MESSAGES|ACTIVITY)_[A-Z]+)"|"forma-a2ui-recording"/;
/** Whose addresses are names in a standard, or in upstream's own cases (cdn.other.com), and no page that a person opened. */
const HOSTS = ['a2ui.org', 'ag-ui.com', 'json-schema.org', 'www.w3.org', 'getforma.dev', 'github.com', 'raw.githubusercontent.com', 'cdn.other.com'];
const TEST_CARDS = ['4111111111111111', '4242424242424242', '5555555555554444', '378282246310005'];
/** What the inspector writes in place of the time at which a recording began. */
const STAND_IN_DATE = '2001-01-01T00:00:00.000Z';

/** Such a name, or one of single letters, as in a case for a pattern: a@b.cd. */
const isReserved = host => /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$|^([a-z]\.)+[a-z]{2}$/i.test(host);
const isCard = digits => [...digits].reverse().reduce((sum, digit, index) => {
  const value = Number(digit) * (index % 2 ? 2 : 1);
  return sum + (value > 9 ? value - 9 : value);
}, 0) % 10 === 0;

/** Each finds what it names in one text, and `isFine` lets through what is made up. */
const RULES = [
  ['an e-mail address', /(?<![\w.+-])[\w.+-]{1,64}@((?:[a-z\d-]+\.)+[a-z]{2,})\b/gi, ([, host]) => isReserved(host)],
  ['an address on the web', /\b(?:https?|wss?):\/\/(?:[^\s/@"'<>]*@)?([a-z\d.-]+\.[a-z]{2,}|\d+(?:\.\d+){3})(?![\w.-])/gi, ([, host]) => isReserved(host) || HOSTS.includes(host.toLowerCase()) || /^127\./.test(host)],
  ['a card number', /(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w.-])/g, ([found]) => { const digits = found.replace(/\D/g, ''); return !isCard(digits) || /^(\d)\1*$/.test(digits) || TEST_CARDS.includes(digits); }],
  ['a bank account', /\b[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){3,7}(?: ?[A-Z\d]{1,3})?\b/g, ([found]) => !/\d{6}/.test(found.replaceAll(' ', ''))],
  ['a phone number', /(?<![\w+])\+\d{1,3}[ ()./-]*\d(?:[ ()./-]*\d){6,12}(?!\w)/g, ([found]) => found.replace(/\D/g, '').includes('555')],
  ['an IP address', /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g, ([found]) => /^(127\.|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(found)],
  ['a key or a token', /\b(?:sk|pk|rk)[-_](?:live|test|ant|proj)?[-_]?[A-Za-z\d_-]{16,}|\bgh[pousr]_[A-Za-z\d]{20,}|\bgithub_pat_\w{20,}|\b(?:AKIA|ASIA)[A-Z\d]{16}\b|\bAIza[\w-]{30,}|\bxox[abprs]-[\w-]{10,}|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer [\w.~+/-]{16,}/g, () => false],
  ['the home folder of a person', /\/(?:Users|home)\/[\w.-]+|\b[A-Z]:\\+Users\\+[^\\\s"]+/g, () => false],
];

/** Every text in a value, the names of members too. */
function* textsIn(value) {
  if (typeof value === 'string' || typeof value === 'number') yield String(value);
  else if (Array.isArray(value)) for (const each of value) yield* textsIn(each);
  else if (value !== null && typeof value === 'object') for (const [name, each] of Object.entries(value)) { yield name; yield* textsIn(each); }
}

const parsed = text => { try { return [JSON.parse(text)]; } catch { return []; } };

/** What in a file is not made up, each with its rule. */
export function findings(text) {
  const whole = parsed(text);
  // Lines of JSON, and the events of a stream. A line that is neither is a text.
  const values = whole.length ? whole : text.split(/\r?\n/).map(line => parsed(line.replace(/^data: ?/, ''))[0] ?? line);
  const found = [];
  for (const value of values) {
    if (value?.format === 'forma-a2ui-recording' && value.scrubbed !== true && value.startedAt !== STAND_IN_DATE) found.push(`a recording with everything left in: it began at ${value.startedAt}`);
    for (const each of textsIn(value)) for (const [what, pattern, isFine] of RULES) for (const match of each.matchAll(pattern)) if (!isFine(match)) found.push(`${what}: ${match[0]}`);
  }
  return found;
}

/** Whether a file that is committed may hold a run. */
const isRead = (file, text) => FOLDERS.test(file) || IS_RUN.test(text);

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\0').filter(file => DATA.test(file) && !MANIFEST.test(file) && !file.startsWith('spec/vendor/')).flatMap(file => {
    let text;
    try { text = readFileSync(resolve(ROOT, file), 'utf8'); } catch { return []; } // deleted, and not committed yet
    return isRead(file, text) ? [[file, text]] : [];
  });

test('every committed recording passes the synthetic-data check', () => {
  const names = files.map(([file]) => file);
  // It reads the ones that are known to be there: a recording, a stream, a list of model answers, and messages.
  for (const known of ['crates/forma-ag-ui/tests/fixtures/deleted-report.json', 'packages/a2ui/tests/fixtures/orders.json', 'packages/ag-ui/tests/fixtures/lost-answer.json', 'crates/forma-ag-ui/tests/fixtures/frames.sse', 'spec/agent-ui/corpus/model/replies.jsonl', 'evals/agent-ui/recording/open.jsonl', 'evals/agent-ui/recording/held.jsonl', 'packages/a2ui/gallery/gallery.json']) assert(names.includes(known), known);
  const wrong = files.flatMap(([file, text]) => findings(text).map(what => `${file}: ${what}`));
  assert.deepEqual(wrong, [], 'invent these, or export the recording again with its stand-ins');
});

test('red: a recording of a real run, as the inspector leaves everything in', () => {
  const recording = { format: 'forma-a2ui-recording', version: 1, scrubbed: false, startedAt: '2026-12-01T09:30:12.345Z', runs: [{ events: [{ event: { type: 'TEXT_MESSAGE_CONTENT', delta: 'I wrote to maria.lopez@northwind-mailroom.com.' } }] }] };
  assert.deepEqual(findings(JSON.stringify(recording)), ['a recording with everything left in: it began at 2026-12-01T09:30:12.345Z', 'an e-mail address: maria.lopez@northwind-mailroom.com']);
  // With its stand-ins, and one that was written by hand.
  assert.deepEqual(findings(JSON.stringify({ ...recording, scrubbed: true, runs: [] })), []);
  assert.deepEqual(findings(JSON.stringify({ ...recording, startedAt: STAND_IN_DATE, runs: [] })), []);
  // One elsewhere in the repository is read too.
  assert(isRead('examples/shop/tests/run.json', JSON.stringify(recording)));
  assert(!isRead('examples/shop/package.json', '{"name":"shop"}'));
});

test('red: each rule finds its example in a value, in a name, in a line of a stream and in text, and lets a made-up one pass', () => {
  const token = ['ghp', 'a1B2'.repeat(9)].join('_');
  const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0In0', 'c2lnbmF0dXJl'].join('.');
  for (const [real, invented] of [
    ['maria.lopez@northwind-mailroom.com', 'ada@example.com'], ['https://intranet.acme-corp.com/orders', 'https://shop.example/orders'], ['http://10.1.2.3/', 'http://127.0.0.1/'],
    ['4539 1488 0343 6467', '4111 1111 1111 1111'], ['DE89 3704 0044 0532 0130 00', 'ORDER 3704'], ['+34 612 345 678', '+1 555 010 0199'], ['81.2.69.142', '192.0.2.7'],
    [token, 'ghp_token'], [jwt, 'eyJ'], ['/Users/maria/orders.csv', '/orders.csv'], ['C:\\Users\\maria', 'C:\\orders'],
  ]) {
    const forms = text => [JSON.stringify({ a: [{ b: `See ${text} there` }] }), JSON.stringify({ [text]: 1 }), `: hello\n\ndata: ${JSON.stringify({ type: 'CUSTOM', value: text })}\n\n`, `see ${text}`];
    for (const form of forms(real)) assert.notDeepEqual(findings(form), [], form);
    for (const form of forms(invented)) assert.deepEqual(findings(form), [], form);
  }
});
