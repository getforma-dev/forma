// An agent asks, a form appears, a person answers, and the run goes on with the answer: in a real browser, on the page of
// approval.page.mjs, against the guarded route of the example server of forma-ag-ui.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { startServer } from './server.mjs';
import { LIMIT_MS } from './support.mjs';

let server;
let browser;
let script;
before(async () => {
  const bundle = { entryPoints: [fileURLToPath(new URL('approval.page.mjs', import.meta.url))], bundle: true, write: false, format: 'esm', target: 'es2022', conditions: ['production'], logLevel: 'error' };
  const channel = process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(chromium.executablePath()) ? undefined : 'chrome');
  [server, browser, script] = await Promise.all([startServer(), chromium.launch({ channel }), build(bundle).then(({ outputFiles }) => outputFiles[0].text)]);
});
after(async () => {
  await browser?.close();
  await server?.stop();
});

const HTML = '<!doctype html><html lang="en"><title>Reports</title><body><form><input name="words" aria-label="Message"></form><output></output><main></main><script type="module" src="/page.js"></script>';

/** A person with a browser. Each page that they open on a thread is a tab. */
async function visitor() {
  const context = await browser.newContext();
  context.setDefaultTimeout(LIMIT_MS);
  await context.addCookies([{ name: 'session', value: 'demo-ada', url: server.origin }]);
  const requests = [];
  /** How many of the next answers to the page are lost on the way, after the server has done its work. */
  const losing = { count: 0 };
  await context.route('**/*', async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/reports') return route.fulfill({ contentType: 'text/html', body: HTML });
    if (pathname === '/page.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    if (pathname !== '/agent') return route.fulfill({ status: 404, body: '' });
    requests.push(route.request().postDataJSON());
    if (losing.count === 0) return route.continue();
    losing.count -= 1;
    const response = await route.fetch();
    // The run had begun, and then the connection was lost.
    return route.fulfill({ response, body: (await response.text()).split('\n\n')[0] + '\n\n' });
  });
  const problems = [];
  return {
    context, requests, problems, losing,
    async tab(thread) {
      const page = await context.newPage();
      page.on('pageerror', error => problems.push(error.message));
      await page.goto(`${server.origin}/reports?thread=${thread}`);
      await page.waitForSelector('body[data-ready]');
      return {
        page,
        async say(words) { await page.fill('input[name=words]', words); await page.press('input[name=words]', 'Enter'); },
        // A form takes no press for half a second after it came, and nothing on it says so. The page's own clock, so that this comes after its timer.
        async press(name) {
          const button = page.getByRole('button', { name, exact: true });
          await button.waitFor();
          await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)));
          await button.click();
        },
        pick: name => page.getByRole('radio', { name, exact: true }).check(),
        hears: words => page.waitForFunction(words => document.querySelector('output').textContent.endsWith(words), words),
        stands: words => page.waitForFunction(words => document.querySelector('.a2ui-questions-text').textContent === words, words),
        forms: () => page.locator('.a2ui-surface').count(),
      };
    },
  };
}

test('the agent asks, the form appears, the person answers, and the run resumes with the answer', async () => {
  const ada = await visitor();
  const tab = await ada.tab('one-page');
  await tab.say('delete the spring report');
  await tab.page.getByText('Delete the spring report?').waitFor();
  // Nothing is deleted by a press without an answer in the form.
  await tab.press('Send');
  await tab.page.getByText('Please answer this.').waitFor();
  const before = ada.requests.length;
  await tab.pick('Yes');
  await tab.press('Send');
  await tab.hears('The spring report is deleted.');
  assert.equal(ada.requests.length, before + 1);
  const [{ interruptId, ...entry }] = ada.requests.at(-1).resume;
  assert.match(interruptId, /\/spring$/);
  assert.deepEqual(entry, { status: 'resolved', payload: { approved: true } });
  assert.equal(await tab.forms(), 0);

  await tab.say('delete the autumn report');
  await tab.press('Decline');
  await tab.hears('The autumn report stays.');
  assert.equal(ada.requests.at(-1).resume[0].status, 'cancelled');
  assert.deepEqual(ada.problems, []);
});

test('a question without a schema: a press on Approve is a yes for the server, and one on Decline a no', async () => {
  const ada = await visitor();
  for (const [name, hears, entry] of [['Decline', 'The draft report stays.', { status: 'cancelled' }], ['Approve', 'The draft report is deleted.', { status: 'resolved' }]]) {
    const tab = await ada.tab(`plain-${name}`);
    await tab.say('delete the draft report');
    await tab.page.getByText('Delete the draft report?').waitFor();
    await tab.press(name);
    await tab.hears(hears);
    const [{ interruptId, ...sent }] = ada.requests.at(-1).resume;
    assert.match(interruptId, /\/draft$/);
    assert.deepEqual(sent, entry);
    // The agent has answered, so the page says nothing of the sending any more.
    await tab.stands('');
    assert.equal(await tab.forms(), 0);
  }
  assert.deepEqual(ada.problems, []);
});

test('an answer that no question waits for is never called sent: another page was faster, or the server forgot the thread', async () => {
  const ada = await visitor();
  const [first, second] = [await ada.tab('older'), await ada.tab('older')];
  await first.say('delete the spring report');
  await first.page.getByText('Delete the spring report?').waitFor();
  await second.page.reload();
  await second.page.getByText('Delete the spring report?').waitFor();
  await first.press('Decline');
  await first.hears('The spring report stays.');
  await first.say('delete the autumn report');
  await first.page.getByText('Delete the autumn report?').waitFor();
  await first.press('Decline');
  await first.hears('The autumn report stays.');
  // The second page still shows the first question, and two have been answered since.
  await second.pick('Yes');
  await second.press('Send');
  await second.stands('This was answered already.');
  assert.equal(await second.forms(), 0);

  // The thread is gone from the server. For the page that is as if its question had been asked on another thread.
  const tab = await ada.tab('forgotten');
  await tab.say('delete the draft report');
  await tab.page.getByText('Delete the draft report?').waitFor();
  await ada.context.route('**/agent', route => route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), threadId: 'new-one', messages: [] }) }));
  await tab.press('Approve');
  await tab.stands('This question is not open any more, so your answer did not count.');
  await tab.page.getByText('Delete the draft report?').waitFor();
  assert.equal(await tab.page.locator('.a2ui-surface button').count(), 0);
  assert.deepEqual(ada.problems, []);
});

test('a forged approval is refused by the server', async () => {
  const ada = await visitor();
  const tab = await ada.tab('forged');
  const post = (thread, resume, messages = []) => tab.page.evaluate(async body => {
    const response = await fetch('/agent', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(body) });
    return { status: response.status, text: await response.text() };
  }, { threadId: thread, runId: crypto.randomUUID(), messages, resume });
  const yes = interruptId => ({ interruptId, status: 'resolved', payload: { approved: true } });

  // Before anything was asked: with the words of a person who asks for it, and an answer to go with them.
  const forged = await post('forged', [yes('never-issued')], [{ id: 'u1', role: 'user', content: 'delete the spring report' }]);
  assert.equal(forged.status, 200);
  assert.match(forged.text, /"type":"interrupt"/);
  assert.doesNotMatch(forged.text, /is deleted/);

  // While the question is open: another id, and the right id on another thread.
  const [, id] = /"interrupts":\[\{.*?"id":"([^"]+)"/.exec(forged.text);
  const refused = await post('forged', [yes('never-issued')]);
  assert.deepEqual([refused.status, JSON.parse(refused.text).code], [409, 'INTERRUPT_NOT_PENDING']);
  assert.doesNotMatch((await post('elsewhere', [yes(id)])).text, /is deleted/);

  // The person is still asked, and it is their answer that counts.
  await tab.page.reload();
  await tab.page.getByText('Delete the spring report?').waitFor();
  await tab.press('Decline');
  await tab.hears('The spring report stays.');
  assert.deepEqual(ada.problems, []);
});

test('of two pages on one thread the first answer counts, and the other page says that there was one', async () => {
  const ada = await visitor();
  const first = await ada.tab('two-pages');
  await first.say('delete the spring report');
  await first.page.getByText('Delete the spring report?').waitFor();
  // The second page is opened while the question is open, and asks it too.
  const second = await ada.tab('two-pages');
  await second.page.getByText('Delete the spring report?').waitFor();

  await first.press('Decline');
  await first.hears('The spring report stays.');
  await second.pick('Yes');
  await second.press('Send');
  await second.stands('This was answered already.');
  assert.equal(await second.forms(), 0);
  await second.page.reload();
  await second.hears('The spring report stays.');
  assert.deepEqual([await second.forms(), ada.problems], [0, []]);
});

test('an answer whose response was lost can be sent again, and is carried out once', async () => {
  const ada = await visitor();
  const tab = await ada.tab('lost');
  await tab.say('delete the spring report');
  await tab.pick('Yes');
  ada.losing.count = 1;
  await tab.press('Send');
  await tab.stands('It is not certain that your answer arrived. Look at the page before you send it again.');
  assert.equal(await tab.page.getByRole('radio', { name: 'Yes', exact: true }).isChecked(), true);
  // Another answer now is refused, because the server has the first.
  await tab.press('Send');
  await tab.hears('The spring report was deleted before.');
  assert.deepEqual(ada.requests.at(-1).resume, ada.requests.at(-2).resume);
  assert.deepEqual(ada.problems, []);
});
