// The guides of docs/agent-ui: each is a page that the site can import, its links lead somewhere, every block of code
// is held by a test, and its TypeScript compiles against the built packages. `agent-ui-guides.mjs` says which test
// holds which block. A new guide is a new file, and this file needs no line for it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import { FOLDER, HELD_BY, ROOT, blocksOf, brokenLink, fileOf, guide, guides, headingsOf, linksOf, proseOf, scriptsOf, sectionOf, slugOf } from './agent-ui-guides.mjs';

/** A guide whose codes do not lead to troubleshooting.md, for a test that looks for a sentence around one. */
const withoutLinks = text => text.replaceAll(/\[(`[^`\n]+`)\]\(troubleshooting\.md#[^)]+\)/g, '$1');
/** The guides of the plan, in the order of the index. One that is not written yet stands there without a link. */
const PLANNED = ['quickstart', 'conversation', 'screens', 'components', 'tables', 'models', 'questions', 'first-response', 'look', 'security', 'testing', 'troubleshooting', 'compatibility', 'by-hand-page', 'by-hand-server'];
/** The blocks that no test runs, each with the reason that its fence gives. A new one is a decision: add it here. */
const NOT_RUN = [
  ['components.md', 'the file is written by the build script of an application'],
  ['quickstart.md', 'the test runs in the clone that these lines make'],
  ['quickstart.md', 'the last line asks the registry, and a test runs the ones before it'],
];
/** The example of a guide: the files that its blocks are a part of, as an application has them. */
const exampleOf = name => `e2e/agent-ui/guides/${name.replace(/\.md$/, '')}/`;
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

test('git leaves the line ends of every guide as they are committed, so a test that reads one line by line reads the same on Windows', () => {
  const files = [...guides().keys()].map(name => `${FOLDER}/${name}`);
  const said = execFileSync('git', ['check-attr', 'text', 'eol', '--', ...files], { cwd: ROOT, encoding: 'utf8' });
  assert.deepEqual(said.trim().split(/\r?\n/), files.flatMap(file => [`${file}: text: set`, `${file}: eol: lf`]));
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

test('the screen is all the surfaces that `screen` makes, so no guide speaks of a second screen', () => {
  assert(guide('conversation.md').replaceAll(/\s+/g, ' ').includes('The **screen** is all the surfaces that `screen` makes from the state'));
  assert.deepEqual([...guides()].filter(([, text]) => /second\s+screen/i.test(text)).map(([name]) => name), []);
});

test('outside of the index no guide calls one that is written still to come', () => {
  /** The names of written guides in a sentence that speaks of what is coming. */
  const late = (text, written) => proseOf(text).replaceAll(/\s+/g, ' ').split(/(?<=\.) /).filter(sentence => /\b(coming|to come|will (say|link|have))\b/.test(sentence))
    .flatMap(sentence => written.filter(name => new RegExp(`\\b${name.replace('-', '[- ]')}\\b`, 'i').test(sentence.replaceAll(/\]\([^)]*\)/g, ']'))));
  const written = PLANNED.filter(name => guides().has(`${name}.md`));
  for (const [name, text] of guides()) if (name !== 'README.md') assert.deepEqual(late(text, written), [], `${name}: these are written, so link them`);
  // And when every guide of the plan is written, none says that some are still to come, with or without a name.
  const promises = text => proseOf(text).replaceAll(/\s+/g, ' ').match(/[^.]*\b(still to come|are coming|not written yet)\b[^.]*\./g) ?? [];
  if (written.length === PLANNED.length) for (const [name, text] of guides()) assert.deepEqual(promises(text), [], `${name}: every guide is written`);
  assert.equal(promises('See [the index](README.md) of all guides, with the ones that are still to come.').length, 1);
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
      // A guide may name a second file, of a test of `forma-ag-ui`, for what it shows of that crate alone.
      const listed = new Map([...read(HELD_BY.rust).matchAll(/guide!\("([\w.-]+)", "(\w+\.rs)"[,)]/g)].map(([, guide, module]) => [guide, module]));
      assert(listed.has(name), `${name} has Rust, so ${HELD_BY.rust} lists it`);
      assert(existsSync(join(ROOT, 'crates/forma-a2ui/tests/guides', listed.get(name))), listed.get(name));
    }
    if (has('bash') || has('diff') || has('css')) assert(read(HELD_BY.bash).includes(`'${name}'`), `${name} has commands, changes or a stylesheet, so ${HELD_BY.bash} runs them`);
  }
  assert.deepEqual(notRun, NOT_RUN);
});

/**
 * What the compiler says of these files, with the settings of the starter's own `tsconfig.json`. A file that they
 * import and that no block shows is taken from `under`, the example of the guide: what a build wrote, or a fixture.
 */
function compile(files, under) {
  const folder = `${ROOT}${FOLDER}/compiled/`;
  const { compilerOptions } = JSON.parse(read(`${STARTER}/admin/tsconfig.json`));
  const { options, errors } = ts.convertCompilerOptionsFromJson({ ...compilerOptions, outDir: undefined, rootDir: undefined, noEmit: true, types: [] }, folder);
  assert.deepEqual(errors, []);
  const sources = new Map([...files].map(([name, code]) => [folder + name, code]));
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile, directoryExists } = host;
  // The compiler asks for a folder before it asks for a file in it.
  host.directoryExists = name => [...sources.keys()].some(file => file.startsWith(`${name}/`)) || (under !== undefined && `${name}/`.startsWith(folder) && !!directoryExists?.(ROOT + under + `${name}/`.slice(folder.length))) || !!directoryExists?.(name);
  /** Where a file of the application stands on disk, if the example has it. */
  const kept = file => (under !== undefined && file.startsWith(folder) && !sources.has(file) && fileExists(ROOT + under + file.slice(folder.length)) ? ROOT + under + file.slice(folder.length) : undefined);
  host.fileExists = file => sources.has(file) || kept(file) !== undefined || fileExists(file);
  host.readFile = file => sources.get(file) ?? readFile(kept(file) ?? file);
  host.getSourceFile = (file, ...rest) => {
    const text = sources.get(file) ?? (kept(file) && readFile(kept(file)));
    return text === undefined ? getSourceFile(file, ...rest) : ts.createSourceFile(file, text, options.target, true);
  };
  const program = ts.createProgram([...sources.keys()], options, host);
  // What the compiler says inside a library of somebody else is not the guide's: the types of two of them need not agree.
  const isTheirs = file => !!file && /\/node_modules\/(?!@getforma\/)/.test(file.fileName) && !/\/node_modules\/@getforma\//.test(file.fileName);
  const said = ts.getPreEmitDiagnostics(program).filter(({ file }) => !isTheirs(file)).map(({ file, start, messageText }) => {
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
    const { said, read } = compile(files, exampleOf(name));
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
      const wrong = compile(new Map([...files, [file, code.replace(imported, `${imported}Wrong`)]]), exampleOf(name)).said;
      assert.match(wrong.join('\n'), new RegExp(`${imported}Wrong`), `${name}, ${file}`);
    }
  }
  assert(compiled >= 2, `${compiled} files were compiled`);
});

test('the sentence that the guide gives for each outcome, and whether a button stands with it, is what tellPerson writes', async t => {
  const { tellPerson } = await import('@getforma/a2ui/conversation');
  // An element as far as `tellPerson` uses one.
  const element = { written: [], replaceChildren(...nodes) { this.written = nodes; }, scrollIntoView() {}, get firstChild() { return null; }, childNodes: [] };
  const before = ['document', 'navigator', 'addEventListener'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const browser = { onLine: true };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: browser });
  // Two sentences go by themselves: with the network, which a window hears of, and with the time, which does not pass here.
  Object.defineProperty(globalThis, 'addEventListener', { configurable: true, value() {} });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    /** The sentence, and whether the button is there that loads the page again. */
    const reads = (outcome, words) => { element.written = []; tellPerson(element, words)(outcome); return [element.written[0] ?? '', element.written.length > 1]; };
    const text = guide('conversation.md');
    const table = text.split('## What became of it')[1].split('\n## ')[0];
    const rows = [...table.matchAll(/^\| `(\w+)`(?:, with the code `(\w+)`|, without a (network|status)|, with a status from (\d+) to (\d+))? \| .* \| (.*) \| (Yes|No) \|$/gm)];
    assert.equal(rows.length, table.match(/^\| `\w+`/gm).length, 'every row is read');
    // The refusals of the crate, each with its status, and those of which the package makes `busy`.
    const statuses = new Map([...read('crates/forma-ag-ui/src/input.rs').matchAll(/=> \((\d{3}), "([A-Z_0-9]+)", "/g)].map(([, status, code]) => [code, Number(status)]));
    const later = /const LATER = \[(.+)\];/.exec(read('packages/a2ui/src/conversation/index.ts'))[1].match(/\w+/g);
    for (const [, kind, code, lacks, from, , sentence, button] of rows) {
      // The plain row of `failed` is that of a server which answered with an error.
      const status = statuses.get(code) ?? (from ? Number(from) : kind === 'failed' && !code && !lacks ? 503 : undefined);
      const seconds = /Try again in (\d+) seconds/.exec(sentence)?.[1];
      const outcome = { kind, ...(code && { code }), ...(status && { status }), ...(seconds && { result: { status: 'failed', failure: { retryAfter: Number(seconds) } } }) };
      if (statuses.has(code)) assert.equal(kind, later.includes(code) ? 'busy' : 'failed', `the kind of ${code}`);
      browser.onLine = lacks !== 'network';
      assert.deepEqual([sentence === 'Nothing' ? '' : sentence, button === 'Yes'], reads(outcome), `${kind} ${code ?? lacks ?? status ?? ''}`);
      // No sentence has the button without a network.
      browser.onLine = false;
      assert.equal(reads(outcome)[1], false, `${kind} ${code ?? ''} without a network`);
      browser.onLine = true;
    }
    for (const what of ['network', 'status']) assert(rows.some(([, , , lacks]) => lacks === what), `the connection that is lost without a ${what} is in the table`);
    // A refusal with a status, and with no code that has a sentence: which of the two rows holds, for each status.
    const rowOf = isRefusal => rows.find(([, kind, code, lacks, from]) => kind === 'failed' && !code && !lacks && !!from === isRefusal);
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
    // No server answered: the sentence of `failed` has no button, and the two that send a person to the page keep it.
    for (const words of ['the sentence of `failed` has none when no server answered', '`cut` and the sentence after a tool keep it also then']) assert(table.replaceAll(/\s+/g, ' ').includes(words), `conversation.md: ${words}`);
    assert.deepEqual([{ kind: 'failed' }, { kind: 'cut' }, { kind: 'failed', afterTool: true }].map(outcome => reads(outcome)[1]), [false, true, true]);
    // With tools of the page an outcome speaks of the request with the results, and says so by its mark. Nobody is told
    // to try again then. This guide says so in one sentence, and the one on questions has which sentences change.
    const [, most] = /\bMAX_ROUNDS = (\d+);/.exec(read('packages/a2ui/src/conversation/index.ts'));
    const sentence = table.split(/\n\n/).find(each => /Once a tool/.test(each))?.replaceAll(/\s+/g, ' ') ?? '';
    for (const words of ['nobody is told to try again', '(questions.md#what-a-person-is-told-after-a-tool)']) assert(sentence.includes(words), `conversation.md: ${words}`);
    assert(!/exception|Nothing in an outcome says|afterTool/.test(table), 'conversation.md has no exception for the tools of a page, and says the rule once');
    const toldAfter = withoutLinks(sectionOf(guide('questions.md'), 'what-a-person-is-told-after-a-tool')).trimEnd().replaceAll(/[ \t]*\n(?!\n|\|)/g, ' ');
    for (const words of ['the outcome is that of the request which carried its results', '`outcome.afterTool`', 'with the code `TOOL_ROUNDS`, and no `outcome.result`', 'to try again']) assert(toldAfter.includes(words), `questions.md: ${words}`);
    assert.equal({ 8: 'eight' }[most], /stopped after (\w+) rounds/.exec(toldAfter)[1], 'questions.md');
    // Its table has two rows: the outcomes whose sentence is replaced, with that sentence, and what holds all the same.
    const [changed, same] = toldAfter.split('\n').filter(line => /^\| `/.test(line)).map(line => line.slice(2, -2).split(' | '));
    assert.deepEqual([changed[1], same[1]], [`\`${stopped}\`, with the button that loads the page again, but not while there is no network`, 'What they read without a tool']);
    for (const outcome of [{ kind: 'failed' }, { kind: 'failed', status: 503 }, { kind: 'busy' }, { kind: 'busy', result: { status: 'rejected', failure: { kind: 'http', retryAfter: 30 } } }, { kind: 'failed', code: 'TOOL_ROUNDS' }]) {
      assert.deepEqual(reads({ ...outcome, afterTool: true }), [stopped, true], `after a tool: ${JSON.stringify(outcome)}`);
      assert.notDeepEqual(reads(outcome), [stopped, true], `before any tool: ${JSON.stringify(outcome)}`);
    }
    browser.onLine = false;
    assert.deepEqual(reads({ kind: 'failed', afterTool: true }), [stopped, false], 'after a tool, without a network');
    browser.onLine = true;
    // What the first sentence of that row names, a kind or a code, is what the page replaces, and all of it.
    const named = new Set([...changed[0].split('. ')[0].matchAll(/`(\w+)`/g)].map(([, name]) => name));
    const replacedBy = ({ kind, code }) => [kind, code].filter(name => named.has(name));
    // So it is for every row of the table, but for what holds whatever ran before, which the guide names by its codes.
    const [holds, own] = same[0].split(', and a code that has your own sentence in ');
    const held = [...holds.matchAll(/`(\w+)`/g)].map(([, name]) => name);
    assert(holds.includes('a person who is signed out') && own === '`codes`');
    const isHeld = ({ kind, code = '' }) => held.includes(kind) || held.includes(code) || code === 'NO_OWNER';
    let replaced = 0;
    const met = new Set();
    const after = rows.map(([, kind, code, , from]) => ({ kind, ...(code && { code }), ...((statuses.get(code) ?? from) && { status: Number(statuses.get(code) ?? from) }) }));
    for (const outcome of [...after, ...['BUDGET_SPENT', 'STATE_UNREADABLE', 'A2UI_CATALOG_MISMATCH', 'TOO_COMPLEX', 'TOO_LARGE', 'STATE_NOT_KEPT'].map(code => ({ kind: 'failed', code }))]) {
      // No request with the results ends as these: they are for a page that opens, or that is not whole. And an answer that is fine says nothing.
      if (['sent', 'waiting', 'behind', 'missing'].includes(outcome.kind) || (outcome.kind === 'done' && !outcome.code)) continue;
      const before = reads(outcome);
      assert.deepEqual(reads({ ...outcome, afterTool: true }), isHeld(outcome) ? before : [stopped, true], `after a tool: ${JSON.stringify(outcome)}`);
      if (isHeld(outcome)) assert.doesNotMatch(before[0], /Try again|Ask again|Nothing was|not done/);
      else {
        replaced += 1;
        assert.notDeepEqual(replacedBy(outcome), [], `the first row names ${JSON.stringify(outcome)}`);
        for (const name of replacedBy(outcome)) met.add(name);
      }
    }
    assert.deepEqual([...named].filter(name => !met.has(name)), [], 'the first row names nothing that keeps its sentence');
    assert(replaced >= 10 && held.length >= 6, `${replaced} are replaced, ${held.length} hold`);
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

/** The packages whose README is the page of the package, and no guide. */
const PACKAGES = ['a2ui', 'ag-ui', 'a2ui-data'];

test('the README of each package is its page: under 150 lines, what it is and is not, that it is experimental, every entry with a guide, and links that lead somewhere', () => {
  let followed = 0;
  for (const name of PACKAGES) {
    const file = `packages/${name}/README.md`;
    const text = read(file).replaceAll('\r\n', '\n');
    assert(text.split('\n').length <= 150, `${file} has ${text.split('\n').length} lines`);
    const [title, is, isNot] = text.split('\n\n');
    assert.equal(title, `# @getforma/${name}`);
    assert(is.length > 80 && /\b(not|neither|nothing)\b/.test(isNot), `${file}: what it is, and then what it is not`);
    assert.match(text, /^\*\*Experimental, and not published yet\.\*\*/m, file);
    assert.match(text, name === 'ag-ui' ? /AG-UI 1\.0/ : /A2UI 1\.0/, `${file} names the version of the standard that it speaks`);
    // The five parts, in their order.
    const headings = headingsOf(text).filter(({ depth }) => depth === 2).map(({ words }) => words);
    assert.deepEqual(headings, ['The smallest that works', 'What it exports', 'Before the first release', 'License, and the rest'], file);
    // The smallest thing is whole: what to install, a block of code, and what one sees.
    const smallest = text.split('## The smallest that works')[1].split('\n## ')[0];
    assert(/\bInstall\b/.test(smallest) && blocksOf(smallest).some(({ language }) => language === 'ts'), `${file}: what to install, and the code`);
    // Every entry that the package gives to an application has a row, and a guide beside it.
    const { exports, license } = JSON.parse(read(`packages/${name}/package.json`));
    const rows = text.split('\n').filter(line => line.startsWith('| `'));
    for (const entry of Object.keys(exports).filter(entry => entry !== './package.json')) {
      const row = rows.filter(row => row.split(' | ')[0].includes(`\`@getforma/${name}${entry.slice(1)}\``));
      assert.equal(row.length, 1, `${file}: one row for ${entry}`);
      assert(row[0].includes('](') || name === 'ag-ui' && entry === '.', `${file}: the row of ${entry} names where it is explained`);
    }
    assert(text.includes(`\n${license}. `), `${file} names its license`);
    assert(text.includes('[SECURITY.md](../../SECURITY.md)') && existsSync(join(ROOT, 'SECURITY.md')), `${file} says where a vulnerability is reported`);
    assert(text.split('## Before the first release')[1].includes('(../../docs/agent-ui/quickstart.md#before-the-first-release)'), `${file}: one link for what to do before the first release`);
    for (const { href, line } of linksOf(text)) {
      assert.equal(brokenLink(file, href), undefined, `${file}, line ${line}: ${href}`);
      followed += /^https?:/.test(href) ? 0 : 1;
    }
  }
  assert(followed >= 60, `${followed} links were followed`);
  // And the quickstart says what that link promises: the archives, for an application of one's own.
  const before = guide('quickstart.md').split('### Before the first release')[1].split('\n## ')[0].replaceAll(/\s+/g, ' ');
  for (const words of ['An application of your own installs the same files', '`archives/npm`', '`@getforma/a2ui-data` is a third', 'the archives of the build and of the compiler too']) assert(before.includes(words), `the quickstart says: ${words}`);
});

/** What the first cell of a row names, as a guide would name it: `talk.say(words)` is `say`, and an entry is its whole name. */
const namesOf = row => [...row.split(' | ')[0].matchAll(/`([^`]+)`/g)].map(([, name]) => (name.startsWith('@') ? name : /^(?:talk\.)?(\w+)/.exec(name)[1]));
/** The names of a row that none of the sections names which the row links as their explanation. A row without a link says all there is. */
function notExplained(from, row) {
  const targets = linksOf(row.split(' | ').at(-1)).map(({ href }) => href);
  const sections = targets.map(href => {
    const [file, slug] = href.split('#');
    return sectionOf(read(join(from, '..', file).replaceAll('\\', '/')).replaceAll('\r\n', '\n'), slug);
  }).join('\n');
  return targets.length === 0 ? [] : namesOf(row).filter(name => !new RegExp(`(?<![\\w/-])${name.replaceAll('.', '\\.')}(?![\\w/-])`).test(sections));
}

test('a row of a README links a section that names the thing, so nobody is sent to a page that does not speak of it', () => {
  let named = 0;
  for (const name of PACKAGES) {
    const file = `packages/${name}/README.md`;
    const rows = read(file).replaceAll('\r\n', '\n').split('\n').filter(line => line.startsWith('| `'));
    for (const row of rows) {
      assert.deepEqual(notExplained(file, row), [], `${file}: ${row.slice(0, 80)}`);
      assert.doesNotMatch(row, /\| The same \|$/, `${file}: a row says itself where it is explained`);
      named += namesOf(row).length;
    }
  }
  assert(named >= 70, `${named} names were looked for`);
  // And it would say so: a heading that is there, over words on something else.
  const wrong = '| `talk.opened`, `talk.say(words)` | Settles | [The names](../../docs/agent-ui/look.md#the-names) |';
  assert.deepEqual(notExplained('packages/a2ui/README.md', wrong), ['opened', 'say']);
  assert.equal(sectionOf('# A\n\n## B\n\nb\n\n### C\n\nc\n\n## D\n\nd\n', 'b'), '## B\n\nb\n\n### C\n\nc\n');
});

test('the first page of a README that draws a screen brings the stylesheets that arrange it, and says which build it speaks of', () => {
  const firstOf = name => blocksOf(sectionOf(read(`packages/${name}/README.md`).replaceAll('\r\n', '\n'), 'the-smallest-that-works')).find(({ language }) => language === 'ts').code;
  for (const name of ['a2ui', 'a2ui-data']) assert.match(firstOf(name), /^import '@getforma\/a2ui\/basic\.css';$/m, name);
  assert(firstOf('a2ui-data').indexOf('a2ui/basic.css') < firstOf('a2ui-data').indexOf('a2ui-data/data.css'), 'the sheet of the second catalog comes after it');
  for (const file of ['a2ui/dist/basic.css', 'a2ui-data/dist/data.css']) assert(existsSync(join(ROOT, 'packages', file)), file);
  const smallest = sectionOf(read('packages/a2ui/README.md').replaceAll('\r\n', '\n'), 'the-smallest-that-works');
  assert(smallest.includes('[`@getforma/build`](../build/README.md)') && smallest.indexOf('@getforma/build') < smallest.indexOf('codeSplitting'), 'the build is named and linked before what it needs');
});

test('the lines of the quickstart for an application of your own pack the archives that they install', () => {
  const { code } = blocksOf(guide('quickstart.md')).find(({ code }) => code.includes('npm pack'));
  const lines = code.trim().split('\n');
  const install = lines.pop();
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'forma-own-')));
  try {
    // This tree stands in for the clone. npm goes by where a folder really is, so it is told the whole path.
    symlinkSync(ROOT, join(outside, 'forma'), 'junction');
    assert.equal(lines.filter(line => line.includes(' --pack-destination ../')).length, 1);
    execFileSync('sh', ['-ec', lines.join('\n').replace(' --pack-destination ../', () => ` --pack-destination "${outside}/"`)], { cwd: outside, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const [, app] = /^mkdir -p ([\w-]+)\/vendor$/.exec(lines[0]);
    assert.equal(lines.at(-1), `cd ../${app}`, 'the install is run in the application');
    assert.deepEqual([...install.matchAll(/ \.\/vendor\/(\S+)/g)].map(([, file]) => file).sort(), readdirSync(join(outside, app, 'vendor')).sort());
    // The third package: what the text says to add to the line that packs writes the archive that it says to install.
    const said = sectionOf(guide('quickstart.md'), 'before-the-first-release').replaceAll(/\s+/g, ' ');
    const [, add, third] = /`@getforma\/a2ui-data` is a third: add `(-w packages\/[\w-]+)` to the line that packs, and `\.\/vendor\/([\w.-]+)` to the line that installs/.exec(said) ?? [];
    assert(add, 'the text says what to add for the third package');
    execFileSync('npm', ['pack', '--pack-destination', join(outside, app, 'vendor'), ...add.split(' ')], { cwd: join(outside, 'forma'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.deepEqual(readdirSync(join(outside, app, 'vendor')).filter(file => !install.includes(file)), [third]);
  } finally {
    rmSync(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
  assert.match(install, /^npm install @getforma\/core /);
  // The packages that the text names for the same line, and the first release of core that serves.
  const section = sectionOf(guide('quickstart.md'), 'before-the-first-release');
  for (const name of ['ag-ui', 'build', 'compiler']) assert(section.includes(`-w packages/${name}`) && existsSync(join(ROOT, 'packages', name, 'package.json')), name);
});

test('testing.md has what holds for every test that draws: each call of a screen, and why a surface is taken away', () => {
  const text = guide('testing.md');
  const [, screen] = /export interface TestScreen \{\n([\s\S]*?)\n\}/.exec(read('packages/a2ui/src/testing/screen.ts'));
  const calls = [...screen.matchAll(/^ {2}(\w+)\(/gm)].map(([, name]) => name);
  assert(calls.length >= 8 && calls.includes('tree'), calls.join());
  const component = sectionOf(text, 'a-component-by-itself');
  assert.deepEqual(calls.filter(name => !component.includes(`screen.${name}(`)), []);
  // Who meets it searches for the words of the error.
  assert(component.includes('`document is not defined`') && /timers[^.]*outlive the document/.test(component.replaceAll(/\s+/g, ' ')));
  // The page for work by hand has none of it a second time.
  assert.doesNotMatch(sectionOf(guide('by-hand-page.md'), 'test-a-page-by-hand'), /screen\.|openScreen/);
});

/** The files of a folder of sources, each by its path from the root of the repository. */
const sourcesIn = (folder, pattern) => readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' }).map(file => `${folder}/${file.replaceAll('\\', '/')}`).filter(file => pattern.test(file));

test('troubleshooting.md has one row for every code that the packages and the crates can say, none for a code that is gone, and the words of the inspector for what the inspector explains', () => {
  const text = guide('troubleshooting.md');
  /** The rows by their code: what stands in backticks in the first cell of a row, and the cells after it. */
  const rows = new Map();
  for (const line of text.split('\n')) {
    const [, code, rest] = /^\| \[?`([^`]+)`(?:\]\([^)]+\))? \| (.*) \|$/.exec(line) ?? [];
    if (!code) continue;
    assert(!rows.has(code), `${code} has two rows`);
    rows.set(code, rest.split(' | '));
  }
  /** What a row says that its code means: the cell before what to do, and the only one where nothing is to do. */
  const meaningOf = code => rows.get(code)?.at(rows.get(code).length === 1 ? 0 : -2);
  const all = (source, pattern) => [...source.matchAll(pattern)].map(([, code]) => code);
  /** A word in capitals with a line in it, as every code of the two standards and of ours is written. */
  const WORD = '[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+';

  // The crates: every such word that their code says as a text. A comment says none, and the names of the events of
  // AG-UI are no codes: they stand in the generated files of `forma-ag-ui` alone.
  const spoken = file => read(file).split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n');
  const crates = [...sourcesIn('crates/forma-ag-ui/src', /\.rs$/).filter(file => !file.includes('/generated/')), ...sourcesIn('crates/forma-a2ui/src', /\.rs$/)];
  // A variable of the environment that a file reads is none either.
  const ofCrates = new Set(crates.flatMap(file => all(spoken(file).replaceAll(/\b(?:env!|var(?:_os)?)\(\s*"[A-Z_]+"/g, ''), new RegExp(`"(${WORD})"`, 'g'))));
  assert(!ofCrates.has('RUN_STARTED') && !ofCrates.has('CARGO_MANIFEST_DIR'), 'no event and no variable of the environment is taken for a code');
  // The refusals of the endpoint, each with its status, which its row names.
  const refusals = [...read('crates/forma-ag-ui/src/input.rs').matchAll(/=> \((\d{3}), "([A-Z_0-9]+)", "/g)].map(([, status, code]) => [code, status]);
  assert(refusals.length >= 25);
  for (const [code, status] of refusals) {
    assert(ofCrates.has(code), code);
    assert.equal(rows.get(code)?.[0], status, `the status of ${code}`);
  }
  for (const code of ['RUN_ABANDONED', 'RUN_TOO_LARGE', 'THREAD_NOT_SAVED', 'NOT_ENTERED', 'PRESS_REFUSED', 'ACTION_NOT_ISSUED', 'NESTED_QUANTIFIER', 'INVALID_EMAIL', 'A2UI_CATALOG_MISMATCH']) assert(ofCrates.has(code), `${code} was found in the crates`);
  // What `failed` of a conversation can hear is what the documentation of its type lists.
  const [, heard] = /pub struct Failure<'a> \{\n((?:\s*\/\/\/.*\n)+)\s*pub code:/.exec(read('crates/forma-a2ui/src/conversation.rs'));
  const inLog = all(heard, /`([A-Z_0-9]+)`/g);
  assert.equal(inLog.length, 11);
  for (const code of inLog) assert(ofCrates.has(code) && text.split('## Only in your log')[1].split('\n## ')[0].includes(`\`${code}\``), `${code} is named under the log`);

  // The packages: a code that their source gives to an outcome, a report or a failure, and the ones of core that
  // the takeover explains.
  const packages = ['a2ui', 'ag-ui', 'a2ui-data'].flatMap(name => sourcesIn(`packages/${name}/src`, /\.tsx?$/));
  const ofPackages = new Set(packages.flatMap(file => [...all(read(file), /\bcode: '([A-Z_0-9]+)'/g), ...all(read(file), /\b(FORMA_E_[A-Z_]+)\b/g)]));
  for (const code of ['NOT_FINISHED', 'TOOL_ROUNDS', 'REDIRECTED', 'FORMA_E_HYDRATE_VALUE', 'FORMA_E_CATALOG_PUBLISHED']) assert(ofPackages.has(code), `${code} was found in the packages`);

  // The inspector: every report, kind of failure, code of a server and warning that it explains, in its own words.
  const explained = new Map();
  const tables = read('packages/a2ui/src/inspector/explain.ts').split(/^const /m).slice(1).map(table => [/^\w+/.exec(table)[0], table]);
  for (const [name, table] of tables) {
    if (!['REPORTS', 'FAILURES', 'SERVER', 'PRESSES', 'READER', 'WARNINGS'].includes(name)) continue;
    for (const [, quoted, plain, words] of table.matchAll(/^ {2}(?:'([\w-]+)'|(\w+)): '((?:[^'\\]|\\.)*)',$/gm)) explained.set(quoted ?? plain, words.replaceAll("\\'", "'"));
  }
  assert(explained.size >= 80, `${explained.size} sentences of the inspector were read`);
  for (const [code, words] of explained) assert.equal(meaningOf(code), words, `${code}: the row says what the inspector says`);
  // The type of a report is the list that the inspector has a sentence for, so no code of a report is missing there.
  assert.match(read('packages/a2ui/src/inspector/explain.ts'), /const REPORTS: Readonly<Record<ReportCode, string>>/);
  const [, kinds] = /kind: ((?:'[\w-]+' \| )+'[\w-]+');/.exec(read('packages/ag-ui/src/store.ts'));
  for (const kind of kinds.match(/[\w-]+/g)) assert(explained.has(kind), `the kind ${kind} of a failure`);

  // The build and the start of a server: the codes that the build's own code for catalogs says, those that the
  // crate names, and those that another guide names.
  const BUILD = /\b((?:BUILD|RENDER)-\d{3})\b/g;
  const ofBuild = new Set([
    ...['packages/build/src/catalogs.ts', 'packages/build/src/views.ts', ...sourcesIn('crates/forma-a2ui/src', /\.rs$/)].flatMap(file => all(read(file), BUILD)),
    ...[...guides()].filter(([name]) => name !== 'troubleshooting.md').flatMap(([, guide]) => all(guide, BUILD)),
  ]);
  for (const code of ['BUILD-809', 'BUILD-819', 'BUILD-610', 'RENDER-106']) assert(ofBuild.has(code), `${code} was found`);

  const codes = new Set([...ofCrates, ...ofPackages, ...explained.keys(), ...ofBuild]);
  assert.deepEqual([...rows.keys()].filter(code => !codes.has(code)), [], 'a row has a code that no source says any more');
  assert.deepEqual([...codes].filter(code => !rows.has(code)), [], 'a code has no row');
  assert(rows.size >= 100, `${rows.size} rows`);
  // A code that stops a build has its explanation elsewhere, and its row leads there.
  const first = text.split('## When you build\n')[1].split('\n## ')[0].split('\n').filter(line => /^\| \[?`/.test(line));
  assert(first.length >= 10, `${first.length} rows`);
  for (const line of first) {
    const [, code, file, heading] = /^\| \[`([^`]+)`\]\(([^)#]+)#([^)]+)\) \| /.exec(line) ?? assert.fail(`no link: ${line}`);
    assert.equal(file, code.startsWith('BUILD-') ? '../../packages/compiler/docs/subset.md' : '../DIAGNOSTICS.md', code);
    assert(heading.startsWith(`${code.toLowerCase()}-`), `${code} leads to #${heading}`);
  }
  // The catalogue speaks of a page. Its advice at BUILD-615 stops the build of a view, which e2e/agent-ui/guides.test.mjs
  // holds, so the words under the table say which of the two counts, and where every other code is.
  const under = text.split('## When you build\n')[1].split('\n## ')[0].split('\n\n').slice(1).join(' ').replaceAll('\n', ' ');
  assert.match(read('packages/compiler/docs/subset.md').split('\n### BUILD-615 ')[1].split('\n### ')[0], /\*\*Fix\.\*\* Compare explicitly/);
  assert(under.includes('Where it gives other advice than the row here, as at `BUILD-615`, follow the row'), under);
  for (const link of ['../../packages/build/README.md#the-codes-that-a-build-stops-or-warns-with', '../../packages/compiler/docs/subset.md#diagnostic-catalogue']) assert(under.includes(`](${link})`), link);
  assert.doesNotMatch(under, /message that the build prints/, 'five of the sections have no message');
  // And each row says what to do, or what it means, in a sentence.
  for (const [code, cells] of rows) for (const cell of cells.slice(cells.length === 3 ? 1 : 0)) assert(cell.trim().length > 3, `${code} has an empty cell`);
});

/** The codes that a guide names under a heading without one link there to the section of troubleshooting.md that explains them. */
function unexplained(text) {
  const where = new Map();
  let section;
  const headings = new Map(headingsOf(guide('troubleshooting.md')).map(({ line, slug }) => [line, slug]));
  for (const [at, line] of guide('troubleshooting.md').split('\n').entries()) {
    section = headings.get(at + 1) ?? section;
    // A code is in capitals. The kinds of a failure and the warnings are plain words, and a guide may use those.
    const [, code] = /^\| \[?`([A-Z][A-Z0-9]*(?:[_-][A-Z0-9]+)+)`/.exec(line) ?? [];
    if (code) where.set(code, section);
  }
  assert(where.size >= 80, `${where.size} codes`);
  const lines = text.split('\n');
  for (const { line, code } of blocksOf(text)) lines.fill('', line - 1, line + code.split('\n').length);
  const starts = [0, ...headingsOf(text).map(({ line }) => line - 1), lines.length];
  return starts.slice(1).flatMap((end, at) => {
    const part = lines.slice(starts[at], end).join('\n');
    const named = new Set([...part.matchAll(/`([^`\n]+)`/g)].map(([, code]) => code).filter(code => where.has(code)));
    return [...named].filter(code => !part.includes(`[\`${code}\`](troubleshooting.md#${where.get(code)})`)).map(code => `${lines[starts[at]]}: ${code}`);
  });
}

/** Guides that still name codes without a link (FORMA-662). Each goes from here with its last one. */
const WITHOUT_LINKS = ['conversation.md'];

test('a guide that names a code leads, under the same heading, to where troubleshooting.md explains it', () => {
  for (const [name, text] of guides()) {
    if (name === 'troubleshooting.md') continue;
    if (WITHOUT_LINKS.includes(name)) assert.notDeepEqual(unexplained(text), [], `${name} has its links: take it from the list`);
    else assert.deepEqual(unexplained(text), [], name);
  }
  // Red: no link, a link to another section, and one that stands under another heading. A block needs none.
  const link = '[`THREAD_BUSY`](troubleshooting.md#not-now)';
  assert.deepEqual(unexplained(`# A\n\n${link}, and \`THREAD_BUSY\` again\n\n\`\`\`text\n\`NO_OWNER\`\n\`\`\`\n`), []);
  assert.deepEqual(unexplained(`# A\n\n${link}\n\n## B\n\n\`THREAD_BUSY\`\n`), ['## B: THREAD_BUSY']);
  assert.deepEqual(unexplained('# A\n\n[`NO_OWNER`](troubleshooting.md#not-now)\n'), ['# A: NO_OWNER']);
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
      // A sign-in that has ended: its 401, its page after a redirect, and a redirect to another origin, which the browser does not follow.
      ['security.md', { kind: 'failed', status: 401 }],
      ['security.md', { kind: 'failed', status: 200, code: 'REDIRECTED' }],
      ['security.md', { kind: 'failed', code: 'REDIRECTED' }],
    ];
    for (const [name, outcome] of told) {
      const sentence = reads(outcome);
      assert(sentence.length > 10 && flat(name).includes(`\`${sentence}\``), `${name} quotes what a person reads after ${JSON.stringify(outcome)}: ${sentence}`);
    }
    // And after the last of them no button stands, as the row says: what the person typed would be gone.
    tellPerson(element)({ kind: 'failed', code: 'REDIRECTED' });
    assert(element.written.length === 1 && flat('security.md').includes('No button stands beside the sentence: loading the page again may lead to your sign-in, but what was typed would be gone |'));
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
  for (const words of ['Please answer this.', 'The time to answer this is over.', 'Continue without an answer', 'More was asked for than can be shown here. Your answer goes without it.', 'The time for this question is over.', 'The assistant asks for a yes.', 'Approve', 'Decline', 'Send', 'Your answer is being sent.', 'Your answer was sent.', 'Your answer was not taken.', 'It is not certain that your answer arrived. Look at the page before you send it again.']) {
    assert(a2ui.includes(`"${quoted(words)}"`), `the package writes: ${words}`);
  }
  // Some have a place for a number or a name in them.
  for (const [template, values] of [['Please enter {limit} or less.', { limit: 12 }], ['{label}: question {number} of {all}', { label: 'Assistant', number: 1, all: 2 }], ['{label} (optional)', { label: 'A note for the invitation' }], ['{label} is waiting for your answer.', { label: 'Assistant' }]]) {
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
    const [{ agentUi, budget }] = JSON.parse(readFileSync(join(app, 'dist/size-report.json'), 'utf8')).routes.filter(route => route.agentUi.gzip > 0);
    // Below 60,000 the page would not have its parts. And no warning: its author could change nothing.
    assert(agentUi.gzip > 60_000, `${agentUi.gzip} bytes of agent UI code`);
    assert.equal(budget.metrics.agentUi.severity, 'ok', `${agentUi.gzip} bytes of agent UI code`);
  } finally {
    rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

/** The files of a folder, each by its path from it, without what a tool wrote beside them. */
const filesIn = (folder, at = '') => readdirSync(join(ROOT, folder, at), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? (entry.name === 'node_modules' ? [] : filesIn(folder, `${at}${entry.name}/`)) : [`${at}${entry.name}`]));
/** The guide says it, so a test may look for it. */
const saysIn = name => { const flat = guide(name).replaceAll(/\s+/g, ' '); return words => { assert(flat.includes(words.replaceAll(/\s+/g, ' ')), `${name} says: ${words}`); return words; }; };

test('a block that names a file of the example of its guide is that file, and the tests that the guides show are run', { timeout: 300_000 }, () => {
  let held = 0;
  for (const [name, text] of guides()) {
    const example = exampleOf(name);
    if (!existsSync(join(ROOT, example))) continue;
    // TypeScript by its first line, and a stylesheet by its first comment. Blocks of one name are one file.
    const sheets = new Map();
    for (const { language, code, line } of blocksOf(text).filter(block => block.language === 'css')) {
      const [, file] = /^\/\* ([\w./-]+\.css) \*\/\n/.exec(code) ?? [];
      assert(file, `${name}, line ${line}: the first line of a css block names its file, as in /* src/app.css */`);
      sheets.set(file, `${sheets.get(file) ?? ''}${code}`);
    }
    // A file that the guide goes on to change is held by the test that makes its changes.
    const changes = new Set(blocksOf(text).filter(block => block.language === 'diff').map(block => fileOf(block)?.replace(/^admin\//, '')));
    for (const [file, code] of [...scriptsOf(text), ...sheets]) {
      if (changes.has(file) || !existsSync(join(ROOT, example, file))) continue;
      assert.equal(read(example + file), code, `${name}: ${example}${file} is what the guide shows`);
      held += 1;
    }
  }
  // Every file of the example on testing is in its guide, but for what a recording and a build bring.
  const shown = new Set(scriptsOf(guide('testing.md')).keys());
  assert.deepEqual(filesIn(exampleOf('testing.md')).filter(file => !shown.has(file)).sort(), ['src/assistant.ts', 'tests/fixtures/lost-answer.json', 'tests/fixtures/two-rows.json']);
  assert.deepEqual(filesIn(exampleOf('look.md')).sort(), ['src/app.css', 'src/layers.css']);
  assert(held >= 8, `${held} files were compared`);

  // Vitest, as an application runs it: in the folder of the example, with the configuration that the guide shows.
  const vitest = join(ROOT, 'node_modules/vitest/vitest.mjs');
  const config = join(ROOT, exampleOf('testing.md'), 'vitest.config.ts');
  for (const [folder, least] of [[exampleOf('testing.md'), 6], [exampleOf('components.md'), 4]]) {
    const tests = filesIn(folder).filter(file => file.endsWith('.test.ts'));
    const written = tests.reduce((sum, file) => sum + read(folder + file).match(/^it\(/gm).length, 0);
    assert(written >= least, `${folder} has ${written} tests`);
    let printed;
    try {
      printed = execFileSync(process.execPath, [vitest, 'run', '--root', '.', '--config', config, '--reporter=json'], { cwd: join(ROOT, folder), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000 });
    } catch (error) {
      assert.fail(`the tests of ${folder} fail: ${String(error.stdout).slice(0, 4000)}${error.stderr}`);
    }
    const { numTotalTests, numPassedTests, numFailedTests, numPendingTests } = JSON.parse(printed.slice(printed.indexOf('{')));
    assert.deepEqual([numTotalTests, numPassedTests, numFailedTests, numPendingTests], [written, written, 0, 0], folder);
  }
  // The configuration is the one of the guide, and the sentences of an outcome that its tests expect are in the other guide's table.
  for (const sentence of read(`${exampleOf('testing.md')}tests/page.test.ts`).matchAll(/toBe\('([A-Z][^']+\.)'\)/g)) assert(guide('conversation.md').includes(`| ${sentence[1]} |`), sentence[1]);
});

test('the guide on components: what it says of the types, of the text for a model, of a release and of the commands', { timeout: 120_000 }, async () => {
  const says = saysIn('components.md');
  const text = guide('components.md');
  const folder = `${exampleOf('components.md')}src/catalogs/club/`;
  const example = new Map(['catalog.ts', 'Goal.tsx', 'generated/types.ts', 'generated/page.ts'].map(file => [`src/catalogs/club/${file}`, read(folder + file)]));
  /** What the compiler says of the example with one line of it changed. */
  const after = (file, from, to) => {
    const code = example.get(`src/catalogs/club/${file}`);
    assert.equal(code.split(from).length, 2, from);
    return compile(new Map([...example, [`src/catalogs/club/${file}`, code.replace(from, to)]]), exampleOf('components.md')).said.join('\n');
  };
  assert.deepEqual(compile(example, exampleOf('components.md')).said, []);
  // A setting without its sentence does not compile, and the build refuses it too.
  says('Without the sentence the build stops');
  assert.match(after('catalog.ts', "target: [number, 'What is needed. More than 0.'],", 'target: [number],'), /catalog\.ts:\d+: .*not assignable/);
  // The hint under a field: the two lines are those of a component that the build takes, that a server draws and that a page takes over.
  for (const [file, line] of [['catalog.ts', "derive: { needs: inPage(missing('answer')) },"], ['Question.tsx', "export const derive: QuestionDerive = { needs: ({ answer, error }) => (answer ? '' : error) };"]]) {
    says(`\`${line}\``);
    assert(read(`packages/a2ui/tests/fixtures/controls/${file}`).includes(line), `${file} has: ${line}`);
  }
  // A handler writes what is bound, and raises what is declared.
  says("`set('label', ...)` is right, and `set('target', ...)` and `raise('take')` are mistakes");
  const click = "if ((event.target as Element).closest('button')) raise('give', 'once');";
  assert.equal(after('Goal.tsx', "input({ event, set }) {", "input({ event, set }) { set('label', 'A roof');"), '');
  assert.match(after('Goal.tsx', "input({ event, set }) {", "input({ event, set }) { set('target', 1);"), /Goal\.tsx:\d+: Argument of type '"target"' is not assignable/);
  assert.match(after('Goal.tsx', click, "raise('take');"), /Goal\.tsx:\d+: Argument of type '"take"' is not assignable/);
  // A bound setting may be nothing yet, and the generated files are what the declaration gives today.
  assert.match(example.get('src/catalogs/club/generated/types.ts'), /export interface GoalProps \{[^}]*\n {2}raised\?: number;[^}]*\n {2}target: number;[^}]*\n {2}give: boolean;/);
  const { writeCatalog } = await import('@getforma/a2ui/build');
  const declared = async (in_, mark = '') => (await import(`${pathToFileURL(join(ROOT, in_, 'catalog.ts')).href}${mark}`)).default;
  assert.deepEqual(writeCatalog(await declared(folder), join(ROOT, folder), { check: true }), [], 'run e2e/agent-ui/guides/write.mjs');

  // The words of the vocabulary are those that the entry has.
  const define = await import('@getforma/a2ui/define');
  const table = text.split('| In `props` |')[1].split('\n\n')[0];
  const words = [...table.matchAll(/^\| ((?:`[^`]+`[^|`]*)+)\|/gm)].flatMap(([, cell]) => [...cell.matchAll(/`(\w+)/g)].map(([, word]) => word));
  assert(words.length >= 15, `${words}`);
  for (const word of [...words, 'defineComponent', 'defineCatalog', 'when', 'keyIn', 'inPage', 'named']) assert(Object.hasOwn(define, word), `@getforma/a2ui/define has ${word}`);

  // What a model reads of the component is in the text that the build wrote, line for line, and the bytes are counted.
  const instructions = read(`${folder}generated/instructions.md`);
  const excerpt = blocksOf(text).find(({ language, code }) => language === 'text' && code.startsWith('// How far')).code;
  assert(instructions.includes(excerpt), 'the text for a model has the excerpt');
  const bytes = count => Buffer.byteLength(count).toLocaleString('en-US');
  says(`for this catalog it is ${bytes(instructions)} bytes, of which the component is ${bytes(excerpt.trimEnd())}.`);
  for (const sentence of ['What came in so far.', 'such as "A new roof"', 'Bind it: typing writes it.']) assert(excerpt.includes(sentence) && text.includes(`\`${sentence}\``), sentence);
  // Nothing of the drawing is in the document: a rule of `derive`, a state, a word of the view.
  const document = read(`${folder}generated/catalog.json`);
  assert(!/derive|filled|goal-bar|inPage/.test(document) && /"step"/.test(read(`${folder}generated/server.json`)));
  says('`derive` | No. It is in `server.json` and in the script of the page, and not in the document');

  // A release: the document is kept, and another sentence under its id stops the build with what the guide quotes.
  const copy = mkdtempSync(join(ROOT, 'e2e/agent-ui/guides/.release-'));
  try {
    cpSync(join(ROOT, folder), copy, { recursive: true });
    cpSync(join(copy, 'generated/catalog.json'), join(copy, 'published/v1.json'));
    const relative = copy.slice(ROOT.length);
    assert.deepEqual(writeCatalog(await declared(relative), copy, { check: true }), [], 'a release changes nothing');
    const source = read(`${relative}/catalog.ts`);
    writeFileSync(join(copy, 'catalog.ts'), source.replace("'What came in so far.'", "'What came in so far, in the unit.'"));
    let refused;
    try { writeCatalog(await declared(relative, '?sentence'), copy); } catch (error) { refused = error; }
    assert.equal(refused?.code, 'FORMA_E_CATALOG_PUBLISHED');
    assert(refused.message.includes(/says\s+(`Goal\.raised\.description was [^`]+`)/.exec(text)[1].replaceAll(/[`\n]/g, m => (m === '`' ? '' : ' '))), refused.message);
    assert(refused.message.includes('Give the changed catalog the id "https://example.com/catalogs/club/v2/catalog.json"'), refused.message);
    assert.equal(read(`${relative}/generated/catalog.json`), document, 'and nothing is written');
    // With the new id it is taken, and the document of the release stays.
    writeFileSync(join(copy, 'catalog.ts'), source.replace('/club/v1/', '/club/v2/').replace("'What came in so far.'", "'What came in so far, in the unit.'"));
    assert(writeCatalog(await declared(relative, '?version'), copy).includes('generated/catalog.json'));
    assert.equal(read(`${relative}/published/v1.json`), document);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  // The lines of `forma catalog diff` that the guide shows are in the words of the command. Its own tests run it.
  const command = read('packages/cli/src/commands/catalog.ts') + read('packages/cli/src/core/catalog-diff.ts');
  const printed = blocksOf(text).find(({ language, code }) => language === 'text' && code.startsWith('for a page and for a model:')).code.split('\n');
  for (const words of ['for a page and for a model:', 'for a model only:', ' (an older page may refuse it)', 'may refuse what a server with the newer document sends', 'can now be ', 'the sentence']) {
    assert(command.includes(words), `forma catalog diff says: ${words}`);
    assert(printed.some(line => line.includes(words.trim())), words);
  }
  for (const code of ['A2UI_CATALOG_MISMATCH', 'BUILD-610']) says(`\`${code}\``);
  assert(read('packages/a2ui/dist/conversation.js').includes('A2UI_CATALOG_MISMATCH'));
});

test('the guide on the look: its names, its numbers and its sentences are those of the stylesheet and of the package', () => {
  const says = saysIn('look.md');
  const text = guide('look.md');
  const sheet = read('packages/a2ui/src/basic/basic.css');
  assert(existsSync(join(ROOT, 'packages/a2ui/dist/basic.css')));
  // Every name of the guide is read by the stylesheet, and each default that the guide gives is the one there.
  const names = [...new Set(proseOf(text.replaceAll('`', '')).match(/--a2ui-[a-z-]+[a-z]/g))];
  assert(names.length >= 18, `${names.length} names`);
  /** The names that a surface sets, for a component of the application to read: each from what the sheet worked out, and read by no rule of it. */
  const SET = ['--a2ui-text', '--a2ui-text-quiet', '--a2ui-accent', '--a2ui-on-accent', '--a2ui-line', '--a2ui-surface', '--a2ui-error'];
  for (const name of names) assert(SET.includes(name) || sheet.includes(`var(${name}`) || name === '--a2ui-color-' || name === '--a2ui-spacing-xs', name);
  for (const name of SET) {
    assert(names.includes(name) && new RegExp(`\\n {4}${name}: var\\(--_a2ui-[a-z-]+\\);`).test(sheet) && !new RegExp(`var\\(${name}[,)]`).test(sheet), name);
  }
  says('A surface sets these and reads none of them');
  // The component of the guide is styled with them alone: no name of the page, and no colour of its own.
  const own = text.split('### A component of your own')[1].split('\n## ')[0];
  const rules = blocksOf(own).filter(({ language }) => language === 'css').map(({ code }) => code).join('');
  assert(rules.includes('var(--a2ui-accent)') && rules.includes('var(--a2ui-on-accent)') && !/var\(--(?:bg|fg|muted|accent|border)\b|#[0-9a-f]{3}/.test(rules), rules);
  for (const range of ['--a2ui-spacing-xs', '--a2ui-spacing-l', '--a2ui-color-on-secondary', '--a2ui-color-on-surface', '--a2ui-color-on-input']) assert(sheet.includes(`var(${range}`), range);
  for (const [name, fallback] of [['--a2ui-border-radius', '0.5rem'], ['--a2ui-border-width', '1px'], ['--a2ui-grid-base', '0.5rem'], ['--a2ui-font-scale', '1.2'], ['--a2ui-line-height-headings', '1.2'], ['--a2ui-top', '0px']]) assert(sheet.replaceAll(/\s+/g, '').includes(`var(${name},${fallback})`), `${name}: ${fallback}`);
  for (const name of ['--bg', '--fg', '--muted', '--accent', '--border']) assert(sheet.includes(`var(${name}`) && text.includes(`\`${name}\``), name);
  // A field has the background and the text colour of the surface.
  says('| A field, and the text in it | The background of the surface, and its text colour |');
  assert(sheet.includes('--_a2ui-input: var(--a2ui-color-input, var(--_a2ui-bg));'));
  // The layer and the classes.
  assert.match(sheet, /@layer a2ui\s*\{/);
  // One class the stylesheet leaves alone, as the guide says of it: the renderer writes the line that is only heard, and hides it itself.
  const HEARD = 'a2ui-surface-news';
  assert(read('packages/a2ui/src/renderer/announce.ts').includes(`line.className = '${HEARD}';`) && !sheet.includes(`.${HEARD}`) && text.includes(`| \`${HEARD}\` | The line that is only heard. It hides itself, so leave it alone |`));
  for (const name of text.match(/`a2ui-[a-z-]+`/g)) assert(sheet.includes(`.${name.slice(1, -1)}`) || name === `\`${HEARD}\``, name);
  // On paper: the sheet has its rules, and the guide says what they do and asks for none of the page's own.
  assert(/@media print \{/.test(sheet) && !/@media print/.test(text));
  says('| Print | Dark on white, whatever your page is and whatever colours it names.');
  says('A dialog that is open prints as it stands on the screen');
  // The sheet has several blocks for paper, each where its rules win: all of them, each up to the brace that ends it.
  const paper = [...sheet.matchAll(/^( *)@media print \{(.*\}$|[^]*?^\1\}$)/gm)].map(([, , rules]) => rules);
  assert(paper.length >= 3, `${paper.length} blocks for paper`);
  for (const rule of ['--_a2ui-bg: #fff;', '--_a2ui-fg: #000;', '.a2ui-tab:not([aria-selected="true"])', '.a2ui-audio-player > audio', 'max-block-size: none;', 'flex: 0 0 content;']) assert(paper.some(rules => rules.includes(rule)), rule);
  assert(/\.a2ui-button,[^{}]*\{ display: none; \}/.test(paper.join('')), 'no button is on paper');
  says('the player of a sound, whose description stays');
  says('A film prints with the controls of the browser');
  // What moves: once in 1.6 seconds, after half a second, in an eighth of a second, and only for who did not ask for less.
  says('once in about three seconds');
  const moves = [...sheet.matchAll(/(?<![\w-])(animation|transition): ([^;}]+)/g)];
  assert.deepEqual(moves.map(([, kind, how]) => `${kind} ${/^a2ui-wait 1\.6s |^opacity 0s 0\.5s$|^background-color 0\.12s, color 0\.12s, border-color 0\.12s$/.exec(how)?.[0].trim()}`).sort(), ['animation a2ui-wait 1.6s', 'animation a2ui-wait 1.6s', 'animation a2ui-wait 1.6s', 'transition background-color 0.12s, color 0.12s, border-color 0.12s', 'transition opacity 0s 0.5s']);
  // Each of them stands in a block for a person who did not ask for less motion, but for the line that only comes.
  const STILL = '@media (prefers-reduced-motion: no-preference)';
  /** Whether a place of the sheet is in the block that begins at `from`. */
  const isIn = (from, index) => {
    let depth = 0;
    for (let at = sheet.indexOf('{', from); at < index; at += 1) {
      depth += sheet[at] === '{' ? 1 : sheet[at] === '}' ? -1 : 0;
      if (depth === 0) return false;
    }
    return true;
  };
  for (const { 0: rule, index } of moves) {
    const from = sheet.lastIndexOf(STILL, index);
    assert.equal(from >= 0 && isIn(from, index), !rule.startsWith('transition: opacity'), rule);
  }
  // There and back again is one breath.
  for (const [, how] of sheet.matchAll(/animation: (a2ui-wait [^;}]+)/g)) assert.match(how, /1\.6s .*infinite alternate/);
  assert(sheet.includes('[data-forma-working]') && text.includes('`[data-forma-working] > .a2ui-surface > .a2ui-surface-label::after`'));
  assert.match(sheet, /--_a2ui-target: 24px/);
  says('is never lower than 24 pixels');
  // What is said, and how often: the numbers of the renderer, and the sentences of the package.
  const announce = read('packages/a2ui/src/renderer/announce.ts');
  const constant = name => Number(new RegExp(`const ${name} = ([\\d_]+);`).exec(announce)[1].replaceAll('_', ''));
  assert.deepEqual([constant('QUIET'), constant('GAP'), constant('LONGEST'), constant('LENGTH')], [1_000, 5_000, 30_000, 1_000]);
  says('Once, when it has been quiet for a second');
  says('Nothing for five seconds after an announcement. An agent that never pauses is heard once in 30 seconds');
  says('of 1,000 characters at most');
  const built = readdirSync(join(ROOT, 'packages/a2ui/dist')).filter(file => file.endsWith('.js')).map(file => read(`packages/a2ui/dist/${file}`)).join('\n');
  for (const sentence of ['Part of this could not be shown.', 'This could not be shown.']) assert(built.includes(`"${sentence}"`) && text.includes(`\`${sentence}\``), sentence);
  assert(built.includes('"{label}: new content"') && text.includes('`Front desk: new content`'));
  // In another language: `conversation` and the server take one file of words, whose names are the list of the package.
  const options = /interface ConversationOptions \{([^]*?)\n\}/.exec(read('packages/a2ui/dist/conversation.d.ts'))[1];
  assert(/messages\?: Messages;/.test(options) && /labelOf\?/.test(options));
  says('| The page | `messages` of `conversation`. The surfaces and the forms of `askPerson` are drawn with it |');
  assert(/pub messages: Option<&'a str>,/.test(read('crates/forma-a2ui/src/conversation.rs')));
  says('`messages` in the `Options` of its `Setup`, as `Some(include_str!("../admin/src/words.json"))`');
  const list = JSON.parse(read('packages/a2ui/messages.json'));
  says('`messages.json` in the folder of `@getforma/a2ui` lists every sentence by its name');
  assert(JSON.parse(read('packages/a2ui/package.json')).files.includes('messages.json'));
  for (const sentence of ['Part of this could not be shown.', 'This could not be shown.']) assert(Object.values(list).includes(sentence), sentence);
  assert(list.news.includes('{label}') && text.includes('such as `{label}`'));
  // The server writes two of them: the ones that its own evaluation says.
  says('It writes two of the sentences into the first HTML');
  assert.deepEqual([...read('crates/forma-a2ui/src/ssr/views.rs').matchAll(/word\("(\w+)"\)/g)].map(([, name]) => name), ['email', 'unchecked']);
  // A build for development says which names are left in English.
  says('A page that was built with `npm run dev` says on the console which names those are');
  assert(read('packages/a2ui/src/conversation/index.ts').includes("process.env.NODE_ENV !== 'production' && options.messages"));
  assert(!/sentences of the package are English/.test(text));
  // The colours of the guide can be read: 4.5 to 1, each on its background, in both schemes.
  const pairs = Object.fromEntries([...text.matchAll(/(--\w+): light-dark\((#\w{6}), (#\w{6})\)/g)].map(([, name, light, dark]) => [name, [light, dark]]));
  const light = hex => { const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const scheme of [0, 1]) {
    for (const name of ['--fg', '--muted']) assert(contrast(pairs[name][scheme], pairs['--bg'][scheme]) >= 4.5, `${name} on --bg, ${scheme ? 'dark' : 'light'}`);
    assert(contrast(pairs['--accent'][scheme], scheme ? '#000000' : '#ffffff') >= 4.5, `the words on --accent, ${scheme ? 'dark' : 'light'}`);
  }
  says('need a contrast of 4.5 to 1');
  // Whoever listens with the Tab key needs a setting of Safari first. The check of the package names the same one.
  const [, setting] = /take the Tab key in Safari, turn on "([^"]+)" in its settings, under Advanced/.exec(read('docs/design/agent-ui/A11Y-CHECK.md'));
  says(`take the Tab key in Safari, turn on \`${setting}\` in its settings, under Advanced`);
  assert(text.indexOf(setting) < text.indexOf('1. **Find the surface.**'), 'before the first step');
});

test('the guide on testing: the numbers and the names that it gives are those of the packages', () => {
  const says = saysIn('testing.md');
  const text = guide('testing.md');
  // What the guide installs is what runs its tests here, each in its major version.
  const [, installs] = /`npm install --save-dev ([^`]+)`/.exec(text);
  const majors = installs.split(' ').map(name => name.split('@'));
  assert.deepEqual(majors.map(([name]) => name), ['vitest', 'vite', 'happy-dom']);
  for (const [name, major] of majors) assert.equal(JSON.parse(read(`node_modules/${name}/package.json`)).version.split('.')[0], major, name);
  // The function of the starter that a test calls.
  says('makes the page and its conversation in one function, `app`');
  assert(read(`${STARTER}/src/main.rs`).includes('\nfn app(origin: &str) -> App {\n'));
  // A page gives up an agent that says nothing after the time that the client has by default.
  const [, idle] = /idleTimeoutMs: ([\d_]+),/.exec(read('packages/ag-ui/src/limits.ts'));
  assert.equal(Number(idle.replaceAll('_', '')), 30_000);
  says('After 30 seconds of silence the page gives it up, and the outcome is `cut`');
  // Passed when it is exceeded: `packages/ag-ui/tests/testing.test.ts` has a pause of 30 seconds and a longer one.
  says('One of more than 30 seconds ends in `cut`');
  assert.match(read(`${exampleOf('testing.md')}tests/page.test.ts`), /advanceTimersByTimeAsync\(30_100\);\n {2}expect\(\(await silence\)\.kind\)\.toBe\('cut'\)/);
  // The tabs of the inspector, in its own order.
  const [, tabs] = /=> \(\{\n? *(Runs: [^}]+?),?\n? *\}\)|\{ *(Runs: [^}]+) *\}/.exec(read('packages/a2ui/src/inspector/panel.ts')) ?? [];
  const named = [...read('packages/a2ui/src/inspector/panel.ts').matchAll(/\b(Runs|Events|Messages|Surfaces|Data|Problems|Replay): \w+/g)].map(([, name]) => name);
  const rows = [...text.split('| Tab | What it shows |')[1].split('\n\n')[0].matchAll(/^\| (\w+) \|/gm)].map(([, name]) => name);
  assert.deepEqual(rows, [...new Set(named)]);
  assert.equal(rows.length, 7, `${tabs}`);
  // The steps of a scripted agent, and the calls of a test screen, are exports and members of the built entries.
  const agent = read('packages/ag-ui/dist/testing.d.ts') + readdirSync(join(ROOT, 'packages/ag-ui/dist')).filter(file => file.endsWith('.d.ts')).map(file => read(`packages/ag-ui/dist/${file}`)).join('\n');
  for (const name of ['scriptAgent', 'message', 'pause', 'cut', 'hang', 'refuse', 'recordedAnswers']) assert(new RegExp(`\\b${name}\\b`).test(agent) && text.includes(name), name);
  const screen = readdirSync(join(ROOT, 'packages/a2ui/dist')).filter(file => file.endsWith('.d.ts')).map(file => read(`packages/a2ui/dist/${file}`)).join('\n');
  for (const name of ['drawSurface', 'drawRecording', 'paint', 'element', 'write', 'send', 'data', 'actions', 'reports', 'dispose']) assert(new RegExp(`\\b${name}\\b`).test(screen) && text.includes(name), name);
  // The recordings of the example are the ones that the packages hold to their own tests: stand-ins, and no word of a person.
  for (const [mine, theirs] of [['lost-answer.json', 'packages/ag-ui/tests/fixtures/lost-answer.json'], ['two-rows.json', 'packages/a2ui/tests/fixtures/orders.json']]) {
    assert.equal(read(`${exampleOf('testing.md')}tests/fixtures/${mine}`), read(theirs), mine);
    assert.equal(JSON.parse(read(theirs)).scrubbed, true);
  }
  // The method of the evaluation is the one that its own page describes.
  const evaluation = read('evals/agent-ui/README.md');
  for (const words of ['The lists were written before the first answer', 'The answers are recorded', 'no model, no key and no network']) assert(evaluation.includes(words), words);
  says('The lists are written before the first answer');
  assert.doesNotMatch(text.split('## A model that answers from a file')[1].split('\n## ')[0], /\d+ of \d+|\d+ %|\d seconds/, 'the method, and none of its numbers');
});
