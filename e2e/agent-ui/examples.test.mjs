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

/** A component that has no other one in it. */
const LEAF = '[data-a2ui-id]:not(:has([data-a2ui-id]))';
let visitors = 0;
/** A person with a browser of their own, who is somebody to the server by a cookie. `open()` is a tab. */
async function visitor(server, { scripts = true, name = `person-${visitors += 1}`, ...options } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: scripts, ...options });
  await context.addCookies([{ name: 'visitor', value: name, url: server.origin }]);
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
      /** Waits until this many things were said, and to their end: the line of an answer comes with its first words. */
      heard: async count => { await page.waitForFunction(count => document.querySelectorAll('#said li').length === count, count); await over(); },
      /** Waits until the field is empty. The page empties it when the answer has ended, and the words of the answer are there before that. */
      taken: () => page.waitForFunction(() => document.querySelector('#words').value === ''),
      notice: () => text('#notice'), working: () => text('#working'),
      /** Waits until an element of the page says this. */
      says: (id, words) => page.waitForFunction(([id, words]) => document.querySelector(id).textContent === words, [id, words]),
      /** What the form of a question says and what stands on its buttons, or nothing when none is asked. */
      question: async () => (await page.locator(`#question ${LEAF}`).allTextContents()).join(''),
      /** Waits until the form says this. */
      asks: words => page.waitForFunction(([leaf, words]) => [...document.querySelectorAll(`#question ${leaf}`)].map(each => each.textContent).join('') === words, [LEAF, words]),
      /** The lines of a surface, or nothing when the page does not have it. */
      lines: surface => page.locator(`[data-a2ui-surface="${surface}"] ${LEAF}`).allTextContents(),
      reload: async () => { await page.reload(); await page.waitForSelector('.talk button:enabled'); },
    };
  }
  return { name, context, open, problems };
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
  assert.equal(await question.locator('[role="status"]').count(), 1);
  const box = child => question.evaluate((place, child) => {
    const added = place.appendChild(document.createElement(child));
    const { display, borderTopWidth, paddingTop } = getComputedStyle(place);
    added.remove();
    return [display, borderTopWidth, paddingTop];
  }, child);
  assert.deepEqual([await box('div'), await box('button')], [['flex', '0px', '0px'], ['flex', '1px', '12px']]);
  await tab.page.getByRole('button', { name: 'Cancel Films', exact: true }).click();
  await tab.asks('Cancel Films? It ends today and cannot be brought back.Yes, cancel itNo, keep it');
  assert.equal(await question.isVisible(), true);
  const looks = name => tab.page.getByRole('button', { name }).evaluate(button => { const { fontFamily, fontSize, color } = getComputedStyle(button); return [fontFamily, fontSize, color]; });
  assert.deepEqual(await looks('No, keep it'), await looks('Send'), 'the buttons of the question look like the page');
  // The form has a frame, so the place has none around it.
  assert.deepEqual(await question.evaluate(place => { const { borderTopWidth, paddingTop } = getComputedStyle(place); return [borderTopWidth, paddingTop]; }), ['0px', '0px']);
  // Until the answer nothing else goes to the agent, and the person is told why.
  await tab.say('what does a year cost');
  await tab.says('#notice', 'The assistant has a question. Answer it first.');
  assert.equal(await tab.page.locator('#words').inputValue(), 'what does a year cost');
  await tab.press('No, keep it');
  await tab.heard(1);
  assert.deepEqual([await tab.question(), await question.getByRole('button').count()], ['', 0]);
  assert.deepEqual(await tab.said(), ['Films stays as it is.']);
  assert.equal((await tab.lines('plans'))[0], '5 subscriptions, 64.97 a month');
  // The sentence that waited in the field. What a year costs is another sum after the yes, so that screen goes with it.
  await tab.page.locator('#words').press('Enter');
  await tab.page.getByRole('button', { name: 'Done' }).waitFor();
  assert.deepEqual(await tab.lines('year'), YEAR);
  await tab.over();
  await tab.page.getByRole('button', { name: 'Cancel Films', exact: true }).click();
  await tab.press('Yes, cancel it');
  await tab.heard(3);
  assert.equal((await tab.said())[2], 'Films is cancelled. You pay 50.98 a month now.');
  assert.equal((await tab.lines('plans'))[0], '4 subscriptions, 50.98 a month');
  assert.deepEqual(await tab.lines('year'), []);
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
  await first.asks(QUESTION);
  assert.deepEqual(await first.said(), ['cancel the gym']);

  await first.reload();
  await first.asks(QUESTION);
  await first.page.goto('about:blank');
  await first.page.goBack();
  await first.asks(QUESTION);
  assert.deepEqual(await first.said(), ['cancel the gym']);
  assert.equal((await first.lines('plans')).length, 21, 'nothing is cancelled before the answer');
  const second = await person.open();
  await second.asks(QUESTION);

  // The second tab says yes. The first one still shows the question: no page is told of another.
  await second.press('Yes, cancel it');
  await second.heard(2);
  assert.equal((await second.lines('plans'))[0], '4 subscriptions, 35.97 a month');
  assert.equal(await first.question(), QUESTION);
  // Another answer from the first tab is refused, and the person is told. Nothing is done for it.
  await first.press('No, keep it');
  await first.says('#notice', 'This question is not open any more.Load the page again');
  assert.equal(await first.question(), '');
  await first.reload();
  await first.heard(2);
  assert.deepEqual(await first.said(), ['cancel the gym', 'Gym is cancelled. You pay 35.97 a month now.']);
  assert.equal((await first.lines('plans'))[0], '4 subscriptions, 35.97 a month');

  // The same answer from an older tab is taken, and is none: nothing is done twice, and the tab is shown the screen as it is.
  const again = await visitor(server);
  const [older, newer] = [await again.open(), await again.open()];
  await older.say('cancel the gym');
  await older.asks(QUESTION);
  await newer.reload();
  await newer.asks(QUESTION);
  await newer.press('Yes, cancel it');
  await newer.heard(2);
  await older.press('Yes, cancel it');
  await older.page.waitForFunction(() => document.querySelector('[data-a2ui-id="sum"]').textContent === '4 subscriptions, 35.97 a month');
  await older.asks('');
  await older.reload();
  await older.heard(2);
  assert.deepEqual(await older.said(), ['cancel the gym', 'Gym is cancelled. You pay 35.97 a month now.'], 'nothing was said or done for the second yes');
  assert.deepEqual(again.problems, []);
  await again.context.close();
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('the assistant: an answer whose response was lost is not certain, and the same answer again does nothing twice', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant);
  const person = await visitor(server);
  const tab = await person.open();
  await tab.say('cancel the gym');
  await tab.asks(QUESTION);
  // The server takes the yes and does what it allows. Its response is lost on the way to the page.
  let lost = 0;
  await tab.page.route(`${server.origin}/agent`, async route => {
    if (lost > 0 || !route.request().postData()?.includes('"resume"')) return route.continue();
    lost += 1;
    await route.fetch();
    return route.abort('connectionreset');
  });
  await tab.press('Yes, cancel it');
  // Nobody is told that the assistant did not get it, or to try again: the gym is cancelled already.
  await tab.says('#notice', 'The connection was lost. Look at the page before you try again.Load the page again');
  const above = tab.page.locator('#question .a2ui-questions-text');
  assert.equal(await above.textContent(), 'It is not certain that your answer arrived. Look at the page before you send it again.');
  assert.equal((await tab.lines('plans'))[0], '5 subscriptions, 64.97 a month', 'the page has not heard of it');
  assert.equal(lost, 1);

  // The person sends the same answer again. The thread has it already, and what was done is not done a second time:
  // the page is shown the screen as it is, and what was said of it once.
  await tab.press('Yes, cancel it');
  await tab.page.waitForFunction(() => document.querySelector('[data-a2ui-id="sum"]').textContent === '4 subscriptions, 35.97 a month');
  await tab.asks('');
  await tab.heard(2);
  assert.deepEqual(await tab.said(), ['cancel the gym', 'Gym is cancelled. You pay 35.97 a month now.']);
  assert.deepEqual([await tab.notice(), await above.textContent()], ['', '']);
  // The sum is the line that an answer changes, so it is one that is read out.
  assert.equal(await tab.page.locator('[data-a2ui-id="sum"]').getAttribute('aria-live'), 'polite');
  await tab.reload();
  await tab.heard(2);
  assert.equal((await tab.lines('plans'))[0], '4 subscriptions, 35.97 a month');
  // The browser says of the lost response what it says of every request that failed.
  assert.deepEqual(person.problems.filter(problem => !/Failed to load resource|ERR_CONNECTION_RESET/.test(problem)), []);
  await person.context.close();
  await server.stop();
});

test('the assistant: a sentence in a tab that did not know of the question stays with the person, and one that comes with an answer is answered too', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant);
  const person = await visitor(server);
  const [first, silent] = [await person.open(), await person.open()];
  await first.say('cancel the gym');
  await first.asks(QUESTION);
  // The other tab was open before that. The server asks it the question, and keeps nothing of what it said.
  await silent.say('hello');
  await silent.asks(QUESTION);
  await silent.says('#notice', 'The assistant has a question. Answer it first.');
  assert.deepEqual([await silent.page.locator('#words').inputValue(), await silent.said()], ['hello', []]);
  await silent.press('No, keep it');
  await silent.heard(1);
  assert.deepEqual([await silent.said(), await silent.notice()], [['Gym stays as it is.'], '']);
  await silent.page.locator('#words').press('Enter');
  await silent.heard(3);
  await silent.taken();
  assert.deepEqual((await silent.said()).slice(1).map(words => words.slice(0, 16)), ['hello', 'I can cancel a s']);

  // Another client than this package's sends the words with the answer, as the standard has it.
  await silent.say('cancel the films');
  await silent.asks('Cancel Films? It ends today and cannot be brought back.Yes, cancel itNo, keep it');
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

/** Half an hour before midnight on 10 January 2027, by the clock of the server: in UTC, whatever the clock of the page says. */
const NOW = { NOW: String(Date.UTC(2027, 0, 10, 23, 30) / 1000) };
const FIELDS = 'UntilFrom 2027-01-11 to 2028-01-10Why (optional)I am awayIt costs too muchI do not use itNo answerPause itNo, keep it';
const PAUSE = `Pause Gym until which day?${FIELDS}`;
// By their names: "after today" would be untrue for who has the tenth still, when the server has the eleventh.
const ONCE_MORE = `Only a day from 2027-01-11 to 2028-01-10 can be taken. ${PAUSE}`;
/** What stands in the form: the day, and the reason that is picked. */
const entered = tab => tab.page.evaluate(() => [document.querySelector('#question input[type="date"]').value, document.querySelector('#question label:has(:checked)').textContent]);
/** The first line of the list, and what stands beside the gym. */
const gym = async tab => (await tab.lines('plans')).filter((_, at) => at === 0 || at === 2);
/**
 * Types a day into the field that has the focus, part by part in the order in which the field shows them. That is the
 * order of the language that the browser itself has, and the `locale` of a context does not change it.
 */
async function typeDay(page, day) {
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable');
  const { nodes } = await session.send('DOM.getFlattenedDocument', { depth: -1, pierce: true });
  await session.detach();
  const order = nodes.flatMap(({ attributes = [] }) => /-webkit-datetime-edit-(year|month|day)-field/.exec(attributes.join(' '))?.[1] ?? []);
  assert.deepEqual([...order].sort(), ['day', 'month', 'year']);
  const [year, month, date] = day.split('-');
  // After the last digit of a part the field goes on to the next one by itself.
  await page.keyboard.type(order.map(part => ({ year, month, day: date })[part]).join(''));
}

test('the assistant: it pauses a subscription until a day that a form asks for, says at the field what is missing, asks once more for a day that it does not take, and the list and both sums leave the pause out', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, NOW);
  // Where it is the eleventh already. What goes out is the day that was picked. The language is the one that the page is
  // told: the field shows a day in the order of the browser's own.
  const person = await visitor(server, { locale: 'de-DE', timezoneId: 'Pacific/Auckland' });
  const tab = await person.open();
  await tab.over();
  await tab.page.getByRole('button', { name: 'Pause Gym', exact: true }).click();
  await tab.asks(PAUSE);
  assert.deepEqual(await entered(tab), ['', 'No answer']);

  // Without a day nothing goes out, and the field says what is missing.
  const sent = [];
  tab.page.on('request', request => { if (new URL(request.url()).pathname === '/agent') sent.push(request.postDataJSON().resume); });
  await tab.press('Pause it');
  await tab.page.getByText('Please answer this.').waitFor();
  assert.equal(await tab.page.evaluate(() => document.activeElement.type), 'date', 'the person is taken to the field');
  assert.deepEqual(sent, []);

  // The form knows what a day is, and the server which ones it takes: none that is over, not today, none after a year.
  await tab.page.getByLabel('It costs too much').check();
  for (const day of ['2026-12-01', '2027-01-10', '2028-01-11', '2029-03-24']) {
    await tab.page.getByLabel('Until').fill(day);
    const before = await tab.page.locator('#question section').getAttribute('data-a2ui-surface');
    await tab.press('Pause it');
    await tab.page.waitForFunction(before => document.querySelector('#question section')?.dataset.a2uiSurface !== before, before);
    await tab.asks(ONCE_MORE);
    assert.deepEqual(await entered(tab), [day, 'It costs too much'], 'what was entered stands there again');
    assert.deepEqual(await gym(tab), ['5 subscriptions, 64.97 a month', '29.00']);
  }
  assert.deepEqual(sent.map(([{ payload }]) => payload.day), ['2026-12-01', '2027-01-10', '2028-01-11', '2029-03-24']);
  assert.deepEqual(await tab.said(), []);
  await tab.page.getByLabel('Until').fill('2027-03-24');
  await tab.press('Pause it');
  await tab.heard(1);
  assert.deepEqual(await tab.said(), ['Gym is paused until 2027-03-24. The reason: It costs too much. You pay 35.97 a month now.']);
  assert.equal(await tab.question(), '');
  assert.deepEqual(await gym(tab), ['5 subscriptions, 35.97 a month', 'paused until 2027-03-24']);

  // A year from now has 73 days without the gym.
  await tab.say('what does a year cost');
  await tab.page.getByRole('button', { name: 'Done' }).waitFor();
  const sums = async () => (await tab.lines('year')).filter(line => /^(?:Gym|All)/.test(line));
  assert.deepEqual(await sums(), ['Gym: 278.40', 'All of them: 710.04']);

  // In words, with another day in place of the first one, the last that there is, and without a reason. A no changes
  // nothing. After a yes the sums of the year are old ones, so that screen goes, and no reload brings it back.
  await tab.say('pause the gym');
  await tab.asks(PAUSE);
  await tab.press('No, keep it');
  await tab.heard(4);
  assert.equal((await tab.said())[3], 'Gym stays as it is.');
  assert.deepEqual(await sums(), ['Gym: 278.40', 'All of them: 710.04']);
  assert.deepEqual(await gym(tab), ['5 subscriptions, 35.97 a month', 'paused until 2027-03-24']);
  await tab.say('pause the gym');
  await tab.asks(PAUSE);
  await tab.page.getByLabel('Until').fill('2028-01-10');
  await tab.press('Pause it');
  await tab.heard(6);
  assert.equal((await tab.said())[5], 'Gym is paused until 2028-01-10. You pay 35.97 a month now.');
  assert.deepEqual(await tab.lines('year'), []);
  await tab.reload();
  await tab.heard(6);
  assert.deepEqual(await tab.lines('year'), []);

  // The first response has the pause, so a page without scripts shows it. What is asked needs the script.
  const reader = await visitor(server, { scripts: false, name: person.name });
  const plain = await reader.open();
  assert.deepEqual(await gym(plain), ['5 subscriptions, 35.97 a month', 'paused until 2028-01-10']);
  assert.equal(await plain.page.getByRole('button', { name: 'Pause Gym', exact: true }).count(), 1);
  assert.deepEqual([...reader.problems, ...person.problems], []);
  await Promise.all([reader.context.close(), person.context.close()]);
  await server.stop();
});

test('the assistant: the server holds what comes back to what it asked, whatever the page took', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, NOW);
  const person = await visitor(server);
  const tab = await person.open();
  await tab.say('pause the gym');
  await tab.asks(PAUSE);
  /** Presses the button, and changes on its way what the form sends. */
  const press = async change => {
    await tab.page.getByLabel('Until').fill('2027-03-24');
    await tab.page.getByLabel('I am away').check();
    const before = await tab.page.locator('#question section').getAttribute('data-a2ui-surface');
    await tab.page.route('**/agent', route => {
      const body = route.request().postDataJSON();
      assert.deepEqual(body.resume[0].payload, { day: '2027-03-24', reason: 'I am away' });
      change(body.resume[0]);
      return route.continue({ postData: JSON.stringify(body) });
    }, { times: 1 });
    await tab.press('Pause it');
    await tab.page.waitForFunction(before => document.querySelector('#question section')?.dataset.a2uiSurface !== before, before);
  };
  const AWAY = ['', 'I am away'];
  const NOTHING = ['', 'No answer'];
  for (const [change, words, stands] of [
    // A day that is over stands there again. What is no day cannot, and the reason does.
    [entry => { entry.payload.day = '2026-02-28'; }, ONCE_MORE, ['2026-02-28', 'I am away']],
    [entry => { entry.payload.day = '2027-02-29'; }, ONCE_MORE, AWAY],
    [entry => { entry.payload.day = '2027-3-24'; }, ONCE_MORE, AWAY],
    [entry => { entry.payload.day = 'soon'; }, ONCE_MORE, AWAY],
    // What no form sends is as if nothing had been entered.
    [entry => { entry.payload.day = `2027-03-24${' '.repeat(50_000)}`; }, PAUSE, AWAY],
    [entry => { entry.payload.day = 20270324; }, PAUSE, AWAY],
    [entry => { entry.payload = ['2027-03-24']; }, PAUSE, NOTHING],
    [entry => { delete entry.payload; }, PAUSE, NOTHING],
    [entry => { entry.payload = { day: 'soon', reason: 'Because' }; }, ONCE_MORE, NOTHING],
  ]) {
    await press(change);
    await tab.asks(words);
    assert.deepEqual(await entered(tab), stands, String(change));
    assert.deepEqual(await gym(tab), ['5 subscriptions, 64.97 a month', '29.00'], String(change));
  }
  // Which subscription it is, is what the server kept with the question. A reason that is none of the three is none.
  await press(entry => { Object.assign(entry.payload, { reason: 'Because', name: 'Films' }); entry.metadata = { name: 'Films' }; });
  await tab.heard(2);
  assert.deepEqual(await tab.said(), ['pause the gym', 'Gym is paused until 2027-03-24. You pay 35.97 a month now.']);
  assert.deepEqual(await gym(tab), ['5 subscriptions, 35.97 a month', 'paused until 2027-03-24']);
  const tests = run('cargo', ['test', '--locked', '--manifest-path', 'examples/agent-ui/Cargo.toml', '-p', 'forma-example-assistant'], ROOT, { CARGO_TARGET_DIR: targetDir() });
  assert.match(tests, /test tests::a_subscription_counts_again_on_the_day_until_which_it_was_paused \.\.\. ok/);
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('the assistant: a form that is half filled in comes back empty after a reload, after Back and in a second tab, and what was sent and not taken comes back with it', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, NOW);
  const person = await visitor(server);
  const first = await person.open();
  await first.say('pause the gym');
  const fill = async (tab, day) => {
    await tab.page.getByLabel('Until').fill(day);
    await tab.page.getByLabel('I am away').check();
    assert.deepEqual(await entered(tab), [day, 'I am away']);
  };
  for (const leave of [first.reload, async () => { await first.page.goto('about:blank'); await first.page.goBack(); }]) {
    await first.asks(PAUSE);
    await fill(first, '2027-03-24');
    await leave();
    await first.asks(PAUSE);
    assert.deepEqual(await entered(first), ['', 'No answer']);
  }
  // A second tab has the question and nothing of what stands in the first one, which keeps it.
  await fill(first, '2027-03-24');
  const second = await person.open();
  await second.asks(PAUSE);
  assert.deepEqual([await entered(second), await entered(first)], [['', 'No answer'], ['2027-03-24', 'I am away']]);

  // A day that was sent and not taken is with the question, which is a new one: every page that is loaded has it.
  await fill(second, '2026-12-01');
  await second.press('Pause it');
  await second.asks(ONCE_MORE);
  await second.reload();
  await second.asks(ONCE_MORE);
  assert.deepEqual(await entered(second), ['2026-12-01', 'I am away']);
  // The first tab still shows the question before that. Its answer does not count, and the new question comes with what
  // the person does next there.
  await first.press('Pause it');
  await first.says('#notice', 'This question is not open any more.Load the page again');
  await first.asks('');
  await first.say('hello');
  await first.asks(ONCE_MORE);
  assert.deepEqual([await entered(first), await first.page.locator('#words').inputValue()], [['2026-12-01', 'I am away'], 'hello']);
  await fill(first, '2027-03-24');
  await first.press('Pause it');
  await first.heard(2);
  assert.deepEqual(await first.said(), ['pause the gym', 'Gym is paused until 2027-03-24. The reason: I am away. You pay 35.97 a month now.']);
  assert.equal(await first.page.locator('#words').inputValue(), 'hello');
  await second.reload();
  await second.heard(2);
  assert.deepEqual([await second.question(), await gym(second)], ['', ['5 subscriptions, 35.97 a month', 'paused until 2027-03-24']]);
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('the assistant: a person pauses a subscription with the keyboard alone, and is back where they were', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, NOW);
  const person = await visitor(server);
  const tab = await person.open();
  const { keyboard } = tab.page;
  /** What has the focus: its label for a screen reader, or its words, or what kind of field it is. */
  const at = () => tab.page.evaluate(() => { const { ariaLabel, textContent, type } = document.activeElement; return ariaLabel ?? (textContent || type); });
  const go = async to => { for (let presses = 0; await at() !== to; presses += 1) { assert(presses < 12, `${to} was not reached, but ${await at()}`); await keyboard.press('Tab'); } };
  await tab.over();
  await go('Pause Gym');
  await keyboard.press('Enter');
  await tab.asks(PAUSE);
  await tab.over();
  assert.equal(await at(), 'The assistant asks', 'the focus is at the question');
  await tab.page.waitForTimeout(600);
  await go('Pause it');
  await keyboard.press('Enter');
  await tab.page.getByText('Please answer this.').waitFor();
  assert.equal(await at(), 'date');
  await typeDay(tab.page, '2027-01-10');
  await go('radio');
  await keyboard.press('ArrowDown');
  await go('Pause it');
  await keyboard.press('Space');
  await tab.asks(ONCE_MORE);
  const [typed, reason] = await entered(tab);
  assert.equal(typed, '2027-01-10');
  await tab.over();
  await tab.page.waitForTimeout(600);
  await go('date');
  await typeDay(tab.page, '2027-03-24');
  assert.deepEqual(await entered(tab), ['2027-03-24', reason]);
  await go('Pause it');
  await keyboard.press('Enter');
  await tab.heard(1);
  assert.equal((await tab.said())[0], `Gym is paused until 2027-03-24. The reason: ${reason}. You pay 35.97 a month now.`);
  await tab.page.waitForFunction(() => document.activeElement.ariaLabel === 'Pause Gym');
  assert.deepEqual(person.problems, []);
  await person.context.close();
  await server.stop();
});

test('the assistant: on a phone with text of twice the size the form is as wide as the screen at the most, and every field and button of it can be used', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, NOW);
  const person = await visitor(server, { viewport: { width: 390, height: 844 }, bypassCSP: true, hasTouch: true });
  const tab = await person.open();
  await tab.page.addStyleTag({ content: 'html { font-size: 200%; }' });
  await tab.over();
  await tab.page.getByRole('button', { name: 'Pause Gym', exact: true }).tap();
  await tab.asks(PAUSE);
  const wide = () => tab.page.evaluate(() => {
    const beyond = [...document.querySelectorAll('#question :is(input, button, label, span, legend)')].filter(each => { const { left, right } = each.getBoundingClientRect(); return left < 0 || right > 390; });
    return [document.documentElement.scrollWidth, beyond.length];
  });
  assert.deepEqual(await wide(), [390, 0]);
  await tab.page.getByLabel('Until').fill('2027-01-10');
  await tab.page.getByText('I am away').tap();
  await tab.press('Pause it');
  await tab.asks(ONCE_MORE);
  assert.deepEqual([await wide(), await entered(tab)], [[390, 0], ['2027-01-10', 'I am away']]);
  await tab.page.getByLabel('Until').fill('2027-03-24');
  await tab.press('Pause it');
  await tab.heard(1);
  assert.equal(await tab.page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.deepEqual(await gym(tab), ['5 subscriptions, 35.97 a month', 'paused until 2027-03-24']);
  // With text of the usual size too, no button of a row stands on a line without the other one.
  await tab.reload();
  const top = name => tab.page.getByRole('button', { name, exact: true }).evaluate(button => button.getBoundingClientRect().top);
  for (const name of ['Gym', 'Films', 'Music', 'News', 'Cloud storage']) assert.equal(await top(`Cancel ${name}`), await top(`Pause ${name}`), name);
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

test('the assistant: a second tab whose request for the screen meets the run of the first has what was said in that run too, when it has ended', { timeout: 900_000 }, async () => {
  const server = await serve(binaries.assistant, {}, { stepped: true });
  const person = await visitor(server);
  const first = await person.open();
  await first.say('hello');
  await first.heard(2);
  // The thread comes, and before the request for the screen goes out the first tab asks for something that takes long.
  let asked = 0;
  await person.context.route('**/agent', async route => {
    const { forma } = route.request().postDataJSON().forwardedProps;
    if (forma.paint && (asked += 1) === 1) {
      await first.say('check the prices');
      await first.says('#working', 'The assistant is working on it.');
      await first.page.waitForFunction(() => document.querySelectorAll('#said li').length === 3);
    }
    await route.continue();
  });
  const second = await person.open();
  await second.says('#notice', STILL);
  assert.equal((await second.said()).length, 2);
  server.step(12);
  await Promise.all([first.heard(4), second.heard(4)]);
  for (const tab of [first, second]) assert.deepEqual((await tab.said()).slice(2), ['check the prices', 'No price has changed this month.']);
  await second.says('#notice', '');
  assert(asked > 1, 'it asked for the screen again');
  assert.equal(await second.working(), '');
  assert.deepEqual(person.problems, []);
  await person.context.close();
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
    { id: 'root', component: 'Column', children: ['rest', 'tidy', 'title', 'lines', 'all', 'close'] },
    // Two buttons that raise names of the application's own screen, with a subscription that is there.
    { id: 'rest', component: 'Button', child: 'rest_label', action: { event: { name: 'pause', context: { name: 'Gym' } } } },
    { id: 'rest_label', component: 'Text', text: 'Take a break' },
    { id: 'tidy', component: 'Button', child: 'tidy_label', action: { event: { name: 'cancel', context: { name: 'Gym' } } } },
    { id: 'tidy_label', component: 'Text', text: 'Tidy up' },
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
  assert.deepEqual(await tab.lines('year'), ['Take a break', 'Tidy up', 'Written by the stand-in', 'Gym', '348.00', 'Films', '167.88', 'Music', '131.88', 'News', '96.00', 'Cloud storage', '35.88', '779.64', 'Done']);
  assert.deepEqual(await tab.lines('plans'), rows, 'the first screen stays');
  assert.match(model.requests[0].body.system, /subscriptions/);
  assert.match(told().join('\n'), /subscriptions/);
  for (const kept of ['Gym', 'Cloud storage', '348.00', '779.64']) assert(!JSON.stringify(model.requests[0].body).includes(kept), kept);
  // A press counts from the surface that has its button. What a model's screen raises under a name of the first
  // screen asks nothing and changes nothing, whatever stands on the button.
  for (const name of ['Take a break', 'Tidy up']) {
    // Read here, and then given to the page: a browser does not keep the body of an answer that the page reads as it comes.
    let answer = '';
    await tab.page.route('**/agent', async route => {
      const response = await route.fetch();
      answer = await response.text();
      await route.fulfill({ response, body: answer });
    }, { times: 1 });
    const answered = tab.page.waitForResponse(response => new URL(response.url()).pathname === '/agent');
    await tab.page.locator('[data-a2ui-surface="year"]').getByRole('button', { name }).click();
    await answered;
    await tab.over();
    // The run of the press asks nothing: a form would only be drawn a moment after it.
    assert.match(answer, /RUN_FINISHED/, name);
    assert.doesNotMatch(answer, /interrupt/i, name);
    assert.equal(await tab.question(), '', name);
  }
  assert.deepEqual(await tab.lines('plans'), rows);
  await tab.page.getByRole('button', { name: 'Done' }).click();
  await tab.page.waitForFunction(() => document.querySelector('[data-a2ui-surface="year"]') === null);
  assert.equal(model.requests.length, 1, 'the press is the application\'s own');

  // Later in the thread the model reads what was said, also a name and a sum in a sentence of the assistant. What is
  // placed for it is still a shape.
  await tab.say('cancel the gym');
  await tab.asks(QUESTION);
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
  // Its table has headings to sort by, which raise the name that the board's own table raises.
  const right = JSON.parse(BOARD_ANSWER);
  const order = { by: { '@path': '/by' }, descending: { '@path': '/down' } };
  Object.assign(right.components.at(-1), { sortBy: order.by, descending: order.descending, sort: { event: { name: 'sort_rows', context: order } } });
  const sortable = JSON.stringify({ ...right, dataModel: { by: '', down: false } });
  const server = await serveWithModel('board', async () => {
    await held;
    return { input: isWrong ? wrong : sortable };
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
  // A press counts from the board alone: a heading of the model's table does not sort the board, and asks no model.
  const answered = page.waitForResponse(response => new URL(response.url()).pathname === '/agent');
  await answer.getByRole('button', { name: 'Bicycles' }).click();
  await answered;
  await tab.over();
  assert.deepEqual(await tab.lines('board'), board, 'a press under the board leaves the board as it is');
  assert.equal(model.requests.length, 1);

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
