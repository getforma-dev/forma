// A page whose first response already shows the agent's surface, in a real browser and under the policy that
// forma-server sends: the application in served-page/, built by its own build and served by its own server. The
// browser gets everything from that server. Where a test needs a document that a server would not write, it changes
// the response on its way.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { SERVED, startServer } from './server.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
let server;
let browser;
before(async () => {
  // The page is built by this tree's @getforma/build, which is built first, as the other lanes that build a page do.
  const run = (command, args) => execFileSync(command, args, { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  run('npm', ['run', 'build', '-w', 'packages/compiler', '-w', 'packages/build']);
  run(process.execPath, ['e2e/agent-ui/served-page/build.mjs']);
  const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  [server, browser] = await Promise.all([startServer(SERVED), chromium.launch({ channel })]);
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

let visitors = 0;
/** A person with a browser of their own. `scripts: false` is one who has them turned off. */
async function visitor({ scripts = true, name = `person-${++visitors}` } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: scripts });
  await context.addCookies([{ name: 'visitor', value: name, url: server.origin }]);
  // Before any script of the page: the nodes of the surface as the server wrote them.
  await context.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState === 'interactive') window.servedNodes = [...document.querySelectorAll('[data-forma-place] *')];
    });
  });
  const problems = [];
  /**
   * A tab. `change` rewrites the document on its way, and `agent` answers in place of the agent. `isWhole: false` does
   * not wait until the page has said what became of the surface.
   */
  async function open({ change, agent, isWhole = true } = {}) {
    const page = await context.newPage();
    page.on('pageerror', error => problems.push(error.message));
    page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    const responses = [];
    if (change) await page.route('**/list', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: change(await response.text()) });
    });
    if (agent) await page.route('**/agent', agent);
    page.on('response', response => { if (new URL(response.url()).pathname === '/list') responses.push(response); });
    const ready = () => (scripts ? page.waitForSelector('main[data-served]') : page.waitForSelector('main'));
    const runs = () => page.evaluate(() => Number(document.querySelector('main').dataset.runs ?? 0));
    /** Waits until the agent has answered what `act` asked. */
    const settled = async act => {
      const next = await runs() + 1;
      await act();
      await page.waitForFunction(count => Number(document.querySelector('main').dataset.runs) >= count, next);
    };
    /** Types the words and presses Enter, without a word of whether anything comes of it. */
    const enter = async words => { await page.fill('#words', words); await page.press('#words', 'Enter'); };
    await page.goto(`${server.origin}/list`, { waitUntil: 'commit' });
    await (isWhole ? ready() : page.waitForSelector('main'));
    return {
      page, responses, ready, settled,
      rows: () => page.locator('[data-a2ui-id="items"] [data-a2ui-id="item"]').allTextContents(),
      served: () => page.evaluate(() => JSON.parse(document.querySelector('main').dataset.served)),
      /** How many of the server's nodes are still the nodes of the page, and how many there were. */
      kept: () => page.evaluate(() => [window.servedNodes.filter(node => node.isConnected).length, window.servedNodes.length]),
      add: async function (words) {
        await page.locator('[data-a2ui-id="draft"] input').fill(words);
        await settled(() => page.locator('[data-a2ui-id="add"]').click());
      },
      enter,
      say: words => settled(async () => { await page.waitForSelector('form button:enabled'); await enter(words); }),
      field: () => page.inputValue('#words'),
      notice: () => page.locator('#notice').textContent(),
    };
  }
  return { context, open, problems, name };
}

const TAKEN_OVER = [{ surfaceId: 'shopping', refusal: null }];

test('with scripts off, the first response shows the list, and it is stored nowhere', async () => {
  const writer = await visitor({ name: 'reads-without-scripts' });
  const tab = await writer.open();
  await tab.add('Milk');
  await tab.say('Eggs');
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs']);

  const reader = await visitor({ scripts: false, name: writer.name });
  const plain = await reader.open();
  assert.deepEqual(await plain.rows(), ['Milk', 'Eggs']);
  assert.equal(await plain.page.locator('[data-a2ui-id="draft"] input').count(), 1);
  assert.equal(await plain.page.getByRole('button', { name: 'Add', exact: true }).count(), 1);
  assert.equal(await plain.page.getAttribute('html', 'lang'), 'en');
  // The picture has a relative address, which the server wrote because it knows where the page is.
  assert.equal(await plain.page.locator('[data-a2ui-id="basket"]').evaluate(image => image.complete && image.naturalWidth > 0), true);

  const [response] = plain.responses;
  const headers = response.headers();
  assert.equal(headers['cache-control'], 'no-store');
  assert.match(headers['content-security-policy'], /require-trusted-types-for 'script'/);
  assert.match(headers['content-security-policy'], /script-src 'nonce-[^']+' 'strict-dynamic' 'self'/);
  // What a person wrote is in the document twice: as text, and in the block. Neither is a script that runs.
  const html = await response.text();
  assert.match(html, /<div data-forma-place="list"><section class="a2ui-surface" data-a2ui-surface="shopping"/);
  assert.equal(html.split('<script type="application/json">').length - 1, 1, 'one block, which is data');
  assert.deepEqual([...writer.problems, ...reader.problems], []);
  await Promise.all([writer.context.close(), reader.context.close()]);
});

test('with scripts on, the page takes every served node over, and the first press keeps the rows it was served with', async () => {
  const person = await visitor();
  const first = await person.open();
  assert.deepEqual(await first.served(), TAKEN_OVER);
  let [kept, all] = await first.kept();
  assert.equal(kept, all);
  assert(all > 10, `${all} nodes`);
  await first.add('Milk');
  // The first run paints in full, and the nodes stay.
  assert.deepEqual(await first.rows(), ['Milk']);
  assert.deepEqual(await first.kept(), [all, all]);
  await first.add('Eggs');
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs']);

  // Loaded again: the rows are in the first response, the page takes them over, and a press adds to them.
  await first.page.reload();
  await first.ready();
  assert.deepEqual(await first.served(), TAKEN_OVER);
  [kept, all] = await first.kept();
  assert.equal(kept, all);
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs']);
  await first.add('Bread');
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs', 'Bread']);
  assert.deepEqual(await first.kept(), [all, all]);
  await first.say('Tea');
  assert.deepEqual(await first.rows(), ['Milk', 'Eggs', 'Bread', 'Tea']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

test('a request that started no run leaves the served state to the next one', async () => {
  const person = await visitor();
  const tab = await person.open();
  await tab.add('Milk');
  await tab.page.reload();
  await tab.ready();
  // The connection is down for the first press on the served page, and back for the second.
  let isDown = true;
  await tab.page.route('**/agent', route => (isDown ? route.abort('connectionfailed') : route.continue()));
  await tab.add('Bread');
  assert.deepEqual(await tab.rows(), ['Milk'], 'nothing came back');
  isDown = false;
  await tab.add('Bread');
  assert.deepEqual(await tab.rows(), ['Milk', 'Bread']);
  await person.context.close();
});

test('Back and Forward bring the list as it is now, and it can be used', async () => {
  const person = await visitor();
  const tab = await person.open();
  await tab.add('Milk');
  await tab.page.goto(`${server.origin}/basket.svg`);
  await tab.page.goBack();
  await tab.ready();
  assert.deepEqual(await tab.rows(), ['Milk']);
  await tab.add('Eggs');
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs']);
  await tab.page.goBack();
  await tab.page.goForward();
  await tab.ready();
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs']);
  await tab.add('Bread');
  assert.deepEqual(await tab.rows(), ['Milk', 'Eggs', 'Bread']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

test('a second tab is served what the first one did, and each tab goes on from the list that it shows', async () => {
  const person = await visitor();
  const first = await person.open();
  await first.add('Milk');
  const second = await person.open();
  assert.deepEqual(await second.served(), TAKEN_OVER);
  assert.deepEqual(await second.rows(), ['Milk']);
  await second.add('Eggs');
  assert.deepEqual(await second.rows(), ['Milk', 'Eggs']);
  // The state is the page's in this application, so a tab adds to the list that it shows, and what it shows after a
  // press is what the thread has. A list that tabs share is kept by the server, which then serves no state.
  assert.deepEqual(await first.rows(), ['Milk']);
  await first.add('Bread');
  assert.deepEqual(await first.rows(), ['Milk', 'Bread']);
  const third = await person.open();
  assert.deepEqual(await third.served(), TAKEN_OVER);
  assert.deepEqual(await third.rows(), ['Milk', 'Bread']);
  assert.deepEqual(person.problems, []);
  await person.context.close();
});

/** Documents that a page does not take over, each made of what the server wrote. */
const REFUSED = {
  // Another version of the block than the page's script knows.
  version: html => html.replace('"v":1}</script></section>', '"v":2}</script></section>'),
  // A paint that the engine refuses: a component of no catalog.
  messages: html => html.replace('"component":"Column"', '"component":"Nowhere"'),
  // What a server writes that does not know where the page is: the relative address of the picture is left out.
  html: html => html.replace(' src="/basket.svg"', ''),
};

test('a served surface that the page refused is drawn again, with the rows it was served with', async t => {
  for (const [refusal, change] of Object.entries(REFUSED)) await t.test(refusal, async () => {
    const person = await visitor();
    const tab = await person.open();
    await tab.add('Milk');
    await tab.add('Eggs');

    const again = await person.open({ change: html => { const changed = change(html); assert.notEqual(changed, html); return changed; } });
    assert.deepEqual(await again.served(), [{ surfaceId: 'shopping', refusal }]);
    // By the time the page says what became of the surface, it is live: mounted at once, or painted by a request.
    assert.deepEqual(await again.rows(), ['Milk', 'Eggs']);
    assert.equal(await again.page.locator('[data-a2ui-surface]').count(), 1);
    assert.equal(await again.page.locator('[data-a2ui-surface][inert]').count(), 0);
    assert.equal(await again.page.locator('[data-a2ui-id="basket"]').getAttribute('src'), '/basket.svg');
    await again.add('Bread');
    assert.deepEqual(await again.rows(), ['Milk', 'Eggs', 'Bread']);
    assert.equal(await again.page.locator('#notice').textContent(), '');
    await person.context.close();
  });
});

test('where no agent answers, a refused surface stays to be read, and the person is offered to load the page again', async () => {
  const person = await visitor();
  const tab = await person.open();
  await tab.add('Milk');
  const stuck = await person.open({ change: REFUSED.version, agent: route => route.abort('connectionfailed') });
  assert.deepEqual(await stuck.served(), [{ surfaceId: 'shopping', refusal: 'version' }]);
  assert.deepEqual(await stuck.rows(), ['Milk'], 'it can be read');
  assert.equal(await stuck.page.locator('[data-a2ui-surface][inert]').count(), 1, 'and not used');
  assert.match(await stuck.page.locator('#notice').textContent(), /^The list cannot be used right now\./);
  // The page did not load itself again. The person does, and the next document is one that the page takes over.
  await stuck.page.unroute('**/list');
  await stuck.page.unroute('**/agent');
  await stuck.page.getByRole('button', { name: 'Load the page again' }).click();
  await stuck.page.waitForFunction(() => document.querySelector('main')?.dataset.served?.includes('null'));
  assert.deepEqual(await stuck.served(), TAKEN_OVER);
  await stuck.add('Eggs');
  assert.deepEqual(await stuck.rows(), ['Milk', 'Eggs']);
  await person.context.close();
});

test('what a person types never goes into the address, and the form works while the agent does not answer', async () => {
  const person = await visitor();
  // The script is late.
  let letScriptIn;
  const isLetIn = new Promise(done => { letScriptIn = done; });
  await person.context.route('**/_assets/*.js', async route => { await isLetIn; await route.continue(); });
  const slow = await person.open({ isWhole: false });
  const send = slow.page.getByRole('button', { name: 'Send' });
  assert.equal(await send.isDisabled(), true);
  await slow.enter('private words');
  assert.equal(slow.page.url(), `${server.origin}/list`);
  assert.equal(await slow.field(), 'private words');
  letScriptIn();
  // Enter sends them once the island is live.
  await slow.page.waitForSelector('form button:enabled');
  await slow.settled(() => slow.page.press('#words', 'Enter'));
  assert.deepEqual(await slow.rows(), ['private words']);

  // The surface has to be asked for, and the agent never answers.
  const stuck = await person.open({ change: REFUSED.version, agent: () => {}, isWhole: false });
  await stuck.page.waitForSelector('form button:enabled');
  await stuck.enter('more words');
  await stuck.page.waitForFunction(() => document.querySelector('#notice').textContent !== '');
  assert.match(await stuck.notice(), /^The assistant is still answering\./);
  assert.equal(await stuck.field(), 'more words');
  assert.deepEqual([slow, stuck].map(({ page }) => page.url()), Array(2).fill(`${server.origin}/list`));
  assert.deepEqual([slow, stuck].map(({ responses }) => responses.length), [1, 1], 'the form loaded no page');
  await person.context.close();
});

test('words that the agent did not get stay in the field, and the page says so', async () => {
  const person = await visitor();
  const tab = await person.open();
  let answer = 'late';
  let letAnswer;
  await tab.page.route('**/agent', async route => {
    if (answer === 'none') return route.abort('connectionfailed');
    if (answer === 'error') return route.fulfill({ status: 500, body: 'Internal Server Error' });
    if (answer === 'late') await new Promise(done => { letAnswer = done; });
    return route.continue();
  });
  const said = pattern => tab.page.waitForFunction(source => new RegExp(source).test(document.querySelector('#notice').textContent), pattern);

  // A second sentence while the first one is under way. It is not sent, and the end of the first does not take it.
  await tab.settled(async () => {
    await tab.page.waitForSelector('form button:enabled');
    await tab.enter('one');
    await tab.enter('two');
    await said('^The assistant is still answering\\.');
    assert.equal(await tab.field(), 'two');
    letAnswer();
  });
  await said('^$');
  assert.deepEqual(await tab.rows(), ['one']);
  assert.equal(await tab.field(), 'two');

  for (answer of ['none', 'error']) {
    await tab.say('two');
    await said('^The assistant did not get that\\.');
    assert.equal(await tab.field(), 'two');
    assert.deepEqual(await tab.rows(), ['one']);
    // The same for a press on the surface, whose field keeps its words as well.
    await tab.page.evaluate(() => document.querySelector('#notice').replaceChildren());
    await tab.add('three');
    await said('^The assistant did not get that\\.');
    assert.equal(await tab.page.inputValue('[data-a2ui-id="draft"] input'), 'three');
  }
  answer = 'all';
  await tab.say('two');
  await tab.page.waitForFunction(() => document.querySelector('#words').value === '');
  await said('^$');
  assert.deepEqual(await tab.rows(), ['one', 'two']);
  await person.context.close();
});

test('a page that one person left open cannot put their list into the list of the next one', async () => {
  const alice = await visitor({ name: 'alice' });
  const left = await alice.open();
  await left.add('A secret');
  await left.page.reload();
  await left.ready();
  // Somebody else signs in on the same browser, in another tab.
  await alice.context.addCookies([{ name: 'visitor', value: 'bob', url: server.origin }]);
  const thread = tab => tab.page.getAttribute('main', 'data-thread');
  const first = await alice.open();
  assert.deepEqual(await first.rows(), []);
  assert.notEqual(await thread(first), await thread(left));

  await left.add('Milk');
  await left.page.waitForFunction(() => document.querySelector('#notice').textContent !== '');
  assert.deepEqual(await left.rows(), ['A secret'], 'nothing was added');
  // Also a request that names the thread of the one before, with nothing else of theirs, is refused.
  const answers = await first.page.evaluate(async ids => Promise.all(ids.map(async threadId => {
    const input = { threadId, runId: crypto.randomUUID(), messages: [], tools: [], context: [], state: {}, forwardedProps: { forma: { replay: { version: 1 } } } };
    const response = await fetch('/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    return [response.status, (await response.text()).includes('OTHER_VISITOR')];
  })), [await thread(left), 'shopping']);
  assert.deepEqual(answers, [[403, true], [403, true]]);

  const second = await alice.open();
  assert.deepEqual(await second.rows(), []);
  await second.add('Tea');
  assert.deepEqual(await second.rows(), ['Tea']);
  // The first person has what they had.
  await alice.context.addCookies([{ name: 'visitor', value: 'alice', url: server.origin }]);
  const back = await alice.open();
  assert.deepEqual(await back.rows(), ['A secret']);
  assert.equal(await thread(back), await thread(left));
  await alice.context.close();
});

test('the tests of the server pass, which are about a stored list that this version cannot read', () => {
  execFileSync('cargo', ['test', '--locked', '--manifest-path', SERVED.manifest], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
});
