// The starter `agent-surface`, taken as a person takes it and used once in a browser: with scripts and without, by
// its rules and with a model. The model is a stand-in that answers as the documentation of the API says, on this
// machine: nothing here calls a real one. `starter.mjs` has how the starter gets out of the repository.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { TEMPLATES } from '../../packages/create-app/src/scaffold.ts';
import { startModel } from './model-server.mjs';
import { ROOT, STARTER, answersToItsNames, buildServer, run, serve, stopServers, takeStarter, targetDir, wideRow } from './starter.mjs';

const NAME = 'bill-split';
/** A key for the stand-in. It opens nothing anywhere. */
const KEY = 'stand-in-key-that-opens-nothing';
let app;
/** What the build of the page printed, on both streams. */
let built;
let browser;
let rules;
let model;
const seconds = {};
const timed = (what, work) => { const start = Date.now(); const result = work(); seconds[what] = Math.round((Date.now() - start) / 1000); return result; };
const readme = () => readFileSync(join(STARTER, 'README.md'), 'utf8');
/** The fenced blocks of the README, each with its language. */
const blocks = () => [...readme().matchAll(/^```(\w+)\n([^]*?)^```$/gm)].map(([, language, text]) => ({ language, text }));

before(async () => {
  let taken;
  ({ app, seconds: taken } = takeStarter(NAME));
  Object.assign(seconds, taken);
  // The first two commands of the README, as it gives them.
  const [install, start] = blocks().find(({ language }) => language === 'bash').text.trim().split('\n');
  assert.equal(start, 'cargo run');
  built = timed('page', () => run('sh', ['-c', `(${install}) 2>&1`], app));
  rules = timed('server', () => buildServer(app, NAME));
  const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  browser = await chromium.launch({ channel });
});
after(async () => {
  await browser?.close();
  await stopServers();
  await model?.stop().catch(() => undefined);
  // The folder outside of the repository, with the archives and what was built of the page.
  if (app) rmSync(dirname(app), { recursive: true, force: true });
  // For the log of a run: where the time of this check goes.
  console.log(`starter: ${Object.entries(seconds).map(([what, took]) => `${what} ${took}s`).join(', ')}`);
});

/** A person at the page of a server. What the page reports as wrong is in `problems`. */
async function visit(server, { scripts = true, ...options } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: scripts, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  const response = await page.goto(server.origin);
  /** What a test waits for may be on the page before the answer has ended, and a page sends nothing until then. */
  const over = () => page.waitForFunction(() => document.querySelector('#working').textContent === '');
  const say = async (words, { meanwhile = false } = {}) => {
    spoken.add(words);
    if (!meanwhile) await over();
    await page.locator('#words').fill(words);
    await page.keyboard.press('Enter');
  };
  const each = () => page.locator('[data-a2ui-id="each"]');
  const said = () => page.locator('#said li').allTextContents();
  /** Waits until this many things were said, and to their end: the line of an answer is there before its words. */
  const heard = async count => { await page.waitForFunction(count => document.querySelectorAll('#said li').length === count, count); await over(); };
  return { page, context, response, problems, over, say, each, said, heard };
}

test('the starter is not offered yet: no name, no help and no file of the package that goes to npm has it', { timeout: 900_000 }, () => {
  assert(!TEMPLATES.includes('agent-surface'));
  assert(!existsSync(join(ROOT, 'packages/create-app/templates/agent-surface')));
  const [{ files }] = JSON.parse(run('npm', ['pack', '--dry-run', '--ignore-scripts', '--json'], join(ROOT, 'packages/create-app')));
  assert(files.length > 20, 'the package has its templates');
  assert.deepEqual(files.map(({ path }) => path).filter(path => /agent-surface|unreleased/.test(path)), []);
  for (const { path } of files.filter(({ path }) => path.startsWith('dist/'))) {
    assert(!readFileSync(join(ROOT, 'packages/create-app', path), 'utf8').includes('agent-surface'), path);
  }
  assert(!run(process.execPath, [join(ROOT, 'packages/create-app/dist/index.js'), '--help'], ROOT).includes('agent-surface'));
});

test('with scripts off, the first response shows the screen that the agent drew', { timeout: 900_000 }, async () => {
  const server = await serve(rules);
  const person = await visit(server, { scripts: false });
  assert.equal(person.response.headers()['cache-control'], 'no-store');
  assert.match(person.response.headers()['content-security-policy'], /script-src 'nonce-/);
  assert.equal(await person.page.locator('h1').textContent(), 'Split the bill');
  assert.equal(await person.each().textContent(), '24.15 each');
  assert.equal(await person.page.getByLabel('The bill').inputValue(), '84.00');
  assert.equal(await person.page.getByLabel('People').inputValue(), '4');
  assert.equal(await person.page.getByRole('button', { name: 'Split it' }).count(), 1);
  assert.equal(await person.page.locator('section.a2ui-surface').getAttribute('data-a2ui-surface'), 'bill');
  // Nothing listens, so the button cannot be pressed, and Enter does not put the words into the address.
  await person.page.locator('#words').fill('94 for 3');
  await person.page.keyboard.press('Enter');
  assert.deepEqual([await person.page.getByRole('button', { name: 'Send' }).isDisabled(), person.page.url()], [true, `${server.origin}/`]);
  // The page sends its script and nothing of itself.
  const { routes } = JSON.parse(readFileSync(join(app, 'admin/dist/manifest.json'), 'utf8'));
  assert.match(routes['/'].js[0], /^assistant\./);
  assert.deepEqual(routes['/'].js.filter(file => file.startsWith('app.')), []);
  // The build of a person names the application, and no placeholder is left in what they got.
  assert.doesNotMatch(await person.response.text(), /\{\{/);
  assert.match(server.output(), /^FORMA_LISTENING http:\/\/127\.0\.0\.1:\d+$/m);
  await person.context.close();
  await server.stop();
});

test('nothing in the first minute looks like a fault: the build of the page and the first load of it print no warning', { timeout: 900_000 }, async () => {
  assert.match(built, /Manifest written/, 'the build has said what it did');
  assert.doesNotMatch(built, /BUILD-\d+|\bwarning\b|\bOVER\b|\berror:/i);
  const server = await serve(rules);
  const person = await visit(server);
  await person.page.waitForSelector('.talk button:enabled');
  assert.match(server.output(), /FORMA_LISTENING/);
  assert.doesNotMatch(server.output(), /WARN|ERROR/);
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('on a telephone a row that does not fit scrolls in itself, and the page stays as wide as the screen', { timeout: 900_000 }, async () => {
  const server = await serve(rules);
  const person = await visit(server);
  await person.page.waitForSelector('.talk button:enabled');
  const widths = [320, 390, 600];
  assert.deepEqual(await wideRow(person.page, widths), widths.map(width => [width, true]));
  await person.context.close();
  await server.stop();
});

test('the address of the README is the one that the page is drawn for, and under a name that is not this machine\'s there is nothing to read', { timeout: 900_000 }, async () => {
  assert.match(readme(), /Open \[http:\/\/127\.0\.0\.1:3000\]\(http:\/\/127\.0\.0\.1:3000\)/);
  const server = await serve(rules);
  await answersToItsNames(server);
  const person = await visit(server);
  assert.match(await person.response.text(), new RegExp(`"mediaOrigins":\\["${server.origin}"\\]`));
  assert.equal(new URL(server.origin).hostname, '127.0.0.1');
  await person.context.close();
  await server.stop();
});

test('a person changes a field and presses the button, then says a sentence, all by keyboard: the screen and the words follow, and stay after a reload', { timeout: 900_000 }, async () => {
  const server = await serve(rules);
  const person = await visit(server);
  const { page } = person;
  await page.waitForSelector('.talk button:enabled');
  // By keyboard alone: into the field, a new amount, on to the button.
  await page.getByLabel('The bill').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('120');
  // Past the two sliders, which move by one percent and by one person: what is shown and what is read out.
  for (const [label, id, from, to] of [['Tip, in percent', 'tip', '15', '16'], ['People', 'people', '4', '5']]) {
    await page.keyboard.press('Tab');
    const slider = page.getByLabel(label), shown = page.locator(`[data-a2ui-id="${id}"] .a2ui-slider-value`);
    assert.equal(await slider.evaluate(slider => slider === document.activeElement), true, label);
    for (const [key, value] of [['ArrowRight', to], ['ArrowLeft', from]]) {
      await page.keyboard.press(key);
      assert.deepEqual([await slider.inputValue(), await slider.getAttribute('aria-valuetext'), await shown.textContent()], [value, value, value], `${label}, ${key}`);
    }
  }
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Split it');
  // What the press changes is read out: the line was live before it changed, and it is the same node after.
  const each = await person.each().elementHandle();
  assert.equal(await person.each().getAttribute('aria-live'), 'polite');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="each"]')?.textContent === '34.50 each');
  assert.equal(await each.evaluate(node => node.isConnected && node.getAttribute('aria-live')), 'polite');
  assert.deepEqual(await person.said(), [], 'a press is no sentence');

  await person.say('dinner was 94 for 3 with 20% tip');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="each"]')?.textContent === '37.60 each');
  await person.heard(2);
  assert.deepEqual(await person.said(), ['dinner was 94 for 3 with 20% tip', '112.80 with the tip, between 3: 37.60 each.']);
  // The field is empty when the answer has ended, and that is after its words.
  await page.waitForFunction(() => document.querySelector('#words').value === '');
  assert.equal(await page.getByLabel('The bill').inputValue(), '94.00');
  assert.equal(await page.getByLabel('People').inputValue(), '3');

  // A sentence without a number changes nothing, and the agent says what it takes.
  await person.say('hello');
  await person.heard(4);
  assert.match((await person.said())[3], /^Tell me the bill/);
  assert.equal(await person.each().textContent(), '37.60 each');
  // So does a number that the rules cannot read: they do not guess, and do not answer with the bill from before.
  for (const [at, words] of ['$1,200 for 4', '94,50 for 2'].entries()) {
    await person.say(words);
    await person.heard(6 + 2 * at);
    assert.match((await person.said()).at(-1), /^Tell me the bill/, words);
    assert.equal(await page.locator('[data-a2ui-id="sum"]').textContent(), '94.00 and 20 % tip is 112.80, between 3', words);
  }
  // What a person types is held to what a bill can be.
  await person.say('-5 for 99999 with 1e999 %');
  await person.heard(10);
  // A slider shows no more than its own end, so the sums say what the agent kept.
  assert.equal(await page.locator('[data-a2ui-id="sum"]').textContent(), '5.00 and 30 % tip is 6.50, between 12');
  assert.equal(await person.each().textContent(), '0.55 each');
  await page.getByLabel('The bill').fill('99999999999999999999');
  await page.getByRole('button', { name: 'Split it' }).click();
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="sum"]').textContent.startsWith('1000000.00 and 30 %'));
  assert.equal(await page.getByLabel('The bill').inputValue(), '1000000.00');

  // Loaded again: the screen is in the first response as the thread has it, and the words come back with the thread.
  await person.say('60 for 4 with 0 %');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="each"]')?.textContent === '15.00 each');
  await person.heard(12);
  const again = await page.reload();
  assert.match(await again.text(), />15\.00 each</);
  await person.heard(12);
  // A build for production has no inspector: the page has the two buttons of the application, and no third.
  assert.deepEqual(await page.getByRole('button').allTextContents(), ['Split it', 'Send']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('one edit each changes the name of the agent, a word, a component, a colour and a rule, as the README says, and the files are as cargo fmt leaves them and give cargo clippy nothing to say', { timeout: 900_000 }, async () => {
  run('cargo', ['fmt', '--check'], app);
  timed('clippy', () => run('cargo', ['clippy', '--all-features', '--all-targets', '--', '-D', 'warnings'], app, { CARGO_TARGET_DIR: targetDir() }));
  const file = join(app, 'src/agent.rs');
  const source = readFileSync(file, 'utf8');
  const edits = [['Text::new().text("Split it")', 'Text::new().text("Share it")'], ['["for", "between", "among"]', '["for", "between", "among", "by"]']];
  for (const [from] of edits) {
    assert.equal(source.split(from).length, 2, `${from} is in agent.rs once`);
    assert(blocks().some(({ language, text }) => language === 'rust' && text.includes(from)), `the README shows ${from}`);
  }
  // One more component: its name in the list of `root`, and its line under that one.
  const hint = readme().match(/`(\.add\("hint", [^`]+)`/)[1];
  assert(readme().includes('write `"hint", ` into the list'));
  const root = /\.add\("root", Column::new\(\)\.children\(\["each", .*\n/.exec(source)[0];
  edits.push([root, `${root.replace('"each", ', '"each", "hint", ')}        ${hint}\n`]);
  // And a second button, with the two calls that the README names for it.
  for (const call of ['Event::new("again")', 'turn.pressed("again").is_some()']) assert(readme().includes(call), call);
  edits.push(['"people", "split"]))?', '"people", "split", "again"]))?'],
    ['        .data("/amount"', '        .add("again", Button::new().child("again_label").action(Event::new("again")))?\n        .add("again_label", Text::new().text("Start again"))?\n        .data("/amount"'],
    ['    let bill = &mut turn.state;', `    ${readme().match(/at the start of `reply`, before `bill`: `(let again = [^`]+;)`/)[1]}\n    let bill = &mut turn.state;`],
    ['    let heard = said', '    if again {\n        *bill = Bill::default();\n    }\n    let heard = said']);
  const change = (file, edits) => writeFileSync(file, edits.reduce((text, [from, to]) => {
    assert.equal(text.split(from).length, 2, `${from} is in ${file} once`);
    return text.replace(from, to);
  }, readFileSync(file, 'utf8')));
  // The name of the agent, and the colour of its button, each in the place that the README names.
  assert(readme().includes('`label: "Assistant"` in `src/main.rs`'));
  assert.match(readme(), /`admin\/src\/app\.css`, and `--accent` is the button's/);
  const [main, look] = ['src/main.rs', 'admin/src/app.css'].map(name => join(app, name));
  const [mainBefore, lookBefore] = [main, look].map(name => readFileSync(name, 'utf8'));
  try {
    change(file, edits);
    change(main, [['label: "Assistant"', 'label: "Bill"']]);
    change(look, [['--accent: light-dark(#1b6b58, #74d6b6);', '--accent: light-dark(#7a1f5c, #f0a8d8);']]);
    run('npm', ['run', 'build'], join(app, 'admin'));
    const server = await serve(timed('server after an edit', () => buildServer(app, NAME)));
    const person = await visit(server);
    assert.equal(await person.page.getByRole('button', { name: 'Share it' }).count(), 1);
    assert.equal(await person.page.locator('.a2ui-surface-label').textContent(), 'Bill');
    assert.equal(await person.page.locator('[data-a2ui-id="hint"]').textContent(), 'Rounded up to a cent.');
    for (const [colorScheme, colour] of [['light', 'rgb(122, 31, 92)'], ['dark', 'rgb(240, 168, 216)']]) {
      await person.page.emulateMedia({ colorScheme });
      assert.equal(await person.page.getByRole('button', { name: 'Share it' }).evaluate(button => getComputedStyle(button).backgroundColor), colour, colorScheme);
    }
    await person.page.waitForSelector('.talk button:enabled');
    await person.say('60 by 4');
    await person.page.waitForFunction(() => document.querySelector('[data-a2ui-id="each"]')?.textContent === '17.25 each');
    await person.over();
    await person.page.getByRole('button', { name: 'Start again' }).click();
    await person.page.waitForFunction(() => document.querySelector('[data-a2ui-id="each"]')?.textContent === '24.15 each');
    assert.deepEqual(person.problems, []);
    await person.context.close();
    await server.stop();
  } finally {
    for (const [name, text] of [[file, source], [main, mainBefore], [look, lookBefore]]) writeFileSync(name, text);
    run('npm', ['run', 'build'], join(app, 'admin'));
    rules = buildServer(app, NAME);
  }
});

test('every excerpt of the README stands in a file of the starter, and a person reads less than in the minimal template', { timeout: 900_000 }, () => {
  const sources = ['src/agent.rs', 'src/main.rs', 'src/model.rs', 'admin/src/app.tsx', 'admin/src/assistant.ts', 'admin/src/app.css', 'admin/build.ts', 'Cargo.toml'].map(file => readFileSync(join(STARTER, file), 'utf8'));
  const excerpts = blocks().filter(({ language }) => language !== 'bash');
  assert(excerpts.length >= 2);
  for (const { text } of excerpts) assert(sources.some(source => source.includes(text)), `not in any file:\n${text}`);
  // The commands: the two that `before` ran, and the one for a model, whose feature and variable the manifest and the code have.
  assert.deepEqual(blocks().filter(({ language }) => language === 'bash').map(({ text }) => text.trim()), ['cd admin && npm ci && npm run build && cd ..\ncargo run', 'ANTHROPIC_API_KEY=your-key cargo run --features model']);
  assert.match(readFileSync(join(STARTER, 'Cargo.toml'), 'utf8'), /^model = \[/m);
  for (const [named, file] of [['tracing::warn!("{failure}")', 'src/main.rs'], ['ANTHROPIC_MODEL', 'src/model.rs'], ['ANTHROPIC_BASE_URL', 'src/model.rs']]) {
    assert(readme().includes(named) && readFileSync(join(STARTER, file), 'utf8').includes(named), named);
  }
  // Each file that the README's table names is there, and each source file is in the table.
  const named = [...readme().matchAll(/`((?:src|admin)\/[\w./]+\.\w+)`/g)].map(([, file]) => file);
  for (const file of named) assert(existsSync(join(STARTER, file)), file);
  for (const file of ['src/agent.rs', 'src/main.rs', 'src/model.rs', 'admin/src/app.tsx', 'admin/src/assistant.ts', 'admin/src/app.css', 'admin/build.ts']) assert(named.includes(file), file);
  assert(readme().split('\n').length <= 90, 'the README fits on two screens');

  // What a person has to read beside the agent: the server, the page, its look and its build.
  const lines = (root, files) => files.reduce((sum, file) => sum + readFileSync(join(root, file), 'utf8').split('\n').length - 1, 0);
  const minimal = join(ROOT, 'packages/create-app/templates/minimal');
  const beside = ['src/main.rs', 'admin/build.ts', 'admin/src/app.tsx', 'admin/src/assistant.ts', 'admin/src/app.css'];
  const theirs = ['src/main.rs', 'admin/build.ts', 'admin/src/home/app.tsx', 'admin/src/about/app.tsx', 'admin/src/styles/app.css'];
  assert.deepEqual(readdirSync(join(STARTER, 'src')).sort(), ['agent.rs', 'main.rs', 'model.rs']);
  assert.deepEqual(readdirSync(join(STARTER, 'admin/src')).sort(), ['app.css', 'app.tsx', 'assistant.ts']);
  assert(beside.length <= theirs.length);
  assert(lines(STARTER, beside) < lines(minimal, theirs), `${lines(STARTER, beside)} lines, and minimal has ${lines(minimal, theirs)}`);
});

/** What the stand-in answers when it is asked for a new screen: the components of one, with a button. */
const drawn = text => JSON.stringify({ components: [
  { id: 'root', component: 'Column', children: ['title', 'round'] },
  { id: 'title', component: 'Text', text },
  { id: 'round', component: 'Button', child: 'round_label', action: { event: { name: 'round_up' } } },
  { id: 'round_label', component: 'Text', text: 'Round up' },
] });
/** And for a change to the screen that is up: the one component that changes. */
const changed = text => JSON.stringify({ components: [{ id: 'title', component: 'Text', text }] });
/** Everything that a request says, each block of its last turn as a line. */
const last = body => body.messages.at(-1).content.map(block => block.text ?? '').join('\n');
/** What this test has said, so that the stand-in can tell a person's sentence from what the kit says of the surface. */
const spoken = new Set();
/** What the person said or pressed last. Each request has the whole history, and after it the kit's words. */
const latest = body => body.messages.at(-1).content.map(block => block.text ?? '').findLast(text => spoken.has(text) || text.startsWith('The person pressed'));

test('with the feature and a key, a model draws the screen: the request is the one of the documentation, and the key is in one header and in nothing that is printed', { timeout: 900_000 }, async () => {
  const withModel = timed('server with the model', () => buildServer(app, NAME, ['model']));
  let tries = 0;
  let refusals = 0;
  // Where a redirect leads. Nothing may arrive there.
  const elsewhere = await startModel({ key: KEY, answer: () => ({ input: changed('from elsewhere') }) });
  after(() => elsewhere.stop());
  model = await startModel({ key: KEY, answer(body) {
    const words = latest(body);
    // A wrong screen first, which the kit sends back with what is wrong: the second answer is right.
    if (/twice/.test(words)) return { input: (tries += 1) === 1 ? changed('first try').replace('"Text"', '"Carousel"') : changed('second try') };
    if (/pressed "round_up"/.test(words)) return { input: changed('Caf\u00e9 for two \u2014 32.00 each') };
    if (/too long/.test(words)) return { input: drawn('cut').slice(0, 80), stopReason: 'max_tokens' };
    if (/window is full/.test(words)) return { input: drawn('cut').slice(0, 80), stopReason: 'model_context_window_exceeded' };
    if (/decline this/.test(words)) return { stopReason: 'refusal' };
    if (/decline late/.test(words)) return { input: changed('declined'), stopReason: 'refusal' };
    if (/overloaded/.test(words)) return { input: changed('half'), failWith: 'error' };
    if (/hang up/.test(words)) return { input: changed('not ended'), failWith: 'closed' };
    if (/busy/.test(words)) return { status: 529, error: 'overloaded_error' };
    if (/tomorrow/.test(words)) return { status: 429, error: 'rate_limit_error', headers: { 'retry-after': '600' } };
    if (/not again/.test(words)) return { status: 429, error: 'rate_limit_error', headers: { 'retry-after': '1', 'x-should-retry': 'false' } };
    if (/wait a moment/.test(words) && (refusals += 1) === 1) return { status: 429, error: 'rate_limit_error', headers: { 'retry-after': '1' } };
    if (/moved/.test(words)) return { status: 307, error: 'moved', headers: { location: `${elsewhere.origin.replace('127.0.0.1', 'localhost')}/v1/messages` } };
    if (/line ends/.test(words)) return { input: changed('with other line ends'), crlf: true };
    if (/wait a moment/.test(words)) return { input: changed('after a moment') };
    if (/^fine \d+$/.test(words)) return { input: changed(words) };
    if (/stop halfway/.test(words)) return { input: changed('half'), failWith: 'silence' };
    return { input: drawn('Caf\u00e9 for two \u2014 31.00 each') };
  } });
  const server = await serve(withModel, { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: model.origin });
  assert.match(server.output(), /^The agent is the model claude-opus-5-6\.$/m);
  const person = await visit(server);
  const { page } = person;
  // A model draws when it is asked: the page starts with the place empty.
  assert.equal(await page.locator('section.a2ui-surface').count(), 0);
  await page.waitForSelector('.talk button:enabled');
  await person.say('Ana and Ben had caf\u00e9, 62 in all');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'Caf\u00e9 for two \u2014 31.00 each');

  const [{ headers, body }] = model.requests;
  assert.equal(headers['x-api-key'], KEY);
  assert.equal(headers['anthropic-version'], '2026-10-21');
  assert.equal(headers['content-type'], 'application/json');
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'stream', 'system', 'tools']);
  assert.deepEqual([body.model, body.stream, body.max_tokens], ['claude-opus-5-6', true, 32_000]);
  assert.match(body.system, /draw_surface/);
  assert.match(body.system, /split a bill/, 'what the application is for is in the system text');
  assert.doesNotMatch(body.system, /Ana and Ben/, 'and no word of a person is');
  const [tool] = body.tools;
  assert.deepEqual([body.tools.length, tool.name, tool.eager_input_streaming, tool.input_schema.type], [1, 'draw_surface', true, 'object']);
  assert.deepEqual(body.messages.map(({ role }) => role), ['user'], 'the turns of one role are one');
  assert.equal(body.messages[0].content[0].text, 'Ana and Ben had caf\u00e9, 62 in all');

  // A press on what the model drew goes to the model, and it changes the screen that is there.
  await person.over();
  await page.getByRole('button', { name: 'Round up' }).click();
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'Caf\u00e9 for two \u2014 32.00 each');
  assert.match(last(model.requests.at(-1).body), /The person pressed "round_up"\./);
  assert.match(last(model.requests.at(-1).body), /31\.00 each/, 'the kit says what is on the surface');

  // A wrong answer is sent back, and the right one is drawn. Nothing of the wrong one was on the page.
  const before = model.requests.length;
  await person.say('draw it twice');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'second try');
  assert.equal(model.requests.length, before + 2);
  assert.match(last(model.requests.at(-1).body), /Carousel/, 'the model is told what was wrong');

  // The stream may end its lines in the other way that the standard has.
  await person.say('other line ends please');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'with other line ends');
  // A refusal that names a short wait is asked once more after it, and the person waits a second.
  const early = model.requests.length;
  await person.say('wait a moment');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'after a moment');
  assert.equal(model.requests.length, early + 2);
  assert.deepEqual(model.requests.at(-1).body, model.requests.at(-2).body);
  await person.over();
  assert.equal(await page.locator('#notice').textContent(), '');

  // Each way an answer can fail leaves the screen as it was, and tells the person. An answer that works takes the sentence away.
  // With each how often the model is asked: a wrong answer may be corrected twice, and nothing else is asked again.
  const failures = { 'this is too long': 3, 'the window is full': 3, 'decline this': 1, 'decline late': 1, 'you are overloaded': 1, 'hang up': 1, 'you are busy': 1, 'come back tomorrow': 1, 'and not again': 1, 'you have moved': 1 };
  for (const [at, [words, calls]] of Object.entries(failures).entries()) {
    const runs = model.requests.length;
    await person.say(words);
    await page.waitForFunction(() => document.querySelector('#notice').textContent.startsWith('The assistant could not finish.'));
    assert.equal(await page.locator('[data-a2ui-id="title"]').textContent(), at ? `fine ${at}` : 'after a moment', words);
    assert.equal(model.requests.length, runs + calls, words);
    // An answer that was cut is told to be shorter. It is not taken for a mistake in the JSON.
    if (calls > 1) assert.match(last(model.requests.at(-1).body), /cut off/, words);
    await person.say(`fine ${at + 1}`);
    await page.waitForFunction(title => document.querySelector('[data-a2ui-id="title"]')?.textContent === title, `fine ${at + 1}`);
    await page.waitForFunction(() => document.querySelector('#notice').textContent === '');
  }
  assert.match(server.output(), /the model's API answered 529[^\n]*overloaded_error/);
  assert.equal(server.output().match(/the model declined to answer/g).length, 2, 'also when the second message_delta says it');
  assert.match(server.output(), /the model's answer ended before it was whole/);
  assert.match(server.output(), /the model's API answered 429[^\n]*rate_limit_error, and asks to wait 600s/);
  // The key and the conversation went to one address.
  assert.match(server.output(), /the model's API answered 307/);
  assert.deepEqual(elsewhere.requests, []);
  assert.match(server.output(), /the model's API stopped the answer: overloaded_error/);
  assert(!server.output().includes(KEY), 'the key is in nothing that the server printed');
  assert(!(await page.content()).includes(KEY));

  // The API takes no text with nothing in it. The page sends none, and a changed one that does harms no later request.
  await page.route('**/agent', route => {
    const sent = route.request().postDataJSON();
    sent.messages.at(-1).content = ' ';
    return route.continue({ postData: JSON.stringify(sent) });
  }, { times: 1 });
  const blank = model.requests.length;
  await person.say('nothing of this arrives');
  await person.say('fine 99');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'fine 99');
  assert.equal(model.requests.length, blank + 2);
  for (const { body } of model.requests.slice(blank)) {
    assert(!JSON.stringify(body).includes('nothing of this arrives'));
    for (const block of body.messages.flatMap(({ content }) => content)) assert.notEqual(block.text?.trim(), '');
  }

  // A person who leaves in the middle of an answer ends the run. What the answer had cost by then is in the log all the same.
  const left = /unfinished, 1200 tokens in, \? out/;
  await person.say('stop halfway');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'half');
  assert.doesNotMatch(server.output(), left, 'the run is still open');
  await person.context.close();
  for (const end = Date.now() + 10_000; !left.test(server.output()) && Date.now() < end;) await sleep(50);
  assert.match(server.output(), left);
  await server.stop();

  // A key that the API does not take: the person is told, and the log has the reason without the key.
  const wrong = await serve(withModel, { ANTHROPIC_API_KEY: 'another-key-that-opens-nothing', ANTHROPIC_BASE_URL: model.origin, ANTHROPIC_MODEL: 'claude-haiku-5-5' });
  assert.match(wrong.output(), /^The agent is the model claude-haiku-5-5\.$/m);
  const refused = await visit(wrong);
  await refused.page.waitForSelector('.talk button:enabled');
  await refused.say('split 40 between 2');
  await refused.page.waitForFunction(() => document.querySelector('#notice').textContent !== '');
  assert.match(wrong.output(), /the model's API answered 401[^\n]*authentication_error/);
  assert(!wrong.output().includes('another-key-that-opens-nothing'));
  // The page gets a fixed sentence, and nothing of what the API said. A digest in the page may have the three digits in it.
  assert.doesNotMatch(await refused.page.content(), /authentication_error|x-api-key|\b401\b/);
  assert.equal(model.requests.at(-1).body.model, 'claude-haiku-5-5');
  await refused.context.close();
  await wrong.stop();
});

test('while the model works the page says so, and an API that falls silent is given up and the person is told', { timeout: 900_000 }, async () => {
  // As it is but for the time: nobody wants to wait a minute twice.
  const file = join(app, 'src/model.rs');
  const source = readFileSync(file, 'utf8');
  const minute = 'const SILENCE: Duration = Duration::from_secs(60);';
  assert.equal(source.split(minute).length, 2);
  writeFileSync(file, source.replace(minute, minute.replace('60', '3')));
  let withModel;
  try { withModel = buildServer(app, NAME, ['model']); } finally { writeFileSync(file, source); }
  const quiet = await startModel({ key: KEY, answer(body) {
    const words = latest(body);
    if (/never answer|pressed "round_up"/.test(words)) return { silent: true };
    return /in the middle/.test(words) ? { input: drawn('half'), failWith: 'silence' } : { input: drawn('whole') };
  } });
  after(() => quiet.stop());
  const server = await serve(withModel, { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: quiet.origin });
  const person = await visit(server);
  const { page } = person;
  await page.waitForSelector('.talk button:enabled');
  assert.equal(await page.locator('#working').textContent(), '');
  for (const [at, words] of ['never answer this', 'stop in the middle'].entries()) {
    await person.say(words);
    await page.waitForFunction(() => document.querySelector('#working').textContent === 'The assistant is working on it.');
    await page.waitForFunction(() => document.querySelector('#notice').textContent.startsWith('The assistant could not finish.'));
    await page.waitForFunction(() => document.querySelector('#working').textContent === '');
    assert.equal(await page.locator('#words').inputValue(), words, 'the words are still there to send again');
    assert.equal(await page.locator('[data-a2ui-surface="answer"]').count(), 0, 'no half of a screen stays');
    assert.equal(quiet.requests.length, at + 1);
  }
  // A press on what the model drew asks the model too. A sentence meanwhile is not sent, and the line stays with the run.
  await person.say('draw it whole');
  await page.waitForFunction(() => document.querySelector('[data-a2ui-id="title"]')?.textContent === 'whole' && document.querySelector('#working').textContent === '');
  await person.over();
  await page.getByRole('button', { name: 'Round up' }).click();
  await page.waitForFunction(() => document.querySelector('#working').textContent === 'The assistant is working on it.');
  await person.say('and one more thing', { meanwhile: true });
  await page.waitForFunction(() => document.querySelector('#notice').textContent.startsWith('The assistant is still answering.') && document.querySelector('#working').textContent === 'The assistant is working on it.');
  await page.waitForFunction(() => document.querySelector('#notice').textContent.startsWith('The assistant could not finish.'));
  await page.waitForFunction(() => document.querySelector('#working').textContent === '');
  assert.equal(await page.locator('[data-a2ui-id="title"]').textContent(), 'whole');
  assert.equal(quiet.requests.length, 4);
  // The log says which it was: an API that has the request and is silent was reached.
  assert.equal(server.output().match(/the model's API fell silent/g)?.length, 3);
  assert.doesNotMatch(server.output(), /was not reached/);
  await person.context.close();
  await server.stop();

  // And one that is not there was not.
  const gone = await startModel({ key: KEY, answer: () => ({ silent: true }) });
  await gone.stop();
  const alone = await serve(withModel, { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: gone.origin });
  const caller = await visit(alone);
  await caller.page.waitForSelector('.talk button:enabled');
  await caller.say('is anybody there');
  await caller.page.waitForFunction(() => document.querySelector('#notice').textContent.startsWith('The assistant could not finish.'));
  assert.match(alone.output(), /the model's API was not reached/);
  assert.doesNotMatch(alone.output(), /fell silent/);
  await caller.context.close();
  await alone.stop();
});

test('without a key the build with the feature says so in one sentence and works by its rules, and the build without it says what to run when a key is set', { timeout: 900_000 }, async () => {
  const withModel = buildServer(app, NAME, ['model']);
  const noKey = await serve(withModel);
  assert.equal(noKey.output().split('\n').filter(line => /ANTHROPIC/.test(line)).join('\n'), 'ANTHROPIC_API_KEY is not set: the agent works by its rules.');
  const person = await visit(noKey, { scripts: false });
  assert.equal(await person.each().textContent(), '24.15 each');
  await person.context.close();
  await noKey.stop();

  const noFeature = await serve(rules, { ANTHROPIC_API_KEY: KEY });
  assert.match(noFeature.output(), /^ANTHROPIC_API_KEY is set, and this build has no model: run `cargo run --features model`\.$/m);
  assert(!noFeature.output().includes(KEY));
  await noFeature.stop();
  // Nothing of an HTTPS client is in a build without the feature.
  const tree = run('cargo', ['tree', '--prefix', 'none', '--edges', 'normal'], app);
  assert.doesNotMatch(tree, /^(reqwest|rustls) /m);
  assert.match(run('cargo', ['tree', '--prefix', 'none', '--edges', 'normal', '--features', 'model'], app), /^reqwest /m);
});

// The last test: it leaves a build for development in the folder of the application.
test('npm run dev builds the inspector in, and its button shows what the agent sent', { timeout: 900_000 }, async () => {
  assert.match(readme(), /run `npm run dev` in `admin`[^.]*press \*\*Inspector\*\*/s);
  // In a group of its own: npm starts the build as a child, and both have to end.
  const watch = spawn('npm', ['run', 'dev'], { cwd: join(app, 'admin'), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let printed = '';
    await new Promise((resolve, reject) => {
      for (const stream of [watch.stdout, watch.stderr]) stream.setEncoding('utf8').on('data', text => { printed += text; if (/watching for changes/.test(printed)) resolve(); });
      watch.once('exit', () => reject(new Error(`the build ended: ${printed}`)));
      setTimeout(() => reject(new Error(`the build did not finish: ${printed}`)), 120_000).unref();
    });
    assert.doesNotMatch(printed, /BUILD-\d+|\bwarning\b|\bOVER\b|\berror:/i, 'nothing in it looks like a fault');
    const server = await serve(rules);
    const person = await visit(server);
    await person.page.waitForSelector('.talk button:enabled');
    // What the server drew is there for the panel before anything is said.
    await person.page.getByRole('button', { name: 'Inspector' }).click();
    await person.page.getByRole('tab', { name: 'Surfaces' }).click();
    await person.page.getByText(/^[1-9]\d* components, 0 not on the page/).waitFor();
    await person.page.getByRole('tab', { name: 'Runs' }).click();
    await person.page.getByRole('button', { name: 'Close' }).click();
    await person.say('94 for 3 with 20% tip');
    await person.page.waitForFunction(() => document.querySelectorAll('#said li').length === 2);
    await person.page.getByRole('button', { name: 'Inspector' }).click();
    // The run that the panel kept: how it ended, and what it did to the components on the page.
    await person.page.getByText('FINISHED').first().waitFor();
    assert.match(await person.page.locator('dt:text-is("Changed in place") + dd').first().textContent(), /^[1-9]/);
    assert.equal(await person.each().textContent(), '37.60 each');
    assert.deepEqual(person.problems, []);
    await person.context.close();
    await server.stop();
  } finally {
    process.kill(-watch.pid);
  }
});

