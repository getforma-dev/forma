// The two examples of `examples/agent-ui`, each in a browser, built by its own build and served by its own server.
// The assistant holds what a person sees in each moment of a conversation after a reload, after Back and in a second
// tab (FORMA-597, SSR.md section 4.4). Its agent takes a step when the test says so, so the test is its clock.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';
import { BOARD_ANSWER, startModel } from './model-server.mjs';
import { ROOT, answersToItsNames, run, serve, stopServers, targetDir, wideRow } from './starter.mjs';

const EXAMPLES = join(ROOT, 'examples/agent-ui');
let browser;
let model;
const binaries = {};
/** What the build of each page printed, on both streams. */
const printed = {};

/** Builds the servers of both examples, with these features, and gives the path of each binary. */
function build(features = []) {
  const packages = ['assistant', 'board'].flatMap(name => ['-p', `forma-example-${name}`]);
  const messages = execFileSync('cargo', ['build', '--locked', '--manifest-path', 'examples/agent-ui/Cargo.toml', ...packages, ...features.flatMap(feature => ['--features', feature]), '--message-format', 'json-render-diagnostics'],
    { cwd: ROOT, env: { ...process.env, CARGO_TARGET_DIR: targetDir() }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
  const built = messages.split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(({ executable }) => executable);
  return Object.fromEntries(built.map(({ target, executable }) => [target.name.replace('forma-example-', ''), executable]));
}

before(async () => {
  // The pages are built by this tree's @getforma/build, as the other lanes that build a page do.
  run('npm', ['run', 'build', '-w', 'packages/compiler', '-w', 'packages/build'], ROOT);
  for (const example of ['assistant', 'board']) printed[example] = run('sh', ['-c', '"$0" "$1" 2>&1', process.execPath, join(EXAMPLES, example, 'build.mjs')], ROOT);
  Object.assign(binaries, build());
  const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  browser = await chromium.launch({ channel });
});
after(async () => {
  await browser?.close();
  await stopServers();
  await model?.stop().catch(() => undefined);
});

let visitors = 0;
/** A person with a browser of their own, who is somebody to the server by a cookie. `open()` is a tab. */
async function visitor(server, { scripts = true } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: scripts });
  await context.addCookies([{ name: 'visitor', value: `person-${visitors += 1}`, url: server.origin }]);
  const problems = [];
  async function open() {
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on('pageerror', error => problems.push(error.message));
    // A request that the server answers with "later" is in the console of a browser, and is no fault of the page.
    page.on('console', message => { if (message.type() === 'error' && !/status of 409/.test(message.text())) problems.push(message.text()); });
    /** The requests to the agent that have not ended. With a page end those that it made, and nothing says so. */
    const asked = new Set();
    page.on('request', request => { if (new URL(request.url()).pathname === '/agent') asked.add(request); });
    for (const end of ['requestfinished', 'requestfailed']) page.on(end, request => asked.delete(request));
    page.on('framenavigated', () => asked.clear());
    const response = await page.goto(server.origin);
    if (scripts) await page.waitForSelector('.talk button:enabled');
    const text = id => page.locator(id).textContent();
    /**
     * Waits for the end of the answer. What a test waits for may be on the page before, and a page sends nothing until
     * then. A page opens with two requests, one after the other, so there has to be none for a moment.
     */
    const over = async () => {
      for (let quiet = 0, waited = 0; quiet < 50; waited += 10) {
        assert(waited < 30_000, 'the answer has not ended');
        await new Promise(done => setTimeout(done, 10));
        quiet = asked.size === 0 ? quiet + 10 : 0;
      }
    };
    return {
      page, response, over,
      say: async words => { await over(); await page.locator('#words').fill(words); await page.keyboard.press('Enter'); },
      said: () => page.locator('#said li').allTextContents(),
      /** Presses a button of the question. It takes no press before it has stood for half a second, which nobody can read it in. */
      press: async name => { await over(); await page.waitForTimeout(600); await page.getByRole('button', { name }).click(); },
      /** Waits until this many things were said, and to their end: the line of an answer is there before its words. */
      heard: async count => { await page.waitForFunction(count => document.querySelectorAll('#said li').length === count, count); await over(); },
      /** Waits until the field is empty. The page empties it when the answer has ended, and the words of the answer are there before that. */
      taken: () => page.waitForFunction(() => document.querySelector('#words').value === ''),
      notice: () => text('#notice'), question: () => text('#question'), working: () => text('#working'),
      /** Waits until an element of the page says this. */
      says: (id, words) => page.waitForFunction(([id, words]) => document.querySelector(id).textContent === words, [id, words]),
      /** The lines of a surface, or nothing when the page does not have it. */
      lines: surface => page.locator(`[data-a2ui-surface="${surface}"] [data-a2ui-id]:not(:has([data-a2ui-id]))`).allTextContents(),
      reload: async () => { await page.reload(); await page.waitForSelector('.talk button:enabled'); },
    };
  }
  return { context, open, problems };
}

const QUESTION = 'Cancel Gym? It ends today and cannot be brought back.Yes, cancel itNo, keep it';
const YEAR = ['What a year costs', 'Gym: 348.00', 'Films: 167.88', 'Music: 131.88', 'News: 96.00', 'Cloud storage: 35.88', 'All of them: 779.64', 'Done'];
const STILL = 'The assistant is still working on what was asked before.';

test('the assistant: with scripts off the first response shows the subscriptions, and a person cancels one by its button after a yes', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant);
  const reader = await visitor(server, { scripts: false });
  const plain = await reader.open();
  assert.equal(plain.response.headers()['cache-control'], 'no-store');
  assert.equal((await plain.lines('plans'))[0], '5 subscriptions, 64.97 a month');
  // Each button says what it cancels to who does not see the row.
  for (const name of ['Gym', 'Films', 'Music', 'News', 'Cloud storage']) {
    const button = plain.page.getByRole('button', { name: `Cancel ${name}`, exact: true });
    assert.deepEqual(await button.allTextContents(), ['Cancel'], name);
  }

  const person = await visitor(server);
  const tab = await person.open();
  // Nothing is asked yet: no empty box stands there. The question is said when it comes, wherever the person is.
  const question = tab.page.locator('#question');
  assert.equal(await question.isVisible(), false);
  assert.equal(await question.getAttribute('aria-live'), 'polite');
  // Nor with `askPerson`, whose empty sentence for a screen reader stands there from the start.
  const box = child => question.evaluate((place, child) => {
    place.append(document.createElement(child));
    const { display, borderTopWidth, paddingTop } = getComputedStyle(place);
    place.replaceChildren();
    return [display, borderTopWidth, paddingTop];
  }, child);
  assert.deepEqual([await box('div'), await box('button')], [['flex', '0px', '0px'], ['flex', '1px', '12px']]);
  await tab.page.getByRole('button', { name: 'Cancel Films', exact: true }).click();
  await tab.says('#question', 'Cancel Films? It ends today and cannot be brought back.Yes, cancel itNo, keep it');
  assert.equal(await question.isVisible(), true);
  const looks = name => tab.page.getByRole('button', { name }).evaluate(button => { const { borderRadius, padding, backgroundColor } = getComputedStyle(button); return [borderRadius, padding, backgroundColor]; });
  assert.deepEqual(await looks('No, keep it'), await looks('Send'), 'the buttons of the question look like the page');
  // Until the answer nothing else goes to the agent, and the person is told why.
  await tab.say('what does a year cost');
  await tab.says('#notice', 'The assistant has a question. Answer it first.');
  assert.equal(await tab.page.locator('#words').inputValue(), 'what does a year cost');
  await tab.press('No, keep it');
  await tab.heard(1);
  assert.equal(await question.isVisible(), false);
  assert.deepEqual(await tab.said(), ['Films stays.']);
  assert.equal((await tab.lines('plans'))[0], '5 subscriptions, 64.97 a month');
  await tab.over();
  await tab.page.getByRole('button', { name: 'Cancel Films', exact: true }).click();
  await tab.press('Yes, cancel it');
  await tab.heard(2);
  assert.equal((await tab.said())[1], 'Films is cancelled. You pay 50.98 a month now.');
  assert.equal((await tab.lines('plans'))[0], '4 subscriptions, 50.98 a month');
  assert.equal(await tab.question(), '');
  assert.deepEqual([...reader.problems, ...person.problems], []);
  await Promise.all([reader.context.close(), person.context.close()]);
  await server.stop();
});

test('the assistant: a question that is open is there after a reload, after Back and in a second tab, and the answer of one tab is the answer', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant);
  const person = await visitor(server);
  const first = await person.open();
  await first.say('cancel the gym');
  await first.says('#question', QUESTION);
  assert.deepEqual(await first.said(), ['cancel the gym']);

  await first.reload();
  await first.says('#question', QUESTION);
  await first.page.goto('about:blank');
  await first.page.goBack();
  await first.says('#question', QUESTION);
  assert.deepEqual(await first.said(), ['cancel the gym']);
  assert.equal((await first.lines('plans')).length, 16, 'nothing is cancelled before the answer');
  const second = await person.open();
  await second.says('#question', QUESTION);

  // The second tab says yes. The first one still shows the question: no page is told of another.
  await second.press('Yes, cancel it');
  await second.heard(2);
  assert.equal((await second.lines('plans'))[0], '4 subscriptions, 35.97 a month');
  assert.equal(await first.question(), QUESTION);
  // Another answer from the first tab is refused, and the person is told. Nothing is done for it.
  await first.press('No, keep it');
  await first.says('#notice', 'This question is not open any more.');
  assert.equal(await first.question(), '');
  await first.reload();
  await first.heard(2);
  assert.deepEqual(await first.said(), ['cancel the gym', 'Gym is cancelled. You pay 35.97 a month now.']);
  assert.equal((await first.lines('plans'))[0], '4 subscriptions, 35.97 a month');

  // The same answer from an older tab is taken, and is none: nothing is done twice, and the tab is shown the screen as it is.
  const again = await visitor(server);
  const [older, newer] = [await again.open(), await again.open()];
  await older.say('cancel the gym');
  await older.says('#question', QUESTION);
  await newer.reload();
  await newer.says('#question', QUESTION);
  await newer.press('Yes, cancel it');
  await newer.heard(2);
  await older.press('Yes, cancel it');
  await older.page.waitForFunction(() => document.querySelector('[data-a2ui-id="sum"]').textContent === '4 subscriptions, 35.97 a month');
  await older.says('#question', '');
  await older.reload();
  await older.heard(2);
  assert.deepEqual(await older.said(), ['cancel the gym', 'Gym is cancelled. You pay 35.97 a month now.'], 'nothing was said or done for the second yes');
  assert.deepEqual(again.problems, []);
  await again.context.close();
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('the assistant: a sentence in a tab that did not know of the question stays with the person, and one that comes with an answer is answered too', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant);
  const person = await visitor(server);
  const [first, silent] = [await person.open(), await person.open()];
  await first.say('cancel the gym');
  await first.says('#question', QUESTION);
  // The other tab was open before that. The server asks it the question, and keeps nothing of what it said.
  await silent.say('hello');
  await silent.says('#question', QUESTION);
  await silent.says('#notice', 'The assistant has a question. Answer it first.');
  assert.deepEqual([await silent.page.locator('#words').inputValue(), await silent.said()], ['hello', []]);
  await silent.press('No, keep it');
  await silent.heard(1);
  assert.deepEqual([await silent.said(), await silent.notice()], [['Gym stays.'], '']);
  await silent.page.locator('#words').press('Enter');
  await silent.heard(3);
  await silent.taken();
  assert.deepEqual((await silent.said()).slice(1).map(words => words.slice(0, 16)), ['hello', 'I can cancel a s']);

  // Another client than this package's sends the words with the answer, as the standard has it.
  await silent.say('cancel the films');
  await silent.says('#question', 'Cancel Films? It ends today and cannot be brought back.Yes, cancel itNo, keep it');
  await silent.page.route('**/agent', route => {
    const body = route.request().postDataJSON();
    assert.equal(body.resume.length, 1);
    body.messages.push({ id: 'beside-the-answer', role: 'user', content: 'what does a year cost' });
    return route.continue({ postData: JSON.stringify(body) });
  }, { times: 1 });
  await silent.press('Yes, cancel it');
  await silent.page.getByRole('button', { name: 'Done' }).waitFor();
  assert.equal((await silent.lines('plans'))[0], '4 subscriptions, 50.98 a month');
  assert.match((await silent.said()).at(-1), /^Films is cancelled/);
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('both answer to the names of this machine alone: under another one there is no page, no cookie and no run', { timeout: 900_000 }, async () => {
  for (const binary of Object.values(binaries)) {
    const server = await serve(binary);
    await answersToItsNames(server);
    await server.stop();
  }
});

test('the assistant: a second screen is written piece by piece while the first stays, a second tab waits for it, and a reload brings it back whole or not at all', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, {}, { stepped: true });
  const person = await visitor(server);
  const first = await person.open();
  const rows = await first.lines('plans');
  await first.say('what does a year cost');
  await first.says('#working', 'The assistant is working on it.');
  // Piece by piece: after each step of the agent the page has one line more, and the first screen is as it was.
  for (let parts = 1; parts <= 3; parts += 1) {
    await first.page.waitForFunction(lines => document.querySelectorAll('[data-a2ui-surface="year"] [data-a2ui-id]:not(:has([data-a2ui-id]))').length === lines, parts);
    assert.deepEqual(await first.lines('year'), YEAR.slice(0, parts));
    assert.deepEqual(await first.lines('plans'), rows);
    server.step();
  }
  // A second tab in the middle: its document has the first screen, and it waits for the run of the other tab.
  const second = await person.open();
  assert.doesNotMatch(await second.response.text(), /data-a2ui-surface="year"/);
  await second.says('#notice', STILL);
  await second.say('cancel the gym');
  assert.equal(await second.page.locator('#words').inputValue(), 'cancel the gym', 'what is typed meanwhile is not sent, and stays');
  assert.equal(await second.question(), '');
  server.step(5);
  // The button of the second screen is the last of it, and can be used when all of it is written.
  await first.page.waitForFunction(() => document.querySelector('#working').textContent === '');
  assert.deepEqual(await first.lines('year'), YEAR);
  await second.page.waitForFunction(lines => document.querySelectorAll('[data-a2ui-surface="year"] [data-a2ui-id]:not(:has([data-a2ui-id]))').length === lines, YEAR.length);
  assert.deepEqual(await second.lines('year'), YEAR);
  await second.says('#notice', '');
  assert.deepEqual(await second.said(), ['what does a year cost']);

  // Loaded again when it is whole: the document has the first screen alone, and the second comes with the thread.
  await first.reload();
  await first.page.waitForFunction(lines => document.querySelectorAll('[data-a2ui-surface="year"] [data-a2ui-id]:not(:has([data-a2ui-id]))').length === lines, YEAR.length);
  assert.deepEqual(await first.lines('year'), YEAR);
  await first.over();
  await first.page.getByRole('button', { name: 'Done' }).click();
  await first.page.waitForFunction(() => document.querySelector('[data-a2ui-surface="year"]') === null);
  assert.deepEqual(await first.lines('plans'), rows);
  await person.context.close();

  // Loaded again in the middle, by reload and by Back: the run ends with the page that asked, the half goes, the
  // sentence stands without an answer, and the person is told. Asked again, the screen is written whole.
  for (const leave of ['reload', 'back']) {
    const other = await visitor(server);
    const tab = await other.open();
    await tab.say('what does a year cost');
    await tab.page.waitForFunction(() => document.querySelector('[data-a2ui-surface="year"] [data-a2ui-id="title"]') !== null);
    server.step(2);
    await tab.page.waitForFunction(() => document.querySelectorAll('[data-a2ui-surface="year"] [data-a2ui-id]:not(:has([data-a2ui-id]))').length === 3);
    if (leave === 'back') {
      await tab.page.goto('about:blank');
      await tab.page.goBack();
      await tab.page.waitForSelector('.talk button:enabled');
    } else await tab.reload();
    await tab.heard(1);
    await tab.page.waitForFunction(() => document.querySelector('[data-a2ui-surface="year"]') === null);
    await tab.says('#notice', 'The assistant did not finish its last answer. Ask again.');
    assert.deepEqual([await tab.said(), await tab.lines('plans')], [['what does a year cost'], rows], leave);
    // The steps that were meant for the run that ended are taken by nobody: the next run has its own.
    await tab.say('what does a year cost');
    await tab.page.waitForFunction(() => document.querySelector('[data-a2ui-surface="year"] [data-a2ui-id="title"]') !== null);
    server.step(8);
    await tab.page.waitForFunction(lines => document.querySelectorAll('[data-a2ui-surface="year"] [data-a2ui-id]:not(:has([data-a2ui-id]))').length === lines, YEAR.length);
    assert.deepEqual(other.problems, [], leave);
    await other.context.close();
  }
  await server.stop();
});

test('the assistant: while the agent takes long the page that asked says that it works, a second tab says that it waits, and both get the answer', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, {}, { stepped: true });
  const person = await visitor(server);
  const first = await person.open();
  await first.say('check the prices');
  await first.says('#working', 'The assistant is working on it.');
  assert.equal(await first.page.locator('#words').inputValue(), 'check the prices', 'the words stay until the agent has answered');
  const second = await person.open();
  await second.says('#notice', STILL);
  await second.say('hello');
  assert.equal(await second.page.locator('#words').inputValue(), 'hello');
  // The run is of the other tab: this one asks for the thread again and again, and never says that it is at work itself.
  await second.page.evaluate(() => {
    globalThis.shown = [];
    const working = document.querySelector('#working');
    new MutationObserver(() => globalThis.shown.push(working.textContent)).observe(working, { childList: true, characterData: true, subtree: true });
  });
  // A second Enter is not sent and the person is told, and the line stays with the run that goes on.
  await first.page.locator('#words').press('Enter');
  await first.says('#notice', 'The assistant is still answering. Try again in a moment.');
  server.step(11);
  assert.equal(await first.working(), 'The assistant is working on it.', 'eleven steps of twelve');
  server.step();
  await Promise.all([first.heard(2), second.heard(2)]);
  for (const tab of [first, second]) assert.deepEqual(await tab.said(), ['check the prices', 'No price has changed this month.']);
  await first.taken();
  assert.equal(await first.working(), '');
  await second.says('#notice', '');
  assert.deepEqual(await second.page.evaluate(() => globalThis.shown), []);
  assert.equal(await first.notice(), '');
  await person.context.close();

  // The page that asked is loaded again while the agent works: the run ends with it, and the sentence stands alone.
  const other = await visitor(server);
  const tab = await other.open();
  await tab.say('check the prices');
  await tab.says('#working', 'The assistant is working on it.');
  // That is said before the request has left the page, and the sentence stands there when the server has it.
  await tab.page.waitForFunction(() => document.querySelectorAll('#said li').length === 1);
  await tab.reload();
  await tab.heard(1);
  assert.deepEqual([await tab.said(), await tab.working(), await tab.notice()], [['check the prices'], '', '']);
  await tab.say('check the prices');
  server.step(12);
  await tab.heard(3);
  assert.equal((await tab.said())[2], 'No price has changed this month.');
  await other.context.close();
  await server.stop();
});

test('the board: figures and a table from the store are in the first response, a press sorts, a press brings more rows, and a sentence is answered from the store', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.board);
  const reader = await visitor(server, { scripts: false });
  const plain = await reader.open();
  const names = page => page.locator('[data-a2ui-id="stations"] tbody th .a2ui-plain').allTextContents();
  assert.equal(await plain.page.locator('[data-a2ui-id="stations"] caption').count(), 1);
  assert.equal((await names(plain.page)).length, 10);
  assert.match(await plain.page.locator('[data-a2ui-id="rides"]').innerText(), /Rides today\s+8298/);
  assert.equal((await plain.page.locator('[data-a2ui-id="stations"] thead th[aria-sort="descending"]').textContent()).trim(), 'Rides today');

  const person = await visitor(server);
  const tab = await person.open();
  const { page } = tab;
  const busiest = await names(page);
  assert.deepEqual(busiest, await names(plain.page));
  // The page writes the numbers in the person's language, and works the change out itself.
  await page.waitForFunction(() => /8,298/.test(document.querySelector('[data-a2ui-id="rides"]').textContent));
  assert.match(await page.locator('[data-a2ui-id="rides"]').innerText(), /up 6\.4%/);
  // A press on a heading goes to the agent, and the rows come again from the store in that order.
  await page.getByRole('button', { name: 'Bicycles' }).click();
  const sorted = '[data-a2ui-id="stations"] thead :is(th[aria-sort="ascending"], th[aria-sort="descending"])';
  await page.waitForFunction(sorted => document.querySelector(sorted)?.textContent.includes('Bicycles'), sorted);
  const direction = await page.locator(sorted).getAttribute('aria-sort');
  const bicycles = await page.locator('[data-a2ui-id="stations"] tbody tr').evaluateAll(rows => rows.map(row => Number(row.children[2].querySelector('.a2ui-number').textContent)));
  assert.equal(bicycles.length, 10);
  assert.deepEqual(bicycles, [...bicycles].sort((one, other) => (direction === 'ascending' ? one - other : other - one)), direction);
  assert.notDeepEqual(await names(page), busiest);
  await tab.over();
  await page.getByRole('button', { name: 'Show more rows' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-a2ui-id="stations"] tbody tr').length === 20);
  assert.match(await page.locator('[data-a2ui-id="stations"]').innerText(), /20 of 36 rows/);

  await tab.say('which stations are empty');
  await tab.heard(2);
  await tab.says('#working', '');
  const first = (await names(page))[0];
  assert.equal((await tab.said())[1], `${first} has the fewest bicycles of the 36 stations. The table is in that order now.`);
  // A number is written by the page, in the person's language: beside it stands what the server wrote, which is hidden then.
  assert.equal(await page.locator('[data-a2ui-id="stations"] tbody tr').first().locator('td').nth(1).locator('.a2ui-number').textContent(), '0');
  await tab.say('what about mill lane');
  await tab.heard(4);
  assert.equal((await tab.said())[3], 'Mill Lane has had 53 rides today, and has 7 bicycles and 11 free docks now.');
  // The page itself takes no column that its table does not have: nothing goes to the agent. What the agent makes of
  // such a name from a page that was changed is a test of the server, below.
  const order = await names(page);
  await tab.over();
  const requests = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/agent') requests.push(request); });
  await page.locator('[data-a2ui-id="stations"] thead button').nth(1).evaluate(button => button.setAttribute('data-key', '__proto__'));
  await page.locator('[data-a2ui-id="stations"] thead button').nth(1).click();
  await tab.say('what about wharf yard');
  await tab.heard(6);
  assert.equal(requests.length, 1, 'the sentence, and no press');
  assert.deepEqual(await names(page), order);

  // The view is this operator's, and the records are everybody's: another one starts with the busiest.
  const other = await visitor(server);
  assert.deepEqual(await names((await other.open()).page), busiest);
  assert.deepEqual([...reader.problems, ...person.problems, ...other.problems], []);
  await Promise.all([reader.context.close(), person.context.close(), other.context.close()]);
  await server.stop();
});

test('the board: its server holds a column that a page names to the columns of the table', { timeout: 900_000 }, () => {
  const tests = run('cargo', ['test', '--locked', '--manifest-path', 'examples/agent-ui/Cargo.toml', '-p', 'forma-example-board'], ROOT, { CARGO_TARGET_DIR: targetDir() });
  assert.match(tests, /test agent::tests::a_column_is_one_of_the_table_or_none \.\.\. ok/);
  assert.match(tests, /test agent::tests::of_two_changes_at_the_same_moment_none_is_lost \.\.\. ok/);
});

test('of both examples the build has no complaint of its own, the page sends its script and nothing of itself, and until the script listens no button sends the form and Enter does nothing', { timeout: 900_000 }, async () => {
  for (const example of ['assistant', 'board']) {
    assert.match(printed[example], /Manifest written/, example);
    assert.doesNotMatch(printed[example], /BUILD-\d+|\bOVER\b/, example);
    const { routes } = JSON.parse(readFileSync(join(EXAMPLES, example, 'out/dist/manifest.json'), 'utf8'));
    assert.match(routes['/'].js[0], /^assistant\./, example);
    assert.deepEqual(routes['/'].js.filter(file => file.startsWith('page.')), [], example);
    const server = await serve(binaries[example]);
    const context = await browser.newContext();
    const page = await context.newPage();
    // A script that is late: it waits until the person has typed.
    let send;
    const late = new Promise(resolve => { send = resolve; });
    await page.route(/\/_assets\/assistant\./, async route => { await late; await route.continue(); });
    const asked = [];
    page.on('request', request => { if (request.isNavigationRequest() || new URL(request.url()).pathname === '/agent') asked.push(request.url()); });
    await page.goto(server.origin, { waitUntil: 'commit' });
    await page.locator('#words').fill('hello there');
    await page.keyboard.press('Enter');
    assert.equal(await page.getByRole('button', { name: 'Send' }).isDisabled(), true, example);
    assert.deepEqual([page.url(), asked], [`${server.origin}/`, [`${server.origin}/`]], example);
    send();
    await page.waitForSelector('.talk button:enabled');
    assert.equal(await page.locator('#words').inputValue(), 'hello there', example);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#said li').length === 2);
    // It empties the field when the answer has ended, after its words.
    await page.waitForFunction(() => document.querySelector('#words').value === '');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'words', `${example}: the focus stays in the field`);
    await context.close();
    await server.stop();
  }
});

test('on a phone with text of twice the size neither example scrolls sideways', { timeout: 900_000 }, async () => {
  for (const example of ['assistant', 'board']) {
    const server = await serve(binaries[example]);
    // Past the policy of the page, which would not let the test set a size.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, bypassCSP: true });
    const page = await context.newPage();
    await page.goto(server.origin);
    await page.waitForSelector('.talk button:enabled');
    await page.addStyleTag({ content: 'html { font-size: 200%; }' });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), '32px');
    if (example === 'assistant') {
      await page.getByRole('button', { name: 'Cancel Gym', exact: true }).click();
      await page.waitForSelector('#question button');
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, example);
    await context.close();
    await server.stop();
  }
});

test('on a phone a row that does not fit scrolls in itself, and the page of either example stays as wide as the screen', { timeout: 900_000 }, async () => {
  for (const example of ['assistant', 'board']) {
    const server = await serve(binaries[example]);
    const person = await visitor(server);
    const { page } = await person.open();
    const widths = [320, 390, 600];
    assert.deepEqual(await wideRow(page, widths), widths.map(width => [width, true]), example);
    await person.context.close();
    await server.stop();
  }
});

/** The key of the stand-in for a model. It opens nothing anywhere. */
const KEY = 'stand-in-key-that-opens-nothing';
let withModel;
/** The server of an example with a model that answers so. */
async function serveWithModel(example, answer) {
  withModel ??= build(['forma-example-assistant/model', 'forma-example-board/model']);
  await model?.stop();
  model = await startModel({ key: KEY, answer });
  return serve(withModel[example], { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: model.origin });
}
/** Everything that the model was sent in the last request, in the order it stands there. */
const told = () => model.requests.at(-1).body.messages.flatMap(({ content }) => content.map(block => block.text ?? JSON.stringify(block)));

test('the assistant takes a model the way the starter does, and has it write the second screen: the application places the names and the sums, and the model is told their shape and no value, beside what was said in the thread', { timeout: 900_000 }, async () => {
  const drawn = JSON.stringify({ components: [
    { id: 'root', component: 'Column', children: ['title', 'lines', 'all', 'close'] },
    { id: 'title', component: 'Text', text: 'Written by the stand-in' },
    { id: 'lines', component: 'List', children: { path: '/app/subscriptions', componentId: 'line' } },
    { id: 'line', component: 'Row', children: ['name', 'year'] },
    { id: 'name', component: 'Text', text: { '@path': 'name' } },
    { id: 'year', component: 'Text', text: { '@path': 'year' } },
    { id: 'all', component: 'Text', text: { '@path': '/app/all_of_them' } },
    { id: 'close', component: 'Button', child: 'close_label', action: { event: { name: 'year_done' } } },
    { id: 'close_label', component: 'Text', text: 'Done' },
  ] });
  const server = await serveWithModel('assistant', () => ({ input: drawn }));
  const person = await visitor(server);
  const tab = await person.open();
  const rows = await tab.lines('plans');
  await tab.say('what does a year cost');
  await tab.says('#working', 'The assistant is working on it.');
  await tab.over();
  assert.deepEqual(await tab.lines('year'), ['Written by the stand-in', 'Gym', '348.00', 'Films', '167.88', 'Music', '131.88', 'News', '96.00', 'Cloud storage', '35.88', '779.64', 'Done']);
  assert.deepEqual(await tab.lines('plans'), rows, 'the first screen stays');
  assert.match(model.requests[0].body.system, /subscriptions/);
  assert.match(told().join('\n'), /subscriptions/);
  for (const kept of ['Gym', 'Cloud storage', '348.00', '779.64']) assert(!JSON.stringify(model.requests[0].body).includes(kept), kept);
  await tab.page.getByRole('button', { name: 'Done' }).click();
  await tab.page.waitForFunction(() => document.querySelector('[data-a2ui-surface="year"]') === null);
  assert.equal(model.requests.length, 1, 'the press is the application\'s own');

  // Later in the thread the model reads what was said, also a name and a sum in a sentence of the assistant. What is
  // placed for it is still a shape.
  await tab.say('cancel the gym');
  await tab.says('#question', QUESTION);
  await tab.press('Yes, cancel it');
  await tab.heard(3);
  await tab.say('what does a year cost');
  await tab.page.waitForSelector('[data-a2ui-surface="year"]');
  await tab.over();
  assert.equal((await tab.lines('year')).at(-2), '431.64');
  assert.equal(model.requests.length, 2);
  assert(told().includes('Gym is cancelled. You pay 35.97 a month now.'));
  for (const kept of ['Films', 'Cloud storage', '167.88', '431.64']) assert(!JSON.stringify(model.requests[1].body).includes(kept), kept);
  assert(!server.output().includes(KEY));
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('the board with a model draws with both catalogs under the question, from what the application placed: the model is told no cell and no number, and an answer never stands under a later question, and one that stays wrong leaves the board as it was', { timeout: 900_000 }, async () => {
  // A model that writes a row itself, each time it is asked.
  const wrong = JSON.stringify({ components: [{ id: 'root', component: 'Table', title: 'Mine', data: { columns: [{ key: 'station', label: 'Station' }], rows: 'all of them' } }] });
  let isWrong = false;
  let held; // what the model waits for before it says anything
  const server = await serveWithModel('board', async () => {
    await held;
    return { input: isWrong ? wrong : BOARD_ANSWER };
  });
  const person = await visitor(server);
  const tab = await person.open();
  const { page } = tab;
  // The first response is the board, as without a model, and nobody has asked for anything.
  const stations = '[data-a2ui-surface="board"] [data-a2ui-id="stations"] tbody';
  assert.equal(await page.locator(`${stations} tr`).count(), 10);
  assert.equal(model.requests.length, 0);
  // Every station and every number of the store, as the board itself shows them to a person.
  for (const rows of [20, 30, 36]) {
    await tab.over();
    await page.getByRole('button', { name: 'Show more rows' }).click();
    await page.waitForFunction(([stations, rows]) => document.querySelectorAll(`${stations} tr`).length === rows, [stations, rows]);
  }
  await tab.over();
  assert.equal(model.requests.length, 0, 'a press on the board is answered by the store');
  const names = await page.locator(`${stations} th .a2ui-plain`).allTextContents();
  const rides = await page.locator(`${stations} tr`).evaluateAll(rows => rows.map(row => row.children[1].querySelector('.a2ui-number').textContent));
  assert.deepEqual([names.length, rides.length], [36, 36]);
  const sums = ['8298', '7800', '326']; // the rides of today and of yesterday, and the bicycles
  for (const sum of sums) assert((await page.locator('[data-a2ui-surface="board"]').innerText()).replaceAll(',', '').includes(sum), sum);
  const board = await tab.lines('board');

  await tab.say('where do I take bicycles first');
  await tab.says('#working', 'The assistant is working on it.');
  await tab.over();
  await tab.says('#working', '');
  const answer = page.locator('#answer [data-a2ui-surface="answer"]');
  assert.equal(await answer.getByRole('heading', { name: 'Where to take bicycles', level: 2 }).count(), 1);
  assert.match(await answer.locator('[data-a2ui-id="bicycles"]').innerText(), /Bicycles at all stations\s+\d+/);
  const fewest = await answer.locator('tbody tr').evaluateAll(rows => rows.map(row => [row.children[0].querySelector('.a2ui-plain').textContent, Number(row.children[1].querySelector('.a2ui-number').textContent)]));
  assert.equal(fewest.length, 5);
  assert(fewest.every(([name]) => names.includes(name)));
  assert.deepEqual(fewest.map(([, bikes]) => bikes), fewest.map(([, bikes]) => bikes).sort((one, other) => one - other));
  assert.deepEqual(await tab.lines('board'), board, 'the board stays as it is');
  assert.deepEqual(await tab.said(), ['where do I take bicycles first']);

  // What the model was told: both catalogs, what was asked, and one line for each thing that was placed.
  const [{ body }] = model.requests;
  for (const known of ['bicycle hire', 'TextField {', 'Table {', 'Figure {']) assert(body.system.includes(known), known);
  assert.equal(told()[0], 'where do I take bicycles first');
  const placed = told().join('\n').split('\n').filter(line => line.startsWith('/app/'));
  assert.deepEqual(placed.map(line => line.split(',')[0]), ['/app/bikes: Figure', '/app/busiest: Dataset', '/app/empty: Dataset', '/app/full: Dataset', '/app/rides: Figure']);
  assert(readFileSync(join(EXAMPLES, 'board/README.md'), 'utf8').includes(`\n${placed[2]}\n`), `the README shows the line: ${placed[2]}`);
  /** No name of a station, and no number that has three digits or more, which nothing else in a request has by chance. */
  const isKept = sent => {
    const all = JSON.stringify(sent.messages);
    for (const kept of [...names, ...rides.filter(ride => ride.length > 2), ...sums]) assert(!all.includes(kept), kept);
    for (const name of names) assert(!sent.system.includes(name), name);
  };
  isKept(body);

  // Loaded again: the board is in the first response, and the answer comes with the thread to the place under the question.
  const before = await tab.lines('answer');
  await tab.reload();
  await answer.locator('tbody tr').first().waitFor();
  assert.deepEqual(await tab.lines('answer'), before);
  // And in the width of a telephone nothing scrolls sideways but the table itself.
  const wide = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await page.setViewportSize(wide);
  await tab.over();

  // The next question: the answer to the one before is gone while the model has not said a word yet.
  isWrong = true;
  const { promise, resolve: release } = Promise.withResolvers();
  held = promise;
  await tab.say('and which are full');
  await answer.waitFor({ state: 'detached' });
  await tab.says('#working', 'The assistant is working on it.');
  assert.deepEqual(await tab.said(), ['where do I take bicycles first', 'and which are full']);
  // And its own answer stays wrong: asked again twice, then the person is told. No answer stands there, and the board stays.
  release();
  await page.waitForFunction(() => document.querySelector('#notice').textContent.startsWith('The assistant could not finish.'));
  assert.equal(model.requests.length, 4);
  for (const { body } of model.requests) isKept(body);
  assert.deepEqual([await answer.count(), await tab.lines('board')], [0, board]);
  assert.equal(await page.locator('#words').inputValue(), 'and which are full');

  // It does not come back with the thread either, and the next question that is answered has its answer there.
  await tab.over();
  await tab.reload();
  await tab.over();
  assert.equal(await answer.count(), 0);
  isWrong = false;
  await tab.say('where do I take bicycles first');
  await answer.locator('tbody tr').first().waitFor();
  await tab.over();
  assert.deepEqual(await tab.lines('answer'), before);
  assert(!server.output().includes(KEY));
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

// These are lines that people copy. The starter has the same test, and each newer Clippy knows more.
test('cargo clippy has nothing to say of the servers that the READMEs quote, and none of them silences it for a line that people copy', { timeout: 900_000 }, () => {
  const servers = { 'examples/agent-ui/Cargo.toml': ['forma-example-assistant', 'forma-example-board'], 'e2e/Cargo.toml': ['forma-e2e-served-page'] };
  // The served page embeds its build. For Clippy an empty one will do.
  mkdirSync(join(ROOT, 'e2e/agent-ui/served-page/out/dist'), { recursive: true });
  for (const [manifest, names] of Object.entries(servers)) {
    run('cargo', ['clippy', '--locked', '--manifest-path', manifest, ...names.flatMap(name => ['-p', name]), '--all-features', '--all-targets', '--', '-D', 'warnings'], ROOT, { CARGO_TARGET_DIR: targetDir() });
  }
  for (const path of ['examples/agent-ui/assistant', 'examples/agent-ui/board', 'e2e/agent-ui/served-page']) {
    const source = readFileSync(join(ROOT, path, 'server/src/main.rs'), 'utf8');
    assert.match(source, /page: &\|ctx\| Ok\(/, path);
    assert.doesNotMatch(source, /result_large_err/, path);
  }
});

test('the README of each example names files that are there, and the one above them says which to open', () => {
  for (const file of ['README.md', 'assistant/README.md', 'board/README.md']) {
    const text = readFileSync(join(file === 'README.md' ? join(ROOT, 'examples') : EXAMPLES, file), 'utf8');
    const folder = file === 'README.md' ? join(ROOT, 'examples') : join(EXAMPLES, file, '..');
    const links = [...text.matchAll(/\]\((?!https?:)([^)#]+)(?:#[^)]*)?\)/g)].map(([, path]) => path);
    assert(links.length > 0, file);
    for (const link of links) assert(existsSync(join(folder, link)), `${file}: ${link}`);
    // Each excerpt is taken from a file of the example, or is a command that this test ran.
    for (const [, language, excerpt] of text.matchAll(/^```(\w+)\n([^]*?)^```$/gm)) {
      // The line that a model is told is held by the test of the board with a model.
      if (language === 'bash' || language === 'text') continue;
      const sources = ['assistant/server/src/agent.rs', 'board/server/src/agent.rs', 'assistant/src/assistant.ts', 'board/src/assistant.ts', 'board/build.mjs'].map(source => readFileSync(join(EXAMPLES, source), 'utf8'));
      assert(sources.some(source => source.includes(excerpt)), `${file}: not in any file:\n${excerpt}`);
    }
  }
});
