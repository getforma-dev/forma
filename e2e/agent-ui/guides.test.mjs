// The commands and the changes of the guides in docs/agent-ui, done as a newcomer does them. For 'quickstart.md':
// its commands in an empty folder outside of the repository, then its five changes in their order, each as the diff
// that the guide shows, and after each what the guide says that one sees. Then a model in place of the rules, which
// here is a stand-in on this machine: nothing calls a real one.
//
// A block of the guide is run as it stands there. Only the clone is not made: the tree under test stands in for it,
// as the link `forma` in that folder. `scripts/agent-ui-guides.mjs` has how a guide is read.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { expect } from '@playwright/test';
import { blocksOf, changed as withChange, fileOf, guide, headingsOf, scriptsOf } from '../../scripts/agent-ui-guides.mjs';
import { OF_A_DEBUG_BUILD, startBrowser } from './engine.mjs';
import { startModel } from './model-server.mjs';
import { ROOT, targetDir } from './starter.mjs';

const QUICKSTART = guide('quickstart.md');
const blocks = blocksOf(QUICKSTART);
const commands = blocks.filter(({ language }) => language === 'bash');
const changes = blocks.filter(({ language }) => language === 'diff');
/** Only against a command that hangs: a first build of the server compiles everything under it. */
const LIMIT_MS = 15 * 60_000;
/** The files of the application that a person edits. */
const SOURCES = ['src/agent.rs', 'src/main.rs', 'src/model.rs', 'admin/src/app.tsx', 'admin/src/assistant.ts', 'admin/src/app.css', 'admin/build.ts'];

let outside;
let app;
let browser;
let server;
const seconds = {};
const timed = async (what, work) => { const start = Date.now(); const result = await work(); seconds[what] = Math.round((Date.now() - start) / 1000); return result; };
/** A guide as it is read, for a test that looks for its sentences: a code without the address where it is explained. */
const read = name => guide(name).replaceAll(/\[(`[^`\n]+`)\]\(troubleshooting\.md#[^)]+\)/g, '$1');
/** The guide says it, so a test may look for it. */
const flat = text => text.replaceAll(/\s+/g, ' ');
const says = words => { assert(flat(QUICKSTART).includes(flat(words)), `the quickstart says: ${words}`); return words; };

/** The environment of a person: no key of whoever runs the tests, and the build folder of this lane. */
function environment(more = {}) {
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_BASE_URL: _url, ANTHROPIC_MODEL: _model, ...own } = process.env;
  // What a program prints is compared, so it prints no colours, as CI asks for.
  return { ...own, CARGO_TARGET_DIR: targetDir(), CARGO_TERM_COLOR: 'never', FORMA_PORT: '0', ...more };
}

/** Runs lines of a block in a shell, as they stand in the guide, and gives what they printed on both streams. */
function shell(lines, cwd, { fails = false } = {}) {
  try {
    const printed = execFileSync('sh', ['-ec', `(${lines}) 2>&1`], { cwd, env: environment(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: LIMIT_MS });
    assert(!fails, `this was to fail: ${lines}`);
    return printed;
  } catch (error) {
    if (fails && typeof error.stdout === 'string') return error.stdout;
    throw new Error(`${lines}: ${error.stdout ?? error.message}`);
  }
}

const running = new Set();
/** Starts a line that does not end, such as `cargo run`, and waits until the server says where it listens. */
async function start(line, cwd, env = {}) {
  // In a group of its own: Cargo starts the server as a child, and both have to end.
  const child = spawn('sh', ['-c', line], { cwd, env: environment(env), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let printed = '';
  const exited = once(child, 'exit').catch(() => undefined);
  const stop = async () => {
    running.delete(stop);
    try { process.kill(-child.pid); } catch { /* it has ended */ }
    await exited;
  };
  running.add(stop);
  const listening = new Promise((resolve, reject) => {
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => {
      printed += text;
      const [, origin] = /^FORMA_LISTENING (http:\/\/127\.0\.0\.1:\d+)$/m.exec(printed) ?? [];
      if (origin) resolve(origin);
    });
    child.once('exit', () => reject(new Error(`${line} ended before the server listened: ${printed}`)));
    setTimeout(() => reject(new Error(`${line} did not listen in time: ${printed}`)), LIMIT_MS).unref();
  });
  try {
    return { origin: await listening, output: () => printed, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** A person at the page. What the page reports as wrong is in `problems`. */
async function visit(origin, options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !OF_A_DEBUG_BUILD.test(message.text())) problems.push(message.text()); });
  const response = await page.goto(origin);
  await page.waitForSelector('.talk button:enabled');
  const text = selector => page.locator(selector).textContent();
  /** Says a sentence, and waits for the answer to end: a page sends nothing until then. */
  const say = async words => {
    const had = await page.locator('#said li').count();
    await page.locator('#words').fill(words);
    await page.keyboard.press('Enter');
    await page.waitForFunction(count => document.querySelectorAll('#said li').length > count && document.querySelector('#working').textContent === '' && document.querySelector('#words').value === '', had);
  };
  const said = () => page.locator('#said li').allTextContents();
  const shows = (id, words) => page.waitForFunction(([id, words]) => document.querySelector(`[data-a2ui-id="${id}"]`)?.textContent === words, [id, words]);
  return { page, context, response, problems, text, say, said, shows };
}

/** The diff of a block: the lines that go, and the lines that stand there then. */
function edit({ code, line }) {
  const lines = code.split('\n').filter(Boolean);
  for (const one of lines) assert.match(one, /^[-+]/, `line ${line}: a diff of the guide has lines that go and lines that come, and no others`);
  const take = sign => lines.filter(one => one.startsWith(sign)).map(one => `${one.slice(1)}\n`).join('');
  return { from: take('-'), to: take('+') };
}

/** Makes the change of a block in the one file that has its lines, and says which file that is. */
function change(block) {
  const { from, to } = edit(block);
  const files = SOURCES.filter(file => readFileSync(join(app, file), 'utf8').split(from).length === 2);
  assert.equal(files.length, 1, `line ${block.line}: the lines that go are in one file of the starter, once: ${files}`);
  // The sentences of the change, since its heading, say where to look.
  const section = QUICKSTART.split('\n').slice(0, block.line - 1).join('\n').split('\n### ').at(-1);
  assert(section.includes(`\`${files[0]}\``), `line ${block.line}: the guide names ${files[0]} before it shows the change`);
  const path = join(app, files[0]);
  writeFileSync(path, readFileSync(path, 'utf8').replace(from, to));
  return files[0];
}

/** Stops the server, builds what the guide says has to be built after an edit of this file, and starts it again. */
async function again(file) {
  await server.stop();
  if (file.startsWith('admin/')) shell(says('npm run build'), join(app, 'admin'));
  server = await start(says('cargo run'), app);
  return visit(server.origin);
}

before(async () => {
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'forma-guides-')));
  assert(!outside.startsWith(realpathSync(ROOT)), 'the folder is outside of the repository');
  assert.deepEqual(readdirSync(outside), [], 'and empty');
  browser = await startBrowser();
});
after(async () => {
  await browser?.close();
  await Promise.all([...running].map(stop => stop()));
  if (outside) rmSync(outside, { recursive: true, force: true });
  // For the log of a run: where the time of this check goes, in seconds, and the one size that the guide names.
  console.log(`guides: ${Object.entries(seconds).map(([what, took]) => `${what} ${took}`).join(', ')}`);
});

test('the commands of the quickstart, in an empty folder outside of the repository, end in the page that it describes', { timeout: 1_800_000 }, async () => {
  assert.equal(commands.length, 6, 'the clone, the starter, the archives and the crates for an application of your own, the first run, and the model');
  const [clone, take, , , run] = commands;

  // The clone is not run: this tree stands in for what it makes. Its lines are held to the tree. The archives for an
  // application of your own are packed by scripts/agent-ui-guides.test.mjs, and its crates are added by the test below.
  assert.deepEqual(commands.map(({ attributes }) => Object.keys(attributes)), [['not-run'], [], ['not-run'], [], [], []]);
  const [first, ...rest] = clone.code.trim().split('\n');
  const { repository } = JSON.parse(readFileSync(join(ROOT, 'packages/a2ui/package.json'), 'utf8'));
  assert.equal(first, `git clone ${repository.url.replace(/^git\+/, '')}`);
  assert.deepEqual(rest, ['cd forma', 'npm ci --ignore-scripts', 'npm run build', 'cd ..']);
  const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.match(root.scripts.build, /packages\/a2ui/);
  assert(existsSync(join(ROOT, 'package-lock.json')));
  symlinkSync(ROOT, join(outside, 'forma'));

  // What a person needs is what the files ask for.
  const manifest = join(ROOT, 'packages/create-app/unreleased/agent-surface');
  says(`Rust ${/^rust-version = "([\d.]+)"$/m.exec(readFileSync(join(manifest, 'Cargo.toml'), 'utf8'))[1]} or later`);
  // Until the first release a person builds in the repository, so its Node is the one to have. The list says it.
  const [, least, major, next] = /^>=((\d+)\.\d+)\.0 <(\d+)$/.exec(root.engines.node);
  assert.equal(Number(next), Number(major) + 1);
  const needs = QUICKSTART.split('## What you need')[1].split('\n## ')[0];
  assert.deepEqual([...needs.matchAll(/^- Node (.+?), with npm\./gm)].map(([, version]) => version), [`${least} or a later ${major}`]);
  says(`With the first release this section becomes one command of \`create-app\`, \`archives\` goes, and Node ${/\d+/.exec(JSON.parse(readFileSync(join(manifest, 'admin/package.json'), 'utf8')).engines.node)[0]} or later is enough.`);

  // The starter: the block as it stands. Its last line goes into the application, and so do the blocks after it.
  const [, name] = /take-starter\.mjs ([\w-]+)\ncd \1\n$/.exec(take.code) ?? [];
  assert(name, 'the block takes the starter and goes into it');
  await timed('starter', () => shell(take.code, outside));
  app = join(outside, name);
  assert.deepEqual(readdirSync(outside).sort(), [says('archives'), 'forma', name].sort(), 'the two folders that the guide names, beside the clone');
  // A second time it refuses, and so it does for a name that Cargo would not take, and inside of the clone.
  assert.match(shell(take.code, outside, { fails: true }), new RegExp(`There is a folder ${name} here already`));
  const command = take.code.split('\n')[0];
  assert.match(shell(command.replace(name, '9-lives'), outside, { fails: true }), /cargo refuses a package name that starts with a digit/);
  assert.match(shell(command.replace('forma/', './').replace(name, 'inside'), join(outside, 'forma'), { fails: true }), /inside the repository/);
  assert.deepEqual(readdirSync(outside).sort(), ['archives', 'forma', name].sort(), 'and nothing is left of either');
  assert(!existsSync(join(ROOT, 'inside')) && !existsSync(join(ROOT, 'archives')));

  // Every file of the table is there.
  const table = QUICKSTART.split('## Where things are')[1].split('\n## ')[0];
  const files = [...table.matchAll(/^\| `([\w./]+)` \|/gm)].map(([, file]) => file);
  assert(files.length >= 6);
  for (const file of files) assert(existsSync(join(app, file)), file);

  // The first run: the lines before the last one end, and the last one is the server.
  const lines = run.code.trim().split('\n');
  assert.equal(lines.at(-1), 'cargo run');
  const built = await timed('page', () => shell(lines.slice(0, -1).join('\n'), app));
  assert.match(built, /Manifest written/);
  server = await timed('first run of the server', () => start(lines.at(-1), app));

  const person = await visit(server.origin);
  const { page } = person;
  assert.equal(await person.text('h1'), 'Split the bill');
  says('Under the heading **Split the bill**');
  says('label **Assistant**');
  assert.equal(await person.text('.a2ui-surface-label'), 'Assistant');
  // The picture of the screen, line by line: two texts, three fields with what stands in them, and the button.
  const picture = blocks.find(({ language, before }) => language === 'text' && before.includes('http://127.0.0.1:3000')).code.trim().split('\n');
  assert.equal(picture.length, 6);
  assert.deepEqual([await person.text('[data-a2ui-id="each"]'), await person.text('[data-a2ui-id="sum"]')], picture.slice(0, 2));
  for (const row of picture.slice(2, 5)) {
    const [, label, value] = /^(.+?) {2,}(\S+)$/.exec(row);
    assert.equal(Number(await page.getByLabel(label, { exact: true }).inputValue()), Number(value), label);
  }
  assert.equal(await page.getByLabel('The bill').inputValue(), '84.00');
  const [, button] = /^\[ (.+) \]$/.exec(picture[5]);
  assert.equal(await page.getByRole('button', { name: button }).count(), 1);

  // The three things to try.
  says('Change **The bill** to `120` and press **Split it**');
  await page.getByLabel('The bill').fill('120');
  await page.getByRole('button', { name: 'Split it' }).click();
  await person.shows('each', says('34.50 each'));
  await page.waitForFunction(() => document.querySelector('[data-forma-working]') === null);
  await person.say(says('94 for 3 with 20% tip'));
  await person.shows('each', says('37.60 each'));
  assert.deepEqual(await person.said(), ['94 for 3 with 20% tip', says('112.80 with the tip, between 3: 37.60 each.')]);
  const loaded = await page.reload();
  says('The bill is still 94.00');
  assert.match(await loaded.text(), />37\.60 each</, 'the screen is in the HTML that the server sends');
  assert.equal(await page.getByLabel('The bill').inputValue(), '94.00');
  assert.match(server.output(), /^FORMA_LISTENING http:\/\/127\.0\.0\.1:\d+$/m, 'the server listens on this machine alone');
  says('`FORMA_PORT` picks another port');
  assert.deepEqual(person.problems, []);
  await person.context.close();

  // What the index says that a page costs is what this build measured, within a fortieth: write the date when it moves.
  const index = guide('README.md');
  const cost = index.split('## What it costs a page')[1].split('\n## ')[0];
  const [route] = JSON.parse(readFileSync(join(app, 'admin/dist/size-report.json'), 'utf8')).routes;
  const css = readdirSync(join(app, 'admin/dist')).filter(file => /^app\..*\.css\.gz$/.test(file));
  const measured = { 'The two agent UI packages': route.agentUi.gzip, '`@getforma/core`': route.forma.gzip, 'All script of the page': route.javascript.gzip, 'The stylesheet': statSync(join(app, 'admin/dist', css[0])).size };
  assert.match(cost, /by its own build, on \d{4}-\d\d-\d\d\./);
  for (const [row, bytes] of Object.entries(measured)) {
    const [, written] = new RegExp(`^\\| ${row}[^|]*\\| ([\\d,]+) \\|$`, 'm').exec(cost) ?? [];
    assert(written, `the index has the row "${row}"`);
    const stands = Number(written.replaceAll(',', ''));
    assert(Math.abs(stands - bytes) <= bytes / 40, `${row}: the index says ${stands}, and this build has ${bytes}`);
  }
});

test('the lines of the quickstart that add the crates to an application of your own: the server of the starter builds with them, from the clone and without its patch file', { timeout: 1_800_000 }, async () => {
  assert(app, 'the first test has taken the starter, and linked the clone');
  const { code } = commands[3];
  const lines = code.trim().split('\n');
  // An application beside the clone: what the starter is, without the four crates in its manifest and without the
  // file that points them at the archives. The page is the one that the first test built.
  const [, application] = /^mkdir -p ([\w-]+)\/vendor$/m.exec(commands[2].code);
  const own = join(outside, application);
  const manifest = readFileSync(join(app, 'Cargo.toml'), 'utf8');
  const named = [...manifest.matchAll(/^(forma-[\w-]+) = (.+)$/gm)].map(([, crate, as]) => [crate, [...(/features = \[([^\]]*)\]/.exec(as)?.[1] ?? '').matchAll(/"([\w-]+)"/g)].map(([, feature]) => feature)]);
  assert.equal(named.length, 4);
  try {
    mkdirSync(own);
    // The feature for a model names one of them, and is not built here. Under its own name, so that its binary is
    // not the one that the tests around this one run.
    const [, starter] = /^name = "([\w-]+)"$/m.exec(manifest);
    writeFileSync(join(own, 'Cargo.toml'), manifest.replaceAll(/^forma-[\w-]+ = .+\n/gm, '').replace(', "forma-a2ui/agent"', '').replace(`name = "${starter}"`, `name = "${application}"`));
    for (const part of ['Cargo.lock', 'src', 'admin/dist']) cpSync(join(app, part), join(own, part), { recursive: true });
    assert(!existsSync(join(own, '.cargo')));
    // Before the lines the server does not build: it names crates that its manifest does not have.
    assert.match(shell('cargo build', own, { fails: true }), /forma_a2ui|forma_server/);
    shell(code, own);
    // Each line adds one crate of the clone by its path, with the features that the starter names for it.
    const added = readFileSync(join(own, 'Cargo.toml'), 'utf8');
    assert.deepEqual(lines.map(line => /^cargo add --path \.\.\/forma\/crates\/([\w-]+)(?: --features ([\w,-]+))?$/.exec(line)?.slice(1)).map(([crate, features]) => [crate, features?.split(',') ?? []]).sort(), named.sort());
    for (const [crate] of named) assert.match(added, new RegExp(`^${crate} = \\{ .*path = "\\.\\./forma/crates/${crate}"`, 'm'), crate);
    const built = await timed('an application of your own', () => shell('cargo build', own));
    assert.match(built, /Compiling forma-a2ui v[\d.]+ \((?!.*\/archives\/).*\/forma\/crates\/forma-a2ui\)/, 'the crate of the clone, and not the one of the archives');
    assert.match(built, /Finished/);
    says('its `.cargo/config.toml` points each crate at `archives/crates`');
    assert.match(readFileSync(join(app, '.cargo/config.toml'), 'utf8'), /^\[patch\.crates-io\]\n(forma-[\w-]+ = \{ path = ".*\/archives\/crates\/forma-[\w-]+" \}\n)+$/);
    says('its `Cargo.toml` has the versions of the first release');
    for (const [crate] of named) assert.match(manifest, new RegExp(`^${crate} = (\\{ version = )?"=[\\d.]+"`, 'm'), crate);
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
});

test('the five changes of the quickstart, in its order and each as its own edit, show what the guide says', { timeout: 1_800_000 }, async () => {
  assert(server, 'the test above has started the application');
  // Five changes, numbered, each with one diff under its heading.
  const titles = headingsOf(QUICKSTART).filter(({ depth, words }) => depth === 3 && /^\d\. /.test(words));
  assert.deepEqual(titles.map(({ words }) => words), ['1. The agent\'s name', '2. A word on the screen', '3. One more component', '4. A colour', '5. A rule of your own']);
  assert.equal(changes.length, 5);
  for (const [at, { line }] of changes.entries()) assert(line > titles[at].line && line < (titles[at + 1]?.line ?? Infinity), `the change ${at + 1} stands under its heading`);
  says('After an edit in `src`, stop the server and start it again with `cargo run`.');
  says('After an edit in `admin`, run `npm run build` there first');

  // 1. The agent's name.
  assert.equal(change(changes[0]), 'src/main.rs');
  let person = await timed('server after an edit', () => again('src/main.rs'));
  says('The frame around the agent\'s screen now says **Bill**');
  assert.equal(await person.text('.a2ui-surface-label'), 'Bill');
  await person.context.close();

  // 2. A word on the screen.
  assert.equal(change(changes[1]), 'src/agent.rs');
  person = await again('src/agent.rs');
  says('The button now says **Share it**');
  assert.deepEqual(await person.page.locator('section.a2ui-surface button').allTextContents(), ['Share it']);
  await person.context.close();

  // 3. One more component, where the list of `root` puts it.
  assert.equal(change(changes[2]), 'src/agent.rs');
  person = await again('src/agent.rs');
  says('`Rounded up to a cent.` now stands under `24.15 each`');
  const order = await person.page.locator('section.a2ui-surface [data-a2ui-id]').evaluateAll(parts => parts.map(part => part.getAttribute('data-a2ui-id')));
  assert.deepEqual(order.slice(order.indexOf('each'), order.indexOf('sum') + 1), ['each', 'hint', 'sum']);
  assert.deepEqual([await person.text('[data-a2ui-id="each"]'), await person.text('[data-a2ui-id="hint"]')], ['24.15 each', 'Rounded up to a cent.']);
  await person.context.close();
  // And a setting that the component does not have stops the build, with the words of the guide.
  says('`Text::new().colour("red")` stops the build, because there is no method named `colour`');
  const agent = join(app, 'src/agent.rs');
  const source = readFileSync(agent, 'utf8');
  const hint = 'Text::new().text("Rounded up to a cent.")';
  assert.equal(source.split(hint).length, 2);
  writeFileSync(agent, source.replace(hint, 'Text::new().colour("red")'));
  try {
    assert.match(shell('cargo build', app, { fails: true }), /no method named `colour` found/);
  } finally {
    writeFileSync(agent, source);
  }

  // 4. A colour, for a light page and for a dark one.
  assert.equal(change(changes[3]), 'admin/src/app.css');
  person = await again('admin/src/app.css');
  says('The button is now plum on a light page and pink on a dark one');
  for (const [colorScheme, colour] of [['light', 'rgb(122, 31, 92)'], ['dark', 'rgb(240, 168, 216)']]) {
    await person.page.emulateMedia({ colorScheme });
    assert.equal(await person.page.getByRole('button', { name: 'Share it' }).evaluate(button => getComputedStyle(button).backgroundColor), colour, colorScheme);
  }

  // 5. A rule of your own. First the sentence as the rules read it before the change, on the server of the fourth.
  says('First say `60 by 4` to the agent as it is');
  await person.say('60 by 4');
  assert.equal((await person.said()).at(-1), says('4.60 with the tip, between 4: 1.15 each.'));
  assert.deepEqual(person.problems, []);
  await person.context.close();
  assert.equal(change(changes[4]), 'src/agent.rs');
  person = await again('src/agent.rs');
  await person.say('60 by 4');
  await person.shows('each', says('17.25 each'));
  assert.equal((await person.said()).at(-1), says('69.00 with the tip, between 4: 17.25 each.'));
  assert.deepEqual(person.problems, []);
  await person.context.close();

  // All five are in the files, which are still as `cargo fmt` leaves them.
  shell('cargo fmt --check', app);
  for (const block of changes) {
    const { to } = edit(block);
    assert(SOURCES.some(file => readFileSync(join(app, file), 'utf8').includes(to)), to);
  }
  await server.stop();
});

test('the inspector of the quickstart: a build that keeps running, a server beside it, and the way back', { timeout: 900_000 }, async () => {
  assert(app, 'the first test has taken the starter');
  const admin = join(app, 'admin');
  const scripts = () => readdirSync(join(admin, 'dist')).filter(file => file.endsWith('.js')).reduce((sum, file) => sum + statSync(join(admin, 'dist', file)).size, 0);
  const small = scripts();
  const buttons = async () => {
    server = await start('cargo run', app);
    const person = await visit(server.origin);
    const count = await person.page.getByRole('button', { name: 'Inspector' }).count();
    await person.context.close();
    await server.stop();
    return count;
  };
  says('leave it there and start the server in a second terminal');
  // In a group of its own: npm starts the build as a child, and both have to end.
  const watch = spawn('npm', ['run', 'dev'], { cwd: admin, env: environment(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = once(watch, 'exit');
  const stop = async () => { running.delete(stop); try { process.kill(-watch.pid, 'SIGINT'); } catch { /* it has ended */ } await ended; };
  running.add(stop);
  await new Promise((resolve, reject) => {
    let printed = '';
    for (const stream of [watch.stdout, watch.stderr]) stream.setEncoding('utf8').on('data', text => { printed += text; if (/watching for changes/.test(printed)) resolve(); });
    watch.once('exit', () => reject(new Error(`the build ended: ${printed}`)));
    setTimeout(() => reject(new Error(`the build did not finish: ${printed}`)), 300_000).unref();
  });
  assert.equal(await buttons(), 1);
  assert.equal(watch.exitCode, null, 'it keeps running beside the server');
  says('stop `npm run dev` with Ctrl-C and run `npm run build`');
  await stop();
  says('the build for development, which is several times as large');
  assert(scripts() > 3 * small, `${scripts()} bytes of script, and ${small} without the inspector`);
  shell('npm run build', admin);
  assert.equal(await buttons(), 0);
  assert.equal(scripts(), small);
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
/** Everything that the last turn of a request says, each block as a line. */
const last = body => body.messages.at(-1).content.map(block => block.text ?? '').join('\n');

test('the model of the quickstart: the command as it stands, what is sent with it and what never is', { timeout: 1_800_000 }, async () => {
  assert(app, 'the first test has taken the starter');
  const { code } = commands.at(-1);
  const [, key, command] = /^ANTHROPIC_API_KEY=(\S+) (cargo run --features model)\n$/.exec(code) ?? [];
  assert(command, 'the block is the key and the command');
  const sentence = says('Ana had no wine, so she pays 12 less');
  let isWrong = false;
  const model = await startModel({ key, answer(body) {
    if (isWrong) return { input: JSON.stringify({ components: [{ id: 'root', component: 'Carousel' }] }) };
    if (/is the API there/.test(last(body))) return { status: 529, error: 'overloaded_error' };
    return { input: /pressed "round_up"/.test(last(body)) ? changed('Ana pays 19.00') : drawn('Ana pays 18.50') };
  } });
  after(() => model.stop());
  const withModel = await timed('server with the model', () => start(code.trim(), app, { ANTHROPIC_BASE_URL: model.origin }));
  const [, name] = /^The agent is the model (\S+)\.$/m.exec(withModel.output());
  says(`The model is \`${name}\`.`);

  const person = await visit(withModel.origin);
  const { page } = person;
  says('The page then starts without a screen');
  assert.equal(await page.locator('section.a2ui-surface').count(), 0);
  await person.say(sentence);
  await person.shows('title', 'Ana pays 18.50');

  // What is sent: the key in one header, what the application is for, and what the person said.
  const [{ headers, body }] = model.requests;
  assert.equal(headers['x-api-key'], key);
  const [, about] = /pub const ABOUT: &str = "([^"]+)";/.exec(readFileSync(join(app, 'src/agent.rs'), 'utf8'));
  assert(body.system.includes(about), 'the sentence ABOUT is in the system text');
  assert(!body.system.includes(sentence), 'and no word of a person is');
  assert.deepEqual(body.messages.map(({ role }) => role), ['user']);
  assert.equal(body.messages[0].content[0].text, sentence);
  assert(!JSON.stringify(body).includes(key), 'the key is in the header and nowhere in the request');
  // A press goes to the model too, as the sentence of the guide, with what is on the screen.
  await page.waitForFunction(() => document.querySelector('#working').textContent === '');
  await page.getByRole('button', { name: 'Round up' }).click();
  await person.shows('title', 'Ana pays 19.00');
  assert(last(model.requests.at(-1).body).includes(says('The person pressed "round_up".')));
  assert.match(last(model.requests.at(-1).body), /Ana pays 18\.50/, 'what is on the screen now');

  // When the API does not answer, the person reads the sentence of the guide, and the reason is in the log alone.
  await page.waitForFunction(() => document.querySelector('#working').textContent === '');
  await page.locator('#words').fill('is the API there');
  await page.keyboard.press('Enter');
  const [, told] = /the person reads `(The assistant could not finish\.[^`]+)`/.exec(flat(QUICKSTART));
  await page.waitForFunction(told => document.querySelector('#notice').firstChild?.nodeValue === told, told);
  assert.match(withModel.output(), /the model's API answered 529[^\n]*overloaded_error/);
  assert.doesNotMatch(await page.content(), /overloaded_error/);

  // What it costs: a sentence is one request, and up to three when what the model draws is wrong each time.
  for (const [name, text] of [['quickstart.md', QUICKSTART], ['README.md', guide('README.md')]]) {
    assert.match(flat(text), /each (sentence|press) and each (sentence|press) is at least one request to (the model|it), and up to three when what it draws has to be corrected\./i, name);
  }
  const had = model.requests.length;
  isWrong = true;
  await page.locator('#words').fill('draw what is not in the catalog');
  await page.keyboard.press('Enter');
  await expect.poll(() => model.requests.length - had, { timeout: 30_000 }).toBe(3);
  await page.waitForFunction(() => document.querySelector('#working').textContent === '');
  assert.equal(model.requests.length - had, 3, 'and no fourth');
  assert.equal(await page.locator('[data-a2ui-id="title"]').textContent(), 'Ana pays 19.00', 'and none of the three reached the page');
  // The key is in nothing that the server printed and in nothing that the page got.
  assert(!withModel.output().includes(key) && !(await page.content()).includes(key));
  assert.deepEqual(person.problems.filter(problem => !/529|Failed to load resource/.test(problem)), []);
  await person.context.close();
  await withModel.stop();

  // How much a request carries before anybody has said a word, within a tenth of what the guide says.
  const [, written] = /about ([\d,]+) bytes before anybody has\s+said a word/.exec(QUICKSTART);
  const carried = Buffer.byteLength(JSON.stringify(body)) - Buffer.byteLength(sentence);
  seconds['bytes of a request to the model before a word is said'] = carried;
  assert(Math.abs(Number(written.replaceAll(',', '')) - carried) <= carried / 10, `the guide says about ${written} bytes, and the request has ${carried}`);
});

/** The examples of the guides that are no starter: the files that a guide shows, as an application has them. */
const EXAMPLES = join(ROOT, 'e2e/agent-ui/guides');
/** The changes of a guide, each with the file that the paragraph before it names. */
const changesOf = name => blocksOf(guide(name)).filter(({ language }) => language === 'diff').map(block => ({ block, file: fileOf(block) }));

/** The changes of the guide on components to the two files of its catalog. The others are to the files of the starter. */
const ofCatalog = changes => changes.filter(({ file }) => file?.startsWith('admin/src/catalogs/club/'));

test("the component of 'components.md', built up as the guide builds it: each step is a catalog that the build takes, the last one is the example, and a server draws it", { timeout: 600_000 }, async () => {
  const text = read('components.md');
  const club = 'src/catalogs/club/';
  const { writeCatalog } = await import('@getforma/a2ui/build');
  const { build } = await import('@getforma/build');
  const { dumpFmir } = await import('@getforma/compiler');
  // In the repository, so that the files find what an application installs. It goes when the test ends.
  const folder = mkdtempSync(join(EXAMPLES, '.steps-'));
  after(() => rmSync(folder, { recursive: true, force: true }));
  const files = new Map([...scriptsOf(text)].filter(([name]) => name.startsWith(club)));
  assert.deepEqual([...files.keys()], [`${club}catalog.ts`, `${club}Goal.tsx`]);
  let steps = 0;
  /** Writes the two files as they stand, and has the build write what it writes beside them. */
  const declare = async () => {
    for (const [name, code] of files) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), code);
    }
    const { default: declared } = await import(`${pathToFileURL(join(folder, club, 'catalog.ts')).href}?step=${steps += 1}`);
    writeCatalog(declared, join(folder, club));
    return readFileSync(join(folder, club, 'generated/instructions.md'), 'utf8');
  };
  const settings = told => [...told.split('\nGoal {\n')[1].split('\n}')[0].matchAll(/^ {2}(\w+)\??:/gm)].map(([, name]) => name);

  // The smallest that works: two files, and the build takes them.
  assert.deepEqual(settings(await declare()), ['label', 'raised', 'target']);
  // Then each change, in the order of the guide. A change of the declaration waits for that of the view.
  const own = ofCatalog(changesOf('components.md'));
  assert.deepEqual(own.map(({ file }) => file.replace(`admin/${club}`, '')), ['catalog.ts', 'Goal.tsx', 'catalog.ts', 'Goal.tsx', 'catalog.ts', 'Goal.tsx']);
  const grown = [];
  for (const [at, { block, file }] of own.entries()) {
    const name = file.replace(/^admin\//, '');
    files.set(name, withChange(files.get(name), block));
    if (name.endsWith('Goal.tsx')) grown.push(settings(await declare()));
    // The third change declares a value that a function of the view works out. Until the view has it, the build stops, and says where.
    else if (at === 2) await assert.rejects(declare(), /catalog\.ts:\d+:\d+: Goal: Goal\.tsx does not export "derive", which holds the function for "filled"/);
  }
  assert.deepEqual(grown, [['label', 'raised', 'target', 'amount', 'give'], ['label', 'raised', 'target', 'unit', 'amount', 'give', 'note'], ['label', 'raised', 'target', 'unit', 'amount', 'give', 'note', 'gifts']]);
  // What stands there now is the example that the guide links, with what the build wrote.
  const kept = join(EXAMPLES, 'components', club);
  for (const file of ['catalog.ts', 'Goal.tsx', 'generated/catalog.json', 'generated/types.ts', 'generated/page.ts', 'generated/server.json', 'generated/instructions.md']) {
    assert.equal(readFileSync(join(folder, club, file), 'utf8'), readFileSync(join(kept, file), 'utf8'), file);
  }
  assert(text.includes('](../../e2e/agent-ui/guides/components/src/catalogs/club/catalog.ts)'));

  // The changes to the files of the starter apply to them as they are.
  const starter = join(ROOT, 'packages/create-app/unreleased/agent-surface');
  const others = changesOf('components.md').filter(change => !own.some(({ block }) => block.line === change.block.line));
  assert.deepEqual(others.map(({ file }) => file), ['admin/build.ts', 'admin/src/assistant.ts', 'src/main.rs', 'src/agent.rs', 'src/agent.rs', 'src/agent.rs']);
  const [builds, page] = others.map(({ block, file }) => (file.startsWith('admin/') ? withChange(readFileSync(join(starter, file), 'utf8'), block) : ''));
  assert.match(builds, /\n {2}catalogs: \['src\/catalogs\/club\/catalog\.ts'\],\n/);
  assert(page.includes("catalogs: [basicCatalog, club],") && page.includes("import { catalog as club } from './catalogs/club/generated/page';"));
  // The test below makes all of them in an application, and runs it.

  // The build with `ssr`, as that of an application whose list names the file alone: the Basic Catalog comes with it,
  // and the view is compiled for the server. The Rust tests of the guide draw with this view.
  const into = mkdtempSync(join(tmpdir(), 'forma-guide-build-'));
  after(() => rmSync(into, { recursive: true, force: true }));
  const { manifest } = await build({ app: 'club', outputDir: join(into, 'dist'), ssr: true, catalogs: [join(kept, 'catalog.ts')], entryPoints: [], routes: {} });
  const { catalogId } = JSON.parse(readFileSync(join(kept, 'generated/catalog.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.catalogs), [catalogId, 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json']);
  const { views, server } = manifest.catalogs[catalogId];
  assert.deepEqual(Object.keys(views), ['Goal']);
  const committed = join(ROOT, 'crates/forma-a2ui/tests/fixtures/guide-components');
  if (process.env.FORMA_WRITE_FIXTURE === '1') {
    rmSync(committed, { recursive: true, force: true });
    mkdirSync(committed, { recursive: true });
    cpSync(join(into, 'dist', views.Goal), join(committed, views.Goal));
    writeFileSync(join(committed, 'manifest.json'), `${JSON.stringify({ catalogs: { [catalogId]: { views, server } } }, null, 2)}\n`);
  }
  const listed = JSON.parse(readFileSync(join(committed, 'manifest.json'), 'utf8')).catalogs[catalogId];
  const lines = (from, file) => dumpFmir(readFileSync(join(from, file))).split('\n').slice(1);
  assert.deepEqual([listed.server, lines(committed, listed.views.Goal)], [server, lines(join(into, 'dist'), views.Goal)], 'write it again with FORMA_WRITE_FIXTURE=1');
  assert.deepEqual(readdirSync(committed).sort(), [listed.views.Goal, 'manifest.json'].sort());

  // A view that works something out itself is refused by that build, with the code that the guide names.
  const [, computed] = /`(hidden=\{[^`]+\})` stops the build with `BUILD-610`/.exec(text);
  const view = readFileSync(join(folder, club, 'Goal.tsx'), 'utf8');
  assert.equal(view.split('<div class="goal">').length, 2);
  writeFileSync(join(folder, club, 'Goal.tsx'), view.replace('<div class="goal">', `<div class="goal" ${computed}>`));
  await assert.rejects(build({ app: 'club', outputDir: join(into, 'refused'), ssr: true, catalogs: [join(folder, club, 'catalog.ts')], entryPoints: [], routes: {} }), /BUILD-610/);

  // And so is a list in the forms that the guide names, each with its code. The form that builds is the one of the example.
  const [, noFunction, plain, twoFields] = /These stop the build with `BUILD-610`: a list that is no function, as in `createList\((props\.gifts), \.\.\.\)`, a `createList` without the field that tells two rows apart, and `(props\.gifts\.map)\(\.\.\.\)`\. A key that is no field of the row, as in `([^`]+)`, stops it with `BUILD-612`, and a row that is not one element with `BUILD-613`\./.exec(flat(text));
  const [list, ofRow] = /createList\(\(\) => props\.gifts, gift => gift\.id, (gift => \([^]*? as HTMLElement\s+\))\)/.exec(view);
  for (const [code, other] of [
    ['BUILD-610', list.replace(`() => ${noFunction}`, noFunction)], ['BUILD-610', list.replace('gift => gift.id, ', '')], ['BUILD-610', `${plain}(${ofRow})`],
    ['BUILD-612', list.replace('gift => gift.id', twoFields)], ['BUILD-612', list.replace('gift => gift.id', '(gift, index) => index')],
    ['BUILD-613', list.replace(/<li>[^]*<\/li> as HTMLElement/, '<><li>{() => gift.name}</li><li>{() => gift.amount}</li></> as unknown as HTMLElement')],
    ['BUILD-613', list.replace(ofRow, 'gift => (() => gift.name) as unknown as HTMLElement')],
  ]) {
    assert.notEqual(other, list);
    writeFileSync(join(folder, club, 'Goal.tsx'), view.replace(list, other));
    await assert.rejects(build({ app: 'club', outputDir: join(into, 'refused'), ssr: true, catalogs: [join(folder, club, 'catalog.ts')], entryPoints: [], routes: {} }), ({ message }) => message.includes(code), `${code}: ${other}`);
  }

  // A text that may be missing, in the words of the guide: the yes or no that `derive` works out builds, and the text
  // itself as the condition stops the build with the code that the guide names.
  const [, setting, rule, works, shown, wrong] = /such as a setting `(\w+)`, work the yes or no out: `(\w+: inPage\(false\))` under `derive`, `(\w+: [^`]+)` in the view, and `createShow\((\(\) => props\.\w+), \.\.\.\)`\. With `(\(\) => props\.\w+)` in its place the build stops with `BUILD-615`/.exec(flat(text));
  assert.equal(wrong, `() => props.${setting}`);
  const once = (code, from, to) => { assert.equal(code.split(from).length, 2, from); return code.replace(from, to); };
  const optional = join(folder, 'optional');
  const written = async condition => {
    const declaration = once(once(files.get(`${club}catalog.ts`), '    note: [', `    ${setting}: [optional(string), 'A line of thanks.'],\n    note: [`), 'filled: inPage(0) }', `filled: inPage(0), ${rule} }`);
    const view = once(once(files.get(`${club}Goal.tsx`), '      {props.note}\n', `      {createShow(${condition}, () => <p class="goal-thanks">{() => props.${setting}}</p> as HTMLElement)}\n      {props.note}\n`), '\n};\nexport const on', `\n  ${works},\n};\nexport const on`);
    mkdirSync(optional, { recursive: true });
    writeFileSync(join(optional, 'catalog.ts'), declaration);
    writeFileSync(join(optional, 'Goal.tsx'), view);
    const { default: declared } = await import(`${pathToFileURL(join(optional, 'catalog.ts')).href}?step=${steps += 1}`);
    writeCatalog(declared, optional);
    return build({ app: 'club', outputDir: join(into, `optional-${steps}`), ssr: true, catalogs: [join(optional, 'catalog.ts')], entryPoints: [], routes: {} });
  };
  const built = await written(shown);
  assert.deepEqual(Object.keys(built.manifest.catalogs[catalogId].views), ['Goal']);
  assert.match(readFileSync(join(optional, 'generated/types.ts'), 'utf8'), new RegExp(`\\n {2}${rule.split(':')[0]}: boolean;`));
  const refusal = await written(wrong).then(() => assert.fail('a text was taken as a condition'), ({ message }) => flat(message));
  assert.match(refusal, /BUILD-615/);
  // The message gives the way of the guide with its lines, and no comparison: one in the view stops the build too, as
  // troubleshooting.md says.
  const yes = `has${setting.slice(0, 1).toUpperCase()}${setting.slice(1)}`;
  assert(refusal.includes(`give Goal \`derive: { ${yes}: inPage(false) }\``), refusal);
  assert(refusal.includes(`{ ${yes}: ({ ${setting} }) => !!${setting} }`), refusal);
  assert.doesNotMatch(refusal, /compare explicitly/i);
  const row = guide('troubleshooting.md').split('\n').find(line => line.startsWith('| [`BUILD-615`]('));
  assert(row.includes('The message has the lines to write. A comparison in the view does not help: it stops the build with `BUILD-610`.'));
  for (const condition of [`${wrong} > 0`, `${wrong} !== ''`, `${wrong} !== null`, `() => !!props.${setting}`]) await assert.rejects(written(condition), /BUILD-610/, condition);
  // What else the message offers, the row offers too.
  assert(row.includes('Or declare the component with `browserOnly: true`'));
});

test("the component of 'components.md' and the test of 'testing.md' in the application of the quickstart: what a person sees after each step, and what refuses a mistake", { timeout: 1_800_000 }, async () => {
  assert(app, 'the first test has taken the starter');
  const text = read('components.md');
  const words = flat(text);
  const write = (file, code) => { mkdirSync(dirname(join(app, file)), { recursive: true }); writeFileSync(join(app, file), code); };
  const make = ({ block, file }) => write(file, withChange(readFileSync(join(app, file), 'utf8'), block));
  // The files of the starter as they come: the quickstart above has changed them.
  for (const file of ['src/main.rs', 'src/agent.rs']) write(file, readFileSync(join(ROOT, 'packages/create-app/unreleased/agent-surface', file), 'utf8'));

  // The smallest that works: two files, four changes, and the two lines of the block.
  const changes = changesOf('components.md');
  const own = ofCatalog(changes);
  const [list, script, server_, screen, ...settings] = changes.filter(change => !own.includes(change));
  for (const [file, code] of scriptsOf(text)) if (file.startsWith('src/catalogs/')) write(`admin/${file}`, code);
  for (const change of [list, script, server_, screen]) make(change);
  const [{ code }, ...more] = blocksOf(text).filter(({ language }) => language === 'bash');
  assert.deepEqual(more, []);
  const [build, run, ...rest] = code.trim().split('\n');
  assert.deepEqual(rest, []);
  await timed('page with a component', () => shell(build, app));
  server = await timed('server with a component', () => start(run, app));
  let person = await visit(server.origin);
  const goal = () => person.page.locator('[data-a2ui-id="roof"]');
  assert(words.includes('Above the bill a person sees **A new roof**, and under it `1250 of 5000 euros`.'));
  assert.deepEqual([await goal().locator('strong').textContent(), await goal().locator('p').textContent()], ['A new roof', '1250 of 5000 euros']);
  assert((await goal().boundingBox()).y < (await person.page.locator('[data-a2ui-id="each"]').boundingBox()).y, 'above the bill');
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();

  // Then every other change, and the builders in place of the JSON: `build.rs`, its line of Cargo.toml, and the module.
  for (const change of own) make(change);
  for (const change of settings) make(change);
  const rust = blocksOf(text).filter(({ language }) => language === 'rust').map(({ code }) => code);
  write('build.rs', rust.find(code => code.includes('write_builders(')));
  const dependency = (name, kind) => {
    const [, line] = new RegExp(`\x60(forma-a2ui = [^\x60]*"${kind.replace('dev', 'testing')}"[^\x60]*)\x60`).exec(flat(guide(name))) ?? [];
    assert(line && guide(name).includes(`\x60[${kind}-dependencies]\x60`), `${name} has the line for Cargo.toml`);
    return `\n[${kind}-dependencies]\n${line}\n`;
  };
  write('Cargo.toml', `${readFileSync(join(app, 'Cargo.toml'), 'utf8')}${dependency('components.md', 'build')}${dependency('testing.md', 'dev')}`);
  const { code: module } = blocksOf(text).find(({ code }) => code.startsWith('mod club {'));
  const [unit] = /\.unit\(GoalUnit::Hours\)/.exec(text);
  const hours = `        .add("hours", club::Goal::new().label("Paint the fence").raised(12).target(40)${unit.replace('(', '(club::')})?\n`;
  const agent = readFileSync(join(app, 'src/agent.rs'), 'utf8');
  const [before, after] = agent.replace('["roof", ', '["roof", "hours", ').split('        .add("sum", ');
  write('src/agent.rs', `${before}${hours}        .add("sum", ${after}\n${module}`);

  // A mistake in a handler: the build takes it, and `npm run check` refuses it with the place.
  const view = join(app, 'admin/src/catalogs/club/Goal.tsx');
  const right = readFileSync(view, 'utf8');
  const handler = 'input({ event, set }) {';
  assert.equal(right.split(handler).length, 2);
  const admin = join(app, 'admin');
  assert(words.includes('`npm run check` in `admin` refuses them. The build does not check types'));
  writeFileSync(view, right.replace(handler, `${handler} set('target', 1);`));
  shell('npm run build', admin);
  assert.match(shell('npm run check', admin, { fails: true }), /Goal\.tsx\(\d+,\d+\): error TS2345: Argument of type '"target"'/);
  writeFileSync(view, right);
  shell('npm run check', admin);
  shell('npm run build', admin);

  // The test of the guide on testing, with the agent of the starter in place of the shed's.
  const shown = blocksOf(guide('testing.md')).filter(({ language }) => language === 'rust').map(({ code }) => code);
  const [names, shed, tab] = ['use forma_a2ui::testing::SurfacePage;', 'fn shed()', 'async fn tab('].map(name => shown.find(code => code.includes(name)).replaceAll('Shed', 'Agent').replaceAll('"shelf"', '"bill"'));
  const main = readFileSync(join(app, 'src/main.rs'), 'utf8');
  write('src/main.rs', `${main}\n#[cfg(test)]\nmod tests {\n    use super::*;\n${names}${shed}${tab}
    #[tokio::test]
    async fn the_share_follows_the_bill() {
        let talk = shed();
        let mut page = tab(&talk).await;
        page.write("bill", "/amount", "120");
        page.run(page.pressing("bill", "split")).await.unwrap();
        assert_eq!(page.surface("bill").component("each").unwrap()["text"], "34.50 each");
    }
}
`);
  assert.match(await timed('a test of the server', () => shell('cargo test', app)), /test tests::the_share_follows_the_bill \.\.\. ok[^]*1 passed; 0 failed/);
  write('src/main.rs', main);

  // What a person sees now: the bar, the field and the button, what the builder drew, and the press with its amount.
  server = await start(run, app);
  person = await visit(server.origin);
  // The bar is a quarter full for the browser too, which draws it by its value, and it has the name of the goal.
  assert.deepEqual(await goal().locator('progress').evaluate(bar => [bar.value, bar.position, bar.max]), [25, 0.25, 100]);
  assert.equal(await goal().getByRole('progressbar', { name: 'A new roof' }).count(), 1);
  assert.equal(await person.page.locator('[data-a2ui-id="hours"] p').textContent(), '12 of 40 hours');
  assert.equal(await person.page.locator('[data-a2ui-id="hours"] button').count(), 0, 'no button without `give`');
  // The list: in the first HTML already, and none in a component that was given none.
  const gifts = /Under the line a person sees `([^`]+)`, and then `([^`]+)`\. The server draws the rows too, so they are in the first HTML\./.exec(words).slice(1);
  assert.deepEqual(await goal().locator('li').allTextContents(), gifts);
  const plainly = await browser.newContext({ javaScriptEnabled: false });
  const first = await plainly.newPage();
  await first.goto(server.origin);
  assert.deepEqual(await first.locator('[data-a2ui-id="roof"] li').allTextContents(), gifts);
  await plainly.close();
  assert.equal(await person.page.locator('[data-a2ui-id="hours"] li').count(), 0);
  await goal().getByRole('spinbutton').fill('20');
  const sent = person.page.waitForRequest(request => request.method() === 'POST' && request.postData()?.includes('"give"'));
  await goal().getByRole('button', { name: 'Give' }).click();
  assert.match((await sent).postData(), /"context":\{"amount":20\}/);
  assert(words.includes('the agent gets the event `give` with `{ "amount": 20 }`'));
  assert.deepEqual(person.problems, []);

  // An older page and a newer server: this page, whose requests name the version before of the club's catalog.
  await person.page.waitForFunction(() => !document.querySelector('[data-forma-working]'));
  const asked = [];
  await person.page.route('**/agent', route => {
    asked.push(route.request().postData());
    return route.continue({ postData: route.request().postData().replaceAll('/club/v1/', '/club/v0/') });
  });
  await goal().getByRole('spinbutton').fill('30');
  await goal().getByRole('button', { name: 'Give' }).click();
  const [, outOfDate] = /The person reads\s+`([^`]+)`, with the button that loads the page again, and what they typed is still in its field/.exec(words);
  await person.page.waitForFunction(words => document.querySelector('#notice').firstChild?.nodeValue === words, outOfDate);
  assert.equal(await person.page.locator('#notice button').textContent(), 'Load the page again');
  assert.equal(await goal().getByRole('spinbutton').inputValue(), '30');
  // The same for a sentence, which stays in its field.
  await person.page.locator('#words').fill('Thanks');
  await person.page.keyboard.press('Enter');
  await person.page.waitForFunction(() => document.querySelector('#working').textContent === '' && document.querySelector('#notice').firstChild?.nodeValue === 'This page is out of date.');
  assert.equal(await person.page.locator('#words').inputValue(), 'Thanks');
  assert.equal(asked.length, 2);
  // The log has it twice, with the version of the page and the id of the server, and `reply` has logged nothing.
  const refusals = server.output().split('\n').filter(line => line.includes('A2UI_CATALOG_MISMATCH'));
  assert.equal(refusals.length, 2, server.output());
  for (const line of refusals) assert(line.includes('"v0"') && line.includes('/club/v1/catalog.json'), line);
  assert(words.includes('Your log has `A2UI_CATALOG_MISMATCH`, with the version that the page has and the id that the server draws with.'));
  // The browser says of an answer that is an error that it is one.
  assert.deepEqual(person.problems.filter(problem => !/422/.test(problem)), []);
  await person.context.close();
  await server.stop();

  // Rows that differ and that a person presses, by the lines that the guide gives for each.
  const quoted = pattern => { const found = pattern.exec(words); assert(found, `components.md has ${pattern}`); return found[1]; };
  const edited = (file, ...edits) => {
    let code = readFileSync(join(app, file), 'utf8');
    for (const [from, to] of edits) { assert.equal(code.split(from).length, 2, from); code = code.replace(from, () => to); }
    writeFileSync(join(app, file), code);
  };
  const begins = quoted(/and begins with `(if \(key\) \{[^`]+\})`/);
  edited('admin/src/catalogs/club/catalog.ts',
    ['{ action, bound,', '{ action, boolean, bound,'], [' string, when }', ' string, time, when }'],
    ["      amount: [number, 'How much it was.'],\n", `      amount: [number, 'How much it was.'],\n      ${quoted(/such as `(late: \[boolean, '[^`]+'\])`/)},\n      at: [time, 'When it came.'],\n`],
    ["    }))), 'The last gifts, the newest first.'],\n", `    }))), 'The last gifts, the newest first.'],\n    ${quoted(/- `(picked: \[[^`]+\])`/)},\n    ${quoted(/- `(pick: \[[^`]+\])`/)},\n`],
    ['filled: inPage(0) }', `filled: inPage(0), ${quoted(/`('gifts\.mark': when\([^`]+\))` under `derive`/)} }`]);
  edited('admin/src/catalogs/club/Goal.tsx',
    ['<li>{() => gift.name}: {() => gift.amount} {() => props.unit}</li>', `<li ${quoted(/`<li (data-late=\{[^`]+\})>`/)}><span>{() => gift.name}, {() => gift.at}, {() => gift.mark}</span>{${quoted(/`(createShow\(\(\) => gift\.late), \.\.\.\)` inside the row/)}, () => <em>Call them</em> as HTMLElement)}<button type="button" ${quoted(/The button of a row has `(data-key=\{[^`]+\})`/)}>Thank</button></li>`],
    ['click({ event, raise }) {', `${quoted(/`(click\(\{ event, key, set, raise \}\))`/)} { ${begins}`]);
  assert(words.includes('and `reply` reads the id with `press.text("gift")` of `turn.pressed("pick")`'));
  edited('src/agent.rs',
    ['"name": "Ben", "amount": 20 }', '"name": "Ben", "amount": 20, "late": true, "at": "14:00" }'], ['"name": "Ada", "amount": 50 }', '"name": "Ada", "amount": 50, "late": false, "at": "09:30:00" }'],
    ['"gifts": { "@path": "/gifts" },', '"gifts": { "@path": "/gifts" },\n            "picked": { "@path": "/picked" },\n            "pick": { "event": { "name": "pick", "context": { "gift": { "@path": "/picked" } } } },'],
    ['    let said = turn.said().map(str::to_lowercase);\n', '    if let Some(press) = turn.pressed("pick") {\n        let thanks = format!("Thanks for {}.", press.text("gift"));\n        return turn.say(thanks).await;\n    }\n    let said = turn.said().map(str::to_lowercase);\n']);
  shell('npm run build', admin);
  shell('npm run check', admin);
  // `raise` takes no value, so the key goes by the setting.
  assert(words.includes('because `raise` takes no value'));
  edited('admin/src/catalogs/club/Goal.tsx', ["raise('pick');", "raise('pick', key);"]);
  assert.match(shell('npm run check', admin, { fails: true }), /Goal\.tsx\(\d+,\d+\): error TS2345/);
  edited('admin/src/catalogs/club/Goal.tsx', ["raise('pick', key);", "raise('pick');"]);

  server = await start(run, app);
  // As the server draws them, and as the page does: the attribute for a yes alone, what the rule gives, the part for some
  // rows, and a time with the seconds that were sent and no others.
  const drawn = place => place.locator('[data-a2ui-id="roof"] li').evaluateAll(rows => rows.map(row => [row.getAttribute('data-late'), row.querySelector('span').textContent, row.querySelector('em')?.textContent ?? null]));
  const wanted = [['true', 'Ben, 14:00, late', 'Call them'], [null, 'Ada, 09:30:00, in time', null]];
  assert(words.includes('for a no the attribute is not there') && words.includes('send `14:00` where nobody should read seconds'));
  const without = await browser.newContext({ javaScriptEnabled: false });
  const html = await without.newPage();
  await html.goto(server.origin);
  assert.deepEqual(await drawn(html), wanted);
  await without.close();
  person = await visit(server.origin);
  assert.deepEqual(await drawn(person.page), wanted);

  // What goes over the line, as screens.md says it: the first press after a load brings the whole screen, and the next
  // one what changed. A page whose HTML did not bring everything, here the words, asks for it when it opens.
  const ofScreens = flat(guide('screens.md'));
  assert(ofScreens.includes('The first press after a load may bring the whole screen, and every one after it brings what changed.'));
  assert(ofScreens.includes('So is a page that was just loaded, once: with its first request, or when it opens and asks for what the HTML did not bring'));
  let came = [];
  await person.page.route('**/agent', async route => {
    const response = await route.fetch();
    const body = await response.text();
    came.push(body);
    await route.fulfill({ response, body });
  });
  /** What carried the screen in the answers since the last time this was asked. */
  const carried = () => { const text = came.join(''); came = []; return [...new Set(text.match(/ACTIVITY_(?:SNAPSHOT|DELTA)/g))]; };
  const idle = () => person.page.waitForFunction(() => !document.querySelector('[data-forma-working]'));
  /** Another bill and the button under it, and what its answer carried. */
  const split = async (amount, each) => {
    await person.page.locator('[data-a2ui-id="amount"] input').fill(amount);
    await person.page.getByRole('button', { name: 'Split it' }).click();
    await person.shows('each', each);
    await idle();
    return carried();
  };
  assert.deepEqual(carried(), [], 'the HTML brought all of it, so the page has asked for nothing');
  assert.deepEqual(await split('120', '34.50 each'), ['ACTIVITY_SNAPSHOT']);
  assert.deepEqual(await split('200', '57.50 each'), ['ACTIVITY_DELTA']);
  await person.page.reload();
  await person.page.waitForSelector('.talk button:enabled');
  assert.deepEqual(carried(), []);
  assert.deepEqual(await split('120', '34.50 each'), ['ACTIVITY_SNAPSHOT']);

  // A press on a row brings its key, in the event of the row and not in that of the other button.
  const pressed = person.page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/agent'));
  await goal().locator('li').nth(1).getByRole('button', { name: 'Thank' }).click();
  const { name, context } = JSON.parse((await pressed).postData()).forwardedProps.a2uiAction.userAction;
  assert.deepEqual([name, context], ['pick', { gift: 'g1' }]);
  await person.page.waitForFunction(() => document.querySelector('#said').textContent.includes('Thanks for g1.'));
  await idle();
  carried();
  await person.page.reload();
  await person.page.waitForSelector('.talk button:enabled');
  await person.page.waitForFunction(() => document.querySelector('#said').textContent.includes('Thanks for g1.'));
  // The words came with the request for the thread, and the screen with the one after it.
  await expect.poll(() => carried().includes('ACTIVITY_SNAPSHOT')).toBe(true);
  await idle();
  assert.deepEqual(await split('200', '57.50 each'), ['ACTIVITY_DELTA']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test("what 'look.md' says that a person hears when a value changes: nothing of a text in its place, and of a live region the first value and then the last", { timeout: 120_000 }, async () => {
  const text = flat(guide('look.md'));
  const { build: bundle } = await import('esbuild');
  const stage = "import { basicCatalog } from '@getforma/a2ui/basic';\nimport { drawSurface } from '@getforma/a2ui/testing';\nglobalThis.draw = (surface, options) => drawSurface(basicCatalog, surface, options).then(screen => { globalThis.screen = screen; });\n";
  const { outputFiles: [{ text: script }] } = await bundle({ stdin: { contents: stage, resolveDir: EXAMPLES, loader: 'ts' }, bundle: true, write: false, format: 'iife', logLevel: 'silent' });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.clock.install();
  await page.setContent('<!doctype html><html lang="en"><body><main></main></body></html>');
  await page.addScriptTag({ content: script });
  await page.evaluate(() => draw({ components: [
    { id: 'root', component: 'Column', children: ['plain', 'total'] },
    { id: 'plain', component: 'Text', text: { '@path': '/plain' } },
    // As the builder of the guide writes it: `crates/forma-a2ui/tests/guides/look.rs` holds the words.
    { id: 'total', component: 'Text', text: { '@path': '/total' }, '@accessibility': { live: 'polite' } },
  ], dataModel: { plain: '24.15', total: '24.15' } }, { host: document.querySelector('main'), label: 'Front desk' }));
  const line = () => page.evaluate(() => document.querySelector('.a2ui-surface-news')?.textContent ?? '');
  const live = id => page.locator(`[data-a2ui-id="${id}"]`).getAttribute('aria-live');
  await page.clock.runFor(10_000);
  assert.equal(await line(), 'Front desk: new content');
  // What is said after this is said into an empty line.
  await page.evaluate(() => { document.querySelector('.a2ui-surface-news').textContent = ''; });

  // A text that follows the data, once and fifty times: no line, and no region that a browser would read by itself.
  assert(text.includes('| A text or a number changes in its place, such as a total | Nothing, unless the agent made that component a live region |'));
  await page.evaluate(() => screen.write('/plain', '34.50'));
  await page.clock.runFor(40_000);
  await page.evaluate(async () => { for (let at = 0; at < 50; at += 1) await screen.write('/plain', `plain ${at}`); });
  await page.clock.runFor(40_000);
  assert.equal(await page.locator('[data-a2ui-id="plain"]').textContent(), 'plain 49');
  assert.deepEqual([await line(), await live('plain')], ['', null]);

  // The same in a live region: the browser reads the first, because the region is live then, and the page says the last.
  assert(text.includes('| The first, and then what the region says when it is quiet.'));
  assert.equal(await live('total'), 'polite');
  await page.evaluate(async () => { for (let at = 0; at < 50; at += 1) await screen.write('/total', `total ${at}`); });
  assert.equal(await live('total'), 'off', 'silent while more is coming');
  await page.clock.runFor(40_000);
  assert.deepEqual([await line(), await live('total')], ['total 49', 'polite']);
  await context.close();
});

/** A colour as a browser gives it back. */
const rgb = hex => `rgb(${[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;

test("the stylesheet of 'look.md' in a browser: its colours for a light and a dark page, its names, its layers, and what holds still, grows, turns and prints", { timeout: 300_000 }, async () => {
  const text = guide('look.md');
  const flat = text.replaceAll(/\s+/g, ' ');
  const said = words => { assert(flat.includes(words), `look.md says: ${words}`); return words; };
  const sheets = new Map();
  for (const { language, code } of blocksOf(text)) {
    const [, file] = (language === 'css' && /^\/\* ([\w./-]+\.css) \*\/\n/.exec(code)) || [];
    if (file) sheets.set(file, `${sheets.get(file) ?? ''}${code}`);
  }
  assert.deepEqual([...sheets.keys()], ['src/app.css', 'src/layers.css']);
  // The order of the build after the change that the guide makes to it: the layers, the package, the application.
  const starter = join(ROOT, 'packages/create-app/unreleased/agent-surface/admin/build.ts');
  const [{ block, file }] = changesOf('look.md');
  assert.equal(file, 'admin/build.ts');
  assert.match(withChange(readFileSync(starter, 'utf8'), block), /input: \['src\/layers\.css', 'node_modules\/@getforma\/a2ui\/dist\/basic\.css', 'src\/app\.css'\]/);
  const basic = readFileSync(join(ROOT, 'packages/a2ui/dist/basic.css'), 'utf8');
  // A page of the tests alone: it draws what an agent would send, with the Basic Catalog and the club's of the other guide.
  const { build: bundle } = await import('esbuild');
  const stage = "import { basicCatalog } from '@getforma/a2ui/basic';\nimport { drawSurface } from '@getforma/a2ui/testing';\nimport { catalog } from './components/src/catalogs/club/generated/page.js';\nglobalThis.draw = (surface, options) => drawSurface([basicCatalog, catalog], surface, options).then(screen => { globalThis.screen = screen; });\n";
  const { outputFiles: [{ text: script }] } = await bundle({ stdin: { contents: stage, resolveDir: EXAMPLES, loader: 'ts' }, bundle: true, write: false, format: 'iife', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment', logLevel: 'silent' });
  const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  const open = async ({ reset = '', layers = sheets.get('src/layers.css') } = {}) => {
    await page.setContent(`<!doctype html><html lang="en"><head><style>${layers}</style><style>${reset}</style><style>${basic}</style><style>${sheets.get('src/app.css')}</style></head><body><main></main></body></html>`);
    await page.addScriptTag({ content: script });
    await page.evaluate(() => draw({ components: [
      { id: 'root', component: 'Column', children: ['title', 'total', 'name', 'nights', 'buttons', 'roof'] },
      { id: 'title', component: 'Text', text: '## A room for two' },
      { id: 'total', component: 'Text', text: '178.00' },
      { id: 'name', component: 'TextField', label: 'Your name', value: { '@path': '/name' } },
      { id: 'nights', component: 'TextField', label: 'Nights', value: { '@path': '/nights' } },
      { id: 'buttons', component: 'Row', children: ['book', 'ask'] },
      { id: 'book', component: 'Button', variant: 'primary', weight: 1, child: 'book_label', action: { event: { name: 'book' } } },
      { id: 'book_label', component: 'Text', text: 'Book the room' },
      { id: 'ask', component: 'Button', weight: 1, child: 'ask_label', action: { event: { name: 'ask' } } },
      { id: 'ask_label', component: 'Text', text: 'Ask about breakfast' },
      { id: 'roof', component: 'Goal', '@catalogId': 'https://example.com/catalogs/club/v1/catalog.json', label: 'A new roof', raised: 1250, target: 5000, give: { event: { name: 'give' } } },
    ], dataModel: { name: '', nights: '2' } }, { host: document.querySelector('main'), label: 'Front desk' }));
  };
  const style = (selector, property, pseudo) => page.evaluate(([selector, property, pseudo]) => getComputedStyle(document.querySelector(selector), pseudo)[property], [selector, property, pseudo]);
  const box = selector => page.locator(selector).boundingBox();
  const colours = Object.fromEntries([...text.matchAll(/(--\w+): light-dark\((#\w{6}), (#\w{6})\)/g)].map(([, name, light, dark]) => [name, [rgb(light), rgb(dark)]]));
  const BOOK = '[data-a2ui-id="book"]';

  // The five names, for a light page and for a dark one. The words on the main button are white or black.
  await open();
  said('Its main button is green with white words');
  said('On a dark page the button is pale green, and its words are black');
  for (const [at, colorScheme] of ['light', 'dark'].entries()) {
    await page.emulateMedia({ colorScheme });
    assert.deepEqual([await style('.a2ui-surface', 'backgroundColor'), await style('.a2ui-surface', 'color')], [colours['--bg'][at], colours['--fg'][at]], colorScheme);
    assert.equal(await style(BOOK, 'backgroundColor'), colours['--accent'][at], colorScheme);
    // As a browser writes what the sheet works out: white, or black.
    assert.match(await style(BOOK, 'color'), at ? /^(rgb\(0, 0, 0\)|oklch\(0 0 0\))$/ : /^(rgb\(255, 255, 255\)|oklch\(1 0 0\))$/, colorScheme);
    // A component of the application has what the surface worked out, by the public names alone: the accent, and the words on it.
    assert.equal(await style('.goal-bar', 'accentColor'), colours['--accent'][at], colorScheme);
    assert.deepEqual([await style('.goal-give button', 'backgroundColor'), await style('.goal-give button', 'color')], [await style(BOOK, 'backgroundColor'), await style(BOOK, 'color')], colorScheme);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  // The font is the page's, the corners are square, and the headings have their family.
  assert.equal(await style('.a2ui-surface', 'fontFamily'), await style('body', 'fontFamily'));
  assert.equal(await style(BOOK, 'borderTopLeftRadius'), '2px');
  assert.match(await style('[data-a2ui-id="title"] h2', 'fontFamily'), /^Georgia/);
  // The frame is a section with the label as its name, and the label stays in sight.
  assert.deepEqual(await page.locator('section.a2ui-surface').evaluate(frame => [frame.getAttribute('aria-label'), frame.querySelector('.a2ui-surface-label').textContent]), ['Front desk', 'Front desk']);
  assert.equal(await style('.a2ui-surface-label', 'position'), 'sticky');
  // A rule of the application in no layer wins over the package's, whatever its selector.
  assert.deepEqual([await style('.a2ui-surface-label', 'fontVariantCaps'), await style('[data-a2ui-id="total"]', 'fontSize')], ['all-small-caps', '24px']);

  // Less air: the same form with the base that the guide sets, and with the one of the package.
  const high = () => box('.a2ui-surface-content').then(({ height }) => height);
  const close = await high();
  await page.evaluate(() => document.querySelector('main').style.setProperty('--a2ui-grid-base', '0.5rem'));
  const wide = await high();
  assert(close < wide, `${close} with the base of the guide, ${wide} with that of the package`);
  await page.evaluate(() => document.querySelector('main').style.removeProperty('--a2ui-grid-base'));

  // A reset in no layer takes the edges of a button away, and in its layer it does not.
  const RESET = '* { margin: 0; padding: 0; border: 0 }';
  said(`such as \`${RESET}\``);
  const edges = await style(BOOK, 'paddingLeft');
  assert.notEqual(edges, '0px');
  await open({ reset: RESET });
  assert.equal(await style(BOOK, 'paddingLeft'), '0px', 'in no layer it wins over the whole sheet');
  await open({ reset: `@layer reset { ${RESET} }` });
  assert.equal(await style(BOOK, 'paddingLeft'), edges);
  // The line that names the layers gives each its place: with the reset named after the package's, the reset wins again.
  await open({ layers: '@layer a2ui, reset, app;', reset: `@layer reset { ${RESET} }` });
  assert.equal(await style(BOOK, 'paddingLeft'), '0px');

  // What moves holds still for a person who asked for less motion, and the line along the top comes after half a second.
  await open();
  await page.evaluate(() => {
    document.querySelector('.a2ui-surface-content').insertAdjacentElement('beforeend', Object.assign(document.createElement('div'), { className: 'a2ui-placeholder' }));
    document.querySelector('main').setAttribute('data-forma-working', '');
  });
  for (const [reducedMotion, name] of [['no-preference', 'a2ui-wait'], ['reduce', 'none']]) {
    await page.emulateMedia({ reducedMotion });
    assert.deepEqual([await style('.a2ui-placeholder', 'animationName'), await style('.a2ui-surface-label', 'animationName', '::after')], [name, name], reducedMotion);
    assert.equal(await style('.a2ui-surface-label', 'transitionDelay', '::after'), '0.5s');
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // Large text, and small: a surface grows with it, and what is pressed stays 24 pixels high.
  const height = async size => { await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size); return (await box(BOOK)).height; };
  const [normal, large, small] = [await height('16px'), await height('32px'), await height('6px')];
  assert(Math.abs(large - 2 * normal) < 2 && small >= 24, `${normal}, ${large}, ${small}`);
  // So does the button of the club, by the rule of the guide, and in the font of the page. Without the rule it is lower.
  const GIVE = '[data-a2ui-id="roof"] button';
  assert((await box(GIVE)).height >= 24, 'with the smallest text too');
  await height('');
  assert((await box(GIVE)).height >= 24 && await style(GIVE, 'fontFamily') === await style('body', 'fontFamily'));
  const isRule = await page.evaluate(() => [...document.styleSheets].flatMap(sheet => [...sheet.cssRules].map((rule, at) => [sheet, rule, at])).filter(([, rule]) => rule.selectorText === '.goal-give button, .goal-give input').map(([sheet, , at]) => sheet.deleteRule(at)).length);
  assert.equal(isRule, 1);
  said('Without it a browser draws the button in its own small font, and lower than 24 pixels');
  assert((await box(GIVE)).height < 24 && await style(GIVE, 'fontFamily') !== await style('body', 'fontFamily'));
  // A field has the colours of the surface, until a page gives it its own.
  said('The background of the surface, and its text colour');
  assert.deepEqual([await style('[data-a2ui-id="name"] input', 'backgroundColor'), await style('[data-a2ui-id="name"] input', 'color')], [await style('.a2ui-surface', 'backgroundColor'), await style('.a2ui-surface', 'color')]);
  // From right to left the two buttons change sides, with no second file.
  const left = async () => [(await box(BOOK)).x, (await box('[data-a2ui-id="ask"]')).x];
  const [first, second] = await left();
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  const [mirrored, other] = await left();
  assert(first < second && mirrored > other, `${first} ${second} ${mirrored} ${other}`);
  await page.evaluate(() => { document.documentElement.dir = 'ltr'; });
  // In a narrow window nothing of the surface is outside of the window, and no button is outside of its frame.
  await page.setViewportSize({ width: 260, height: 700 });
  const frame = await box('section.a2ui-surface');
  assert(frame.width <= 260 && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const button of [BOOK, '[data-a2ui-id="ask"]']) {
    const { x, width } = await box(button);
    assert(x >= frame.x && x + width <= frame.x + frame.width, button);
  }
  await page.setViewportSize({ width: 900, height: 700 });
  // A forced palette: the main button has the line of a system colour, since its background is gone.
  await page.emulateMedia({ forcedColors: 'active' });
  const system = await page.evaluate(() => { const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'ButtonText'; const { color } = getComputedStyle(probe); probe.remove(); return color; });
  assert.equal(await style(BOOK, 'borderTopColor'), system);
  await page.emulateMedia({ forcedColors: 'none' });
  // Print: dark on white for a dark page too, with no rule of the guide's own, and no button on the paper. The
  // component of the application has the same from the public names: its bar and its button are black, with white words.
  await page.emulateMedia({ colorScheme: 'dark', media: 'print' });
  said('| Print | Dark on white, whatever your page is and whatever colours it names.');
  assert.deepEqual([await style('.a2ui-surface', 'backgroundColor'), await style('.a2ui-surface', 'color')], ['rgb(255, 255, 255)', 'rgb(0, 0, 0)']);
  assert.equal(await style(BOOK, 'display'), 'none');
  assert.deepEqual([await style('.goal-bar', 'accentColor'), await style('.goal-give button', 'backgroundColor'), await style('.goal-give button', 'color')], ['rgb(0, 0, 0)', 'rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
  await page.emulateMedia({ colorScheme: 'light', media: 'screen' });
  assert.deepEqual(problems, []);
  await context.close();
});
