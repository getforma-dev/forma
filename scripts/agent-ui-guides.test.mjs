// The guides of docs/agent-ui: each is a page that the site can import, its links lead somewhere, every block of code
// is held by a test, and its TypeScript compiles against the built packages. `agent-ui-guides.mjs` says which test
// holds which block. A new guide is a new file, and this file needs no line for it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { FOLDER, HELD_BY, ROOT, blocksOf, brokenLink, guide, guides, headingsOf, linksOf, proseOf, scriptsOf, slugOf } from './agent-ui-guides.mjs';

/** The guides of the plan, in the order of the index. One that is not written yet stands there without a link. */
const PLANNED = ['quickstart', 'conversation', 'screens', 'components', 'tables', 'models', 'questions', 'first-response', 'look', 'security', 'testing', 'troubleshooting'];
/** The blocks that no test runs, each with the reason that its fence gives. A new one is a decision: add it here. */
const NOT_RUN = [
  ['quickstart.md', 'the test runs in the clone that these lines make'],
];
const STARTER = 'packages/create-app/unreleased/agent-surface';
const read = file => readFileSync(join(ROOT, file), 'utf8');

test('the helpers read a page as the site does: blocks with their attributes, headings with their addresses, links outside of code', () => {
  const page = '# A `title`\n\nSee [the *first*](#one-thing) and `[no](link)`.\n\n## One thing\n\n```bash not-run="no network"\n# no heading\necho [no](link)\n```\n\n## One thing\n\n### Ask, don\'t guess: `turn.ask`\n';
  assert.deepEqual(blocksOf(page), [{ language: 'bash', attributes: { 'not-run': 'no network' }, line: 7, before: '## One thing', code: '# no heading\necho [no](link)\n' }]);
  assert.deepEqual(headingsOf(page).map(({ depth, slug }) => [depth, slug]), [[1, 'a-title'], [2, 'one-thing'], [2, 'one-thing-1'], [3, 'ask-dont-guess-turnask']]);
  assert.deepEqual(linksOf(page), [{ words: 'the *first*', href: '#one-thing', line: 3 }]);
  assert.equal(slugOf('What became of it: the outcomes'), 'what-became-of-it-the-outcomes');
  assert.throws(() => blocksOf('```ts\nlet a;\n'), /never ends/);
  assert.throws(() => blocksOf('  ```ts\nlet a;\n```\n'), /at the start of its line/);
  assert.throws(() => blocksOf('```bash because\n```\n'), /attributes/);
  assert.throws(() => scriptsOf('```ts\nlet a;\n```\n'), /names its file/);
  assert.deepEqual([...scriptsOf('```ts\n// a.ts\nlet a;\n```\n\n```ts\n// a.ts\nlet b;\n```\n')], [['a.ts', '// a.ts\nlet a;\n// a.ts\nlet b;\n']]);
  // A link is held to the file and to the heading.
  assert.equal(brokenLink(`${FOLDER}/README.md`, '../README.md'), undefined);
  assert.equal(brokenLink(`${FOLDER}/README.md`, 'https://example.com/nothing'), undefined);
  assert.match(brokenLink(`${FOLDER}/README.md`, 'no-such-guide.md'), /there is no docs\/agent-ui\/no-such-guide\.md/);
  assert.match(brokenLink(`${FOLDER}/README.md`, 'README.md#no-such-heading'), /has no heading #no-such-heading/);
  assert.match(brokenLink(`${FOLDER}/README.md`, '/docs/README.md'), /relative/);
  assert.match(brokenLink(`${FOLDER}/README.md`, '../../../elsewhere.md'), /leaves the repository/);
});

test('each guide is a page that the site can import: one title, two levels below it, a language on every fence, no HTML, and in its first lines that the packages are experimental', () => {
  assert(guides().size >= 3);
  for (const [name, text] of guides()) {
    const headings = headingsOf(text);
    assert.deepEqual(headings.filter(({ depth }) => depth === 1).map(({ line }) => line), [1], `${name}: one title, in the first line`);
    assert.deepEqual(headings.filter(({ depth }) => depth > 3), [], `${name}: no heading below the third level`);
    for (const [at, { depth, words }] of headings.entries()) assert(at === 0 || depth - headings[at - 1].depth <= 1, `${name}: "${words}" skips a level`);
    assert.equal(new Set(headings.map(({ words }) => slugOf(words))).size, headings.length, `${name}: two headings have the same words`);
    for (const { language, line } of blocksOf(text)) assert(Object.hasOwn(HELD_BY, language), `${name}, line ${line}: a block is fenced as "${language}". Say in scripts/agent-ui-guides.mjs who runs such a block`);
    // The site shows an element of HTML as text. A sign below or above a number is none.
    assert.deepEqual(proseOf(text).match(/<\/?[a-zA-Z!][^>\n]*>/g), null, `${name}: HTML outside of a block`);
    assert.doesNotMatch(proseOf(text), /^\s*!\[/m, `${name}: the site shows a picture as a link, so say it in words`);
    // A row of a table is one line, however long.
    assert.deepEqual(proseOf(text).split('\n').filter(line => line.length > 120 && !line.startsWith('|')), [], `${name}: wrap these lines at 120`);
    const first = text.split('\n\n')[1];
    assert.match(first, /experimental/i, `${name}: the first paragraph says that the packages are experimental`);
    assert.match(first, /not published|unpublished/i, `${name}: and that they are not published yet`);
    assert(first.split('\n').length <= 3, `${name}: in a few lines`);
  }
});

test('every link inside of the repository leads to a file, and to a heading that is there', () => {
  let followed = 0;
  for (const [name, text] of guides()) {
    for (const { href, line } of linksOf(text)) {
      assert.equal(brokenLink(`${FOLDER}/${name}`, href), undefined, `${name}, line ${line}: ${href}`);
      // The site reads a guide at a commit: a link into the repository is relative, and one to GitHub names no branch of ours.
      assert.doesNotMatch(href, /github\.com\/getforma-dev\/forma\/(blob|tree)\//, `${name}, line ${line}: link to the file itself, relative to this one`);
      followed += /^https?:/.test(href) ? 0 : 1;
    }
  }
  assert(followed >= 10, `${followed} links were followed`);
});

test('the index names every guide of the plan with its question, and links the ones that are written', () => {
  const index = guide('README.md');
  const rows = index.split('\n').filter(line => line.startsWith('| '));
  for (const name of PLANNED) {
    const isWritten = guides().has(`${name}.md`);
    const row = rows.filter(row => row.includes(`(${name}.md)`) || new RegExp(`\\| \`${name}\`,? `).test(row));
    assert.equal(row.length, 1, `${name} has one row in the index`);
    assert.equal(row[0].includes(`(${name}.md)`), isWritten, `${name}: a link exactly when the guide is there`);
    assert.equal(/\bcoming\b/i.test(row[0]), !isWritten, `${name}: "coming" exactly when it is not`);
    assert.match(row[0], /\?/, `${name}: the row has the question that the guide answers`);
  }
  for (const name of guides().keys()) assert(name === 'README.md' || PLANNED.includes(name.replace(/\.md$/, '')), `${name} is in the plan`);
});

test('outside of the index no guide calls one that is written still to come', () => {
  /** The names of written guides in a sentence that speaks of what is coming. */
  const late = (text, written) => proseOf(text).replaceAll(/\s+/g, ' ').split(/(?<=\.) /).filter(sentence => /\b(coming|to come|will (say|link|have))\b/.test(sentence))
    .flatMap(sentence => written.filter(name => new RegExp(`\\b${name.replace('-', '[- ]')}\\b`, 'i').test(sentence.replaceAll(/\]\([^)]*\)/g, ']'))));
  const written = PLANNED.filter(name => guides().has(`${name}.md`));
  for (const [name, text] of guides()) if (name !== 'README.md') assert.deepEqual(late(text, written), [], `${name}: these are written, so link them`);
  assert.deepEqual(late('[The index](README.md) lists those that are coming: screens,\nmodels and the rest. Tables are here.', ['screens', 'tables']), ['screens']);
});

/** The names of which a guide says "of `forma_...`", and that no Rust block above uses: a reader is told where something is from that they were not shown. */
function notShown(text) {
  const blocks = blocksOf(text);
  const lines = text.split('\n');
  for (const { line, code } of blocks) lines.fill('', line - 1, line + code.split('\n').length);
  const prose = lines.join('\n');
  return [...prose.matchAll(/((?:`[A-Za-z]\w*`[^`.:]*)+)\bof\s+`forma_\w+(?:::\w+)*`/g)].flatMap(({ 1: names, index }) => {
    const at = prose.slice(0, index).split('\n').length;
    const above = blocks.filter(({ language, line }) => language === 'rust' && line < at).map(({ code }) => code).join('');
    return [...names.matchAll(/`(\w+)`/g)].map(([, name]) => name).filter(name => !new RegExp(`\\b${name}\\b`).test(above));
  });
}

test('where a guide says of which module a name is, a block above has used that name', () => {
  let named = 0;
  for (const [name, text] of guides()) {
    assert.deepEqual(notShown(text), [], `${name}: show the lines that use these`);
    named += text.match(/\bof\s+`forma_\w+(?:::\w+)*`/g)?.length ?? 0;
  }
  assert(named >= 8, `${named} modules were read`);
  const page = '```rust\nstruct Bread;\n```\n\n`Table` is of `forma_a2ui::data`, and `path` and `Bread` of\n`forma_a2ui::typed`.\n\n```rust\npath(Table)\n```\n';
  assert.deepEqual(notShown(page), ['Table', 'path'], 'the block comes after the sentence');
});

test('no guide says that a page is written in the language or the time zone of the person: it is that of the page', () => {
  const wrong = /\b(language|time zone|zone)( and the (language|time zone))? of the person\b|\bperson's (own )?(language|time zone)\b/;
  for (const [name, text] of guides()) assert.doesNotMatch(text.replaceAll(/\s+/g, ' '), wrong, name);
  assert.match('in the language and the time zone of the person', wrong);
  // What a page does: the language of the document, which `serve` sets from `locale` of the `Setup`.
  for (const name of ['screens.md', 'tables.md', 'first-response.md']) assert.match(guide(name).replaceAll(/\s+/g, ' '), /language[^.]*, which is `locale` of your `Setup`/, name);
});

test('every block of code is held by a test that is there, and the ones that no test can run are counted', () => {
  const notRun = [];
  for (const [name, text] of guides()) {
    const blocks = blocksOf(text);
    for (const { attributes, language, line } of blocks) {
      const { 'not-run': why, ...others } = attributes;
      assert.deepEqual(others, {}, `${name}, line ${line}: the one attribute is not-run`);
      if (why !== undefined) notRun.push([name, why]);
      assert(why === undefined || language !== 'text', `${name}, line ${line}: a text block is never run`);
    }
    const has = language => blocks.some(block => block.language === language && block.attributes['not-run'] === undefined);
    if (has('rust')) {
      const listed = new Map([...read(HELD_BY.rust).matchAll(/guide!\("([\w.-]+)", "(\w+\.rs)"\)/g)].map(([, guide, module]) => [guide, module]));
      assert(listed.has(name), `${name} has Rust, so ${HELD_BY.rust} lists it`);
      assert(existsSync(join(ROOT, 'crates/forma-a2ui/tests/guides', listed.get(name))), listed.get(name));
    }
    if (has('bash') || has('diff')) assert(read(HELD_BY.bash).includes(`'${name}'`), `${name} has commands or changes, so ${HELD_BY.bash} runs them`);
  }
  assert.deepEqual(notRun, NOT_RUN);
});

/** What the compiler says of these files, with the settings of the starter's own `tsconfig.json`. */
function compile(files) {
  const folder = `${ROOT}${FOLDER}/compiled/`;
  const { compilerOptions } = JSON.parse(read(`${STARTER}/admin/tsconfig.json`));
  const { options, errors } = ts.convertCompilerOptionsFromJson({ ...compilerOptions, outDir: undefined, rootDir: undefined, noEmit: true, types: [] }, folder);
  assert.deepEqual(errors, []);
  const sources = new Map([...files].map(([name, code]) => [folder + name, code]));
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = file => sources.has(file) || fileExists(file);
  host.readFile = file => sources.get(file) ?? readFile(file);
  host.getSourceFile = (file, ...rest) => (sources.has(file) ? ts.createSourceFile(file, sources.get(file), options.target, true) : getSourceFile(file, ...rest));
  const program = ts.createProgram([...sources.keys()], options, host);
  const said = ts.getPreEmitDiagnostics(program).map(({ file, start, messageText }) => {
    const where = file ? `${file.fileName.replace(ROOT, '')}:${file.getLineAndCharacterOfPosition(start ?? 0).line + 1}: ` : '';
    return where + ts.flattenDiagnosticMessageText(messageText, ' ');
  });
  return { said, read: program.getSourceFiles().map(({ fileName }) => fs(fileName)) };
}
/** A file as the repository names it, whatever link led to it. */
const fs = file => file.replace(ROOT, '').replace(/^node_modules\/@getforma\//, 'packages/');

test('the TypeScript of each guide compiles as an application has it, against the built packages', { timeout: 120_000 }, () => {
  let compiled = 0;
  for (const [name, text] of guides()) {
    const files = scriptsOf(text);
    if (files.size === 0) continue;
    const { said, read } = compile(files);
    assert.deepEqual(said, [], name);
    // What a guide imports is what a package gives to an application: the built files, and no source.
    const ours = read.filter(file => /^packages\/[\w-]+\/(?!node_modules\/)/.test(file));
    assert(ours.some(file => /^packages\/a2ui\/dist\/.+\.d\.ts$/.test(file)), `${name} was compiled against the built @getforma/a2ui`);
    assert.deepEqual(ours.filter(file => !/^packages\/[\w-]+\/dist\//.test(file)), [], name);
    compiled += files.size;

    // And the compiler would say so: each file with one name of the packages spelled wrong.
    for (const [file, code] of files) {
      const [imported] = /(?<=import \{ )\w+/.exec(code) ?? [];
      if (!imported) continue;
      const wrong = compile(new Map([...files, [file, code.replace(imported, `${imported}Wrong`)]])).said;
      assert.match(wrong.join('\n'), new RegExp(`${imported}Wrong`), `${name}, ${file}`);
    }
  }
  assert(compiled >= 2, `${compiled} files were compiled`);
});

test('the sentence that the guide gives for each outcome, and whether a button stands with it, is what tellPerson writes', async () => {
  const { tellPerson } = await import('@getforma/a2ui/conversation');
  // An element as far as `tellPerson` uses one.
  const element = { written: [], replaceChildren(...nodes) { this.written = nodes; }, scrollIntoView() {}, get firstChild() { return null; }, childNodes: [] };
  const before = ['document', 'navigator'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const browser = { onLine: true };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: browser });
  try {
    /** The sentence, and whether the button is there that loads the page again. */
    const reads = (outcome, words) => { element.written = []; tellPerson(element, words)(outcome); return [element.written[0] ?? '', element.written.length > 1]; };
    const text = guide('conversation.md');
    const table = text.split('## What became of it')[1].split('\n## ')[0];
    const rows = [...table.matchAll(/^\| `(\w+)`(?:, with the code `(\w+)`|, (without a network)|, with a status from (\d+) to (\d+))? \| .* \| (.*) \| (Yes|No) \|$/gm)];
    assert.equal(rows.length, table.match(/^\| `\w+`/gm).length, 'every row is read');
    // The refusals of the crate, each with its status, and those of which the package makes `busy`.
    const statuses = new Map([...read('crates/forma-ag-ui/src/input.rs').matchAll(/=> \((\d{3}), "([A-Z_0-9]+)", "/g)].map(([, status, code]) => [code, Number(status)]));
    const later = /const LATER = \[(.+)\];/.exec(read('packages/a2ui/src/conversation/index.ts'))[1].match(/\w+/g);
    for (const [, kind, code, isOffline, from, , sentence, button] of rows) {
      const status = statuses.get(code) ?? (from && Number(from));
      const seconds = /Try again in (\d+) seconds/.exec(sentence)?.[1];
      const outcome = { kind, ...(code && { code }), ...(status && { status }), ...(seconds && { result: { status: 'failed', failure: { retryAfter: Number(seconds) } } }) };
      if (statuses.has(code)) assert.equal(kind, later.includes(code) ? 'busy' : 'failed', `the kind of ${code}`);
      browser.onLine = !isOffline;
      assert.deepEqual([sentence === 'Nothing' ? '' : sentence, button === 'Yes'], reads(outcome), `${kind} ${code ?? isOffline ?? status ?? ''}`);
      // No sentence has the button without a network.
      browser.onLine = false;
      assert.equal(reads(outcome)[1], false, `${kind} ${code ?? ''} without a network`);
      browser.onLine = true;
    }
    assert(rows.some(([, , , isOffline]) => isOffline), 'the commonest lost connection is in the table');
    // A refusal with a status, and with no code that has a sentence: which of the two rows holds, for each status.
    const rowOf = isRefusal => rows.find(([, kind, code, isOffline, from]) => kind === 'failed' && !code && !isOffline && !!from === isRefusal);
    const [, , , , from, to, refusal] = rowOf(true);
    const [, ...others] = /Not (\d+), (\d+) and (\d+): those read as `failed` alone/.exec(table).map(Number);
    // And 401 is a sign-in that has ended, whatever the code: the sentence of the row of `NO_OWNER`, without the button.
    assert(table.includes('And not 401, which reads as signed out'));
    const signedOut = rows.find(([, , code]) => code === 'NO_OWNER')[6];
    for (let status = 400; status < 600; status++) {
      const isRefusal = status >= Number(from) && status <= Number(to) && !others.includes(status);
      const row = status === 401 ? [signedOut, false] : [isRefusal ? refusal : rowOf(false)[6], true];
      assert.deepEqual(reads({ kind: 'failed', status, code: 'SOME_CODE' }), row, `failed with ${status}`);
    }
    assert.deepEqual(reads({ kind: 'failed', status: 200, code: 'REDIRECTED' }), [signedOut, false], 'an answer that was redirected to a page');
    assert(table.includes('`REDIRECTED`'));
    const [, spent, noMore] = /After `(\w+)`\s+the person reads `([^`]+)`, without the button/.exec(table);
    assert.deepEqual(reads({ kind: 'failed', code: spent, status: statuses.get(spent) }), [noMore, false]);
    assert.deepEqual(reads({ kind: 'failed', status: 503, result: { status: 'failed', failure: { retryAfter: 30 } } }), ['Not right now. Try again in 30 seconds.', false], 'a server that is down and says how long');
    // What stands below the table: an agent that stopped with an error, and a code of your own without its sentence.
    const [, stopped] = /then stopped with an error is `failed` too, and the person reads\s+`([^`]+)`, with the button/.exec(table);
    assert.deepEqual(reads({ kind: 'failed', result: { status: 'failed' } }), [stopped, true]);
    assert(table.includes('They read the same after an\nanswer that the page could not read to its end'));
    assert.deepEqual(reads({ kind: 'failed', result: { status: 'rejected', failure: { kind: 'internal' } } }), [stopped, true], 'an answer that the page could not read to its end');
    // The exception to both: with tools of the page a failure speaks of the request with the results. The README has it too.
    const [, most] = /\bMAX_ROUNDS = (\d+);/.exec(read('packages/a2ui/src/conversation/index.ts'));
    for (const [name, where] of [['conversation.md', table], ['the README', read('packages/a2ui/README.md')]]) {
      const exception = where.split(/\n\n/).find(each => /Once a tool/.test(each))?.replaceAll(/\s+/g, ' ') ?? '';
      for (const words of ['the outcome is that of the request which carried its results', 'also after `busy` and where `failure.kind` is `http` or `network`', 'with the code `TOOL_ROUNDS`, and no `outcome.result`', 'look at the page first']) assert(exception.includes(words), `${name}: ${words}`);
      assert.equal({ 8: 'eight' }[most], /stopped after (\w+) rounds/.exec(exception)[1], name);
    }
    assert.deepEqual(reads({ kind: 'refused', code: 'LIST_FULL' }), reads({ kind: 'refused' }), 'until a code has its sentence it reads as any other');
    // So the guide gives a sentence to every code with which its agent refuses.
    const scripts = [...scriptsOf(text).values()].join('');
    const refuses = blocksOf(text).filter(({ language }) => language === 'rust').flatMap(({ code }) => [...code.matchAll(/turn\.refuse\("(\w+)"\)/g)].map(([, code]) => code));
    assert(refuses.length > 0);
    for (const code of refuses) {
      const [, own] = new RegExp(`\\b${code}: '([^']+)'`).exec(scripts) ?? [];
      assert(own, `the guide gives ${code} its sentence`);
      assert.deepEqual(reads({ kind: 'refused', code }, { codes: { [code]: own } }), [own, false]);
    }
    // The sentences that the sections on an old page and on a lost connection quote are in the table.
    const disturbed = text.split('## When the conversation is disturbed')[1].split('\n## ')[0];
    const quoted = [...disturbed.matchAll(/person reads\s+`([^`]+)`/g)].map(([, words]) => words);
    assert.equal(quoted.length, 2);
    for (const words of quoted) assert(rows.some(([, , , , , , sentence]) => sentence === words), words);
    // A page that lacks the second catalog, when it has loaded and after a press, and one that has none of the server's.
    const lacks = [{ kind: 'missing', code: 'REPLY_FAILED', result: { status: 'failed' } }, { kind: 'failed', code: 'REPLY_FAILED', result: { status: 'failed' } }, { kind: 'missing', code: 'A2UI_CATALOG_MISMATCH', status: 422 }];
    const [loaded, pressed, none] = lacks.map(outcome => reads(outcome)[0]);
    const rowOn = (name, start) => guide(name).split('\n').find(line => line.startsWith(start));
    const quotes = row => [...row.matchAll(/`([^`]+\.)`/g)].map(([, words]) => words);
    assert.deepEqual(quotes(rowOn('tables.md', '| The page |')), [loaded, pressed]);
    assert.deepEqual(quotes(rowOn('first-response.md', '| `catalogs` |')), [loaded, none]);
    // Every kind that the package has is in the table. Its type is the list.
    const kinds = /kind: ((?:'\w+' \| )+'\w+')/.exec(read('packages/a2ui/dist/conversation.d.ts'))[1].match(/\w+/g);
    assert.deepEqual([...new Set(rows.map(([, kind]) => kind))].sort(), kinds.sort());
  } finally {
    for (const [name, had] of before) {
      if (had) Object.defineProperty(globalThis, name, had);
      else delete globalThis[name];
    }
  }
});

test('what the quickstart says of how long a person waits is what the recordings hold', () => {
  const lines = file => read(`evals/agent-ui/recording/${file}`).trim().split('\n').map(line => JSON.parse(line));
  // The runs that stand against the kit as it was: the same request, the same model and the same way of asking.
  const pairs = new Set(lines('before.jsonl').map(({ run }) => run));
  const runs = [...lines('open.jsonl'), ...lines('held.jsonl')].filter(({ run }) => pairs.has(run));
  assert.equal(runs.length, pairs.size);
  const waits = new Map();
  for (const { model, calls } of runs) waits.set(model, [...(waits.get(model) ?? []), calls.reduce((sum, { seconds }) => sum + seconds, 0)]);
  // Each model has the same number of runs. To a tenth of a second, as the report has it: 7.55 is 7.6.
  const means = [...waits.values()].map(all => Math.round(all.reduce((sum, one) => sum + one, 0) / all.length * 10 + 1e-6) / 10);
  const text = guide('quickstart.md').replaceAll(/\s+/g, ' ');
  const [, others, models, from, to] = /recordings of [\d-]+, with this catalog and (\w+) others?, (\w+) models took between ([\d.]+) and ([\d.]+) seconds at the mean/.exec(text) ?? [];
  assert.deepEqual([Number(from), Number(to)], [Math.min(...means), Math.max(...means)]);
  assert.deepEqual([models, waits.size], ['three', 3]);
  const catalogs = new Map(JSON.parse(read('evals/agent-ui/requests.json')).map(({ id, catalog }) => [id, catalog]));
  assert.deepEqual([others, new Set(runs.map(({ request }) => catalogs.get(request)))], ['one', new Set(['basic', 'workshop'])], 'the catalog of the starter is the Basic Catalog');
});

test('what the guide on models says of how well a model draws is what the recordings and the evaluation hold', () => {
  const lines = file => read(`evals/agent-ui/recording/${file}`).trim().split('\n').map(line => JSON.parse(line));
  const text = guide('models.md');
  const flat = text.replaceAll(/\s+/g, ' ');
  const report = read('evals/agent-ui/README.md');
  const section = text.split('## How well it works')[1].split('\n## ')[0];
  const row = name => {
    const [, ...cells] = new RegExp(`^\\| ${name} \\| ([^|]+) \\| ([^|]+) \\|$`, 'm').exec(section) ?? [];
    assert.equal(cells.length, 2, `the table has the row "${name}"`);
    return cells.map(cell => cell.trim());
  };
  // What the recordings say by themselves: the drawings, the first answers, and the repairs.
  const rounds = [[...lines('open.jsonl'), ...lines('held.jsonl')], [...lines('data-open.jsonl'), ...lines('data-held.jsonl')]];
  const count = of => rounds.map(runs => String(runs.filter(of).length));
  assert.deepEqual(row('Drawings'), count(() => true));
  assert.deepEqual(row('The first answer was valid'), count(({ outcomes }) => outcomes[0] === 'valid'));
  assert.deepEqual(row('Valid after the repairs'), count(({ outcomes }) => outcomes.at(-1) === 'valid'));
  const [basic] = rounds;
  const repaired = basic.filter(({ calls }) => calls.length > 1);
  assert.deepEqual([repaired.length, Math.max(...repaired.map(({ calls }) => calls.length))], [3, 2]);
  assert.match(flat, new RegExp(`three of ${basic.length} drawings needed a repair, and one repair was enough each time`));
  // The date and the models are those of the recordings' report.
  const [, day] = /^Recorded on ([\d-]+), with the kit/m.exec(report);
  assert(section.includes(`Measured on ${day} with three models`), day);
  assert(flat.includes(`In our recordings of ${day} a provider counted`), day);
  const models = [...new Set(basic.map(({ model }) => model))];
  assert.equal(models.length, 3);
  for (const model of models) assert(section.includes(`\`${model}\``), model);
  // The runs with two catalogs say when they began: the day after, by the same models. Forty requests and ten.
  const [, both] = rounds;
  const after = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual([...new Set(both.map(({ began }) => new Date(began * 1000).toISOString().slice(0, 10)))], [after]);
  assert.deepEqual([...new Set(both.map(({ model }) => model))].sort(), [...models].sort());
  assert(section.replaceAll(/\s+/g, ' ').includes('and for two catalogs on the day after'));
  const requests = rounds.map(runs => new Set(runs.map(({ request }) => request)).size);
  assert.deepEqual(requests, [40, 10]);
  assert(section.replaceAll(/\s+/g, ' ').includes('The requests were written first, forty and ten,'));
  assert.deepEqual(rounds.map((runs, at) => runs.length / requests[at]), [5, 10]);
  assert(section.replaceAll(/\s+/g, ' ').includes('drawn five or ten times'));
  // What a person found is read by the crate's tests from each screen. The report has the count, and the guide takes it from there.
  const owed = [...report.matchAll(/^\| 4 \| A person finds everything that the request is owed \| [^|]+ \| (\d+) of (\d+) ([^|]*) \| Met \|$/gm)];
  assert.deepEqual(owed.map(([, , runs]) => runs), rounds.map(runs => String(runs.length)));
  const found = owed.map(([, count]) => count);
  const [, strict] = /By a stricter reading of `\w+` it is (\d+)/.exec(owed[1][3]);
  assert.deepEqual(row('The person found everything that the request was owed'), [found[0], `${found[1]}, and ${strict} by a stricter reading of one request`]);
  assert.deepEqual(row('An answer that the checks refused reached a page'), ['None', 'None']);
  // No second of the report is in this guide: the quickstart has those, with their test.
  assert.doesNotMatch(text, /\bseconds? (at|until)\b|\d seconds/);

  // What a request carries, in tokens as the provider of the recordings counted them.
  const told = report.split('What a model is told for a new screen of the Basic Catalog')[1].split('\n\n')[1];
  const now = name => new RegExp(`^\\| ${name} \\| [^|]+ \\| ([^|]+) \\|$`, 'm').exec(told)[1].trim().replace('About', 'about');
  const [, rules, instructions, tool] = /counted (about [\d,]+) tokens for the rules, ([\d,]+) for the text of the Basic Catalog, and (about [\d,]+) for the tool/.exec(flat);
  assert.deepEqual([rules, instructions, tool], [now("The kit's rules"), now("The catalog's instructions"), now('The schema of the tool')]);
  const [, more] = /\| What a second catalog costs \| ([\d,]+) tokens/.exec(report);
  assert(flat.includes(`| What it costs | ${more} tokens more in each request than the Basic Catalog alone, in our recordings |`), more);
});

test('the sentences that the guides on models, on questions and on security quote are what the built packages write', async () => {
  const { tellPerson } = await import('@getforma/a2ui/conversation');
  const flat = name => guide(name).replaceAll(/\s+/g, ' ');
  const element = { written: [], replaceChildren(...nodes) { this.written = nodes; }, scrollIntoView() {}, get firstChild() { return null; }, childNodes: [] };
  const before = ['document', 'navigator'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
  try {
    const reads = outcome => { element.written = []; tellPerson(element)(outcome); return element.written[0] ?? ''; };
    // Each guide quotes what a person reads after an outcome, in backticks.
    const told = [
      ['models.md', { kind: 'failed', result: { status: 'failed' } }],
      ['models.md', { kind: 'done', code: 'NOT_FINISHED' }],
      ['questions.md', { kind: 'asked' }],
      ['questions.md', { kind: 'failed', status: 409, code: 'INTERRUPT_ANSWERED' }],
      ['security.md', { kind: 'failed', status: 429, code: 'BUDGET_SPENT' }],
      // A sign-in that has ended: its 401, its page after a redirect, and a redirect to another origin, which the browser refuses.
      ['security.md', { kind: 'failed', status: 401 }],
      ['security.md', { kind: 'failed', status: 200, code: 'REDIRECTED' }],
      ['security.md', { kind: 'failed' }],
    ];
    for (const [name, outcome] of told) {
      const sentence = reads(outcome);
      assert(sentence.length > 10 && flat(name).includes(`\`${sentence}\``), `${name} quotes what a person reads after ${JSON.stringify(outcome)}: ${sentence}`);
    }
    // The line of Axum that the guide on security gives for a route that answers 401 is the one that its module runs.
    const [, line] = /Answer 401 on that route, as `Staff` does: `([^`]+)`/.exec(flat('security.md'));
    assert(read('crates/forma-a2ui/tests/guides/security.rs').includes(line) && line.includes('StatusCode::UNAUTHORIZED'), line);
    // A code of an application has the sentence that the page gives it, and until then the one for every refusal.
    assert.equal(reads({ kind: 'refused', code: 'BOOKING_NOT_VALID' }), reads({ kind: 'refused' }));
  } finally {
    for (const [name, had] of before) {
      if (had) Object.defineProperty(globalThis, name, had);
      else delete globalThis[name];
    }
  }

  // The words of the forms and of the two ways of asking, as the built package has them.
  const built = folder => readdirSync(join(ROOT, folder)).filter(file => file.endsWith('.js')).map(file => read(`${folder}/${file}`)).join('\n');
  const [a2ui, agUi] = [built('packages/a2ui/dist'), built('packages/ag-ui/dist')];
  const questions = flat('questions.md');
  const quoted = words => { assert(questions.includes(`\`${words}\``) || questions.includes(`**${words}**`), `questions.md quotes: ${words}`); return words; };
  for (const words of ['Please answer this.', 'The time to answer this is over.', 'Continue without an answer', 'More was asked for than can be shown here. Your answer goes without it.', 'The time for this question is over.', 'The assistant asks for a yes.', 'Approve', 'Decline', 'Send']) {
    assert(a2ui.includes(`"${quoted(words)}"`), `the package writes: ${words}`);
  }
  // Two sentences have a place for a number or a name in them.
  for (const [template, values] of [['Please enter {limit} or less.', { limit: 12 }], ['{label}: question {number} of {all}', { label: 'Assistant', number: 1, all: 2 }], ['{label} (optional)', { label: 'A note for the invitation' }]]) {
    assert(a2ui.includes(`"${template}"`), template);
    quoted(template.replaceAll(/\{(\w+)\}/g, (_, name) => values[name]));
  }
  assert(agUi.includes(`"${quoted('the person did not allow it')}"`));
  // The rounds of a page's tools.
  const [, rounds] = /\bMAX_ROUNDS = (\d+);/.exec(a2ui);
  assert(a2ui.includes('code: "TOOL_ROUNDS"') && questions.includes('`TOOL_ROUNDS`'));
  assert.equal({ 8: 'eight' }[rounds], /stopped after (\w+) rounds/.exec(questions)[1]);
});

test('the page of the guide on questions, with askPerson and a tool of its own, builds within the limit of the build', { timeout: 120_000 }, () => {
  const text = guide('questions.md');
  // The guide names no limit and no way around one: what runs a tool comes to the page with the first call (FORMA-637).
  assert(!/sizeBudgets|BUILD-819|higher limit/.test(text));
  const app = realpathSync(mkdtempSync(join(tmpdir(), 'forma-guide-')));
  try {
    // The starter, with the script of the guide in place of its own, and its build as it is.
    cpSync(join(ROOT, STARTER, 'admin'), app, { recursive: true });
    const scripts = [...scriptsOf(text)];
    assert(scripts.some(([, code]) => code.includes('askPerson(')) && scripts.some(([, code]) => code.includes('pageTools(')), 'the page of the guide asks with forms and has a tool');
    for (const [file, code] of scripts) writeFileSync(join(app, 'src', file), code);
    mkdirSync(join(app, 'node_modules/@getforma'), { recursive: true });
    for (const name of ['a2ui', 'ag-ui', 'build', 'core']) symlinkSync(join(ROOT, 'packages', name), join(app, 'node_modules/@getforma', name), 'junction');
    writeFileSync(join(app, 'build.ts'), readFileSync(join(app, 'build.ts'), 'utf8').replace('{{APP_NAME}}', 'rooms'));
    const { status, stdout, stderr } = spawnSync(process.execPath, ['build.ts'], { cwd: app, encoding: 'utf8' });
    assert.equal(status, 0, stdout + stderr);
    const [{ agentUi }] = JSON.parse(readFileSync(join(app, 'dist/size-report.json'), 'utf8')).routes.filter(route => route.agentUi.gzip > 0);
    const [, ceiling] = /AGENT_UI_CEILING_GZIP = ([\d_]+);/.exec(read('packages/build/src/route-size.ts'));
    // With room: below 60,000 the page would not have its parts.
    assert(agentUi.gzip > 60_000 && agentUi.gzip < Number(ceiling.replaceAll('_', '')) - 500, `${agentUi.gzip} bytes of agent UI code`);
  } finally {
    rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
