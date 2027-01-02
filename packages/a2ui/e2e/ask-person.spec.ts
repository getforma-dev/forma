// `askPerson` of `@getforma/a2ui/conversation` on a page as an application builds it: the published files in the
// chunks that a bundler makes of them, under the policy of a `forma-server` page. The forms for an agent's questions
// are a file of their own, and each test decides how it comes: at once, after three seconds, or not at all. And a page
// that is never asked, which asks for no file.
import { resolve } from 'node:path';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { build } from 'esbuild';
import { assertBuilt, expect, HERE, test } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';

/** What the page of these tests keeps for them. */
interface App {
  /** What became of each thing that was to go to the agent. */
  told: string[];
  /** Every sentence that stood in the place of the forms, in order. */
  said: string[];
  /** How often the question was brought into view. */
  shown: number;
  say(words: string): Promise<string>;
  /** The application answers the open question by itself, with a no. */
  decline(): Promise<string>;
}
declare const app: App;

const SCRIPT = `
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { askPerson, conversation, tellPerson } from '@getforma/a2ui/conversation';
  const main = document.querySelector('main');
  const question = main.querySelector('#question');
  const app = globalThis.app = { told: [], said: [], shown: 0 };
  const say = tellPerson(main.querySelector('#notice'));
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: main.querySelector('[data-forma-place]'), tell(outcome) { app.told.push(outcome.kind); say(outcome); } });
  const bring = question.scrollIntoView.bind(question);
  question.scrollIntoView = options => { app.shown += 1; bring(options); };
  askPerson(talk, question);
  const sentence = question.firstElementChild;
  new MutationObserver(() => { if (sentence.textContent) app.said.push(sentence.textContent); }).observe(sentence, { childList: true, characterData: true, subtree: true });
  app.say = async words => (await talk.say(words)).kind;
  app.decline = async () => (await talk.answer([{ interruptId: 'q1', status: 'cancelled' }])).kind;
  talk.opened.then(({ kind }) => { document.body.dataset.opened = kind; });`;

/** A question with three fields: a text, a whole number, and a yes or a no. */
const SEATS = {
  id: 'q1', reason: 'input', message: 'Who is the table for?',
  responseSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name' }, seats: { type: 'integer', title: 'Seats', minimum: 1 }, window: { type: 'boolean', title: 'By the window' } }, required: ['name', 'seats', 'window'] },
};
/** The place says that the thread has more than the document shows: the question that is open. */
const DOCUMENT = '<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><link rel="stylesheet" href="/basic.css"><body><h1>Tables</h1><main><div data-forma-place="list"><template data-forma-thread="tables.1f" data-label="Assistant" data-more></template></div><form><input id="words" aria-label="Say it in words"></form><div id="question" role="group" aria-label="The assistant asks"></div><p id="notice" role="status"></p></main><script type="module" src="/app/main.js"></script>';

let files: Promise<Map<string, string>> | undefined;
/** As an application's bundler builds it. */
const built = (): Promise<Map<string, string>> => files ??= build({
  stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
  conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
}).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));

interface Visit {
  /** The body of each request to the agent. */
  requests: { resume?: unknown; forwardedProps?: { forma?: Record<string, unknown> } }[];
  /** Each file that the page asked for beside its own script, by the start of its name. */
  asked: string[];
  /** How often the document was asked for. */
  loads: () => number;
}

/**
 * Goes to the page. `forms` says how the file of the forms comes, and `asks` whether the thread has a question: `again`
 * is an agent that answers a no with its next question, and `said` one that asks after a sentence and not before.
 */
async function visit(page: Page, forms: number | 'never', asks: boolean | 'again' | 'said' = true): Promise<Visit> {
  const own = await built();
  const requests: Visit['requests'] = [];
  const asked: string[] = [];
  let loads = 0;
  await page.route(`${HERE}/agent`, route => {
    const body = JSON.parse(route.request().postData() ?? '{}') as Visit['requests'][number] & { threadId: string; runId: string };
    requests.push(body);
    const { threadId, runId } = body;
    // The thread as the server has it: a question that waits. Every other request finds none, but for the agent that asks again.
    const { replay, paint } = body.forwardedProps?.forma ?? {};
    const isAsked = asks === 'said' ? !replay && !paint && !body.resume : asks && replay !== undefined;
    const open = isAsked ? SEATS : asks === 'again' && body.resume ? { id: 'q2', reason: 'approval', message: 'A table outside, then?' } : undefined;
    const end = { type: 'RUN_FINISHED', threadId, runId, ...(open && { outcome: { type: 'interrupt', interrupts: [open] } }) };
    return route.fulfill({ contentType: 'text/event-stream', body: [{ type: 'RUN_STARTED', threadId, runId }, end].map(event => `data: ${JSON.stringify(event)}\n\n`).join('') });
  });
  await page.route(`${HERE}/app/**`, async route => {
    const name = new URL(route.request().url()).pathname.replace('/app/', '');
    if (name === '') {
      loads += 1;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: DOCUMENT });
    }
    if (name !== 'main.js') asked.push(name.split('-')[0]!);
    if (name.startsWith('forms')) {
      if (forms === 'never') return route.fulfill({ status: 404, body: '' });
      await new Promise(done => setTimeout(done, forms));
    }
    return route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' }).catch(() => {});
  });
  await page.goto(`${HERE}/app/`);
  await expect(page.locator('body')).toHaveAttribute('data-opened', 'done');
  return { requests, asked, loads: () => loads };
}

const question = (page: Page) => page.getByRole('group', { name: 'The assistant asks' });
const resumes = ({ requests }: Visit): unknown[] => requests.flatMap(({ resume }) => (resume === undefined ? [] : [resume]));

test.describe('a question that is open when the page is loaded', () => {
  test.beforeAll(assertBuilt);
  test.describe.configure({ timeout: 60_000 });

  test('is a form with its three fields when the file is there at once, with no sentence in between, and the answer goes out', async ({ page, problems }) => {
    const visited = await visit(page, 0);
    const form = question(page);
    await expect(form.getByRole('button', { name: 'Send' })).toBeVisible();
    await expect(form).toContainText('Who is the table for?');
    await expect(form.locator('.a2ui-questions-text')).toHaveText('Assistant is waiting for your answer.');
    expect(await page.evaluate(() => [app.said, app.shown])).toEqual([[], 2]);
    // From nowhere the focus goes to the question, so the next Tab is in the form.
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('question');
    expect(visited.asked).toEqual(['forms']);

    await form.getByLabel('Name').fill('Ada');
    await form.getByLabel('Seats').fill('4');
    await form.getByRole('radio', { name: 'Yes' }).check();
    // No form takes a press for half a second after it came.
    await page.waitForTimeout(600);
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.locator('.a2ui-surface')).toHaveCount(0);
    // The agent has answered, so nothing is said of the sending any more.
    await expect(form.locator('.a2ui-questions-text')).toHaveText('');
    expect(resumes(visited)).toEqual([[{ interruptId: 'q1', status: 'resolved', payload: { name: 'Ada', seats: 4, window: true } }]]);
    expect(await page.evaluate(() => app.told)).toEqual(['done', 'sent', 'done']);
    expect(problems).toEqual([]);
  });

  test('says that the assistant has a question while the file takes three seconds, and then draws the form where the person is', async ({ page, problems }) => {
    const visited = await visit(page, 3_000);
    const form = question(page);
    await expect(form).toHaveText('The assistant has a question.');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('question');
    // A person who went on to type meanwhile is left there.
    await page.locator('#words').focus();
    await page.keyboard.type('a table for');
    await expect(form.getByRole('button', { name: 'Send' })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#words')).toBeFocused();
    await expect(page.locator('#words')).toHaveValue('a table for');
    expect(await page.evaluate(() => app.said)).toEqual(['The assistant has a question.']);
    await expect(form.locator('.a2ui-questions-text')).toHaveText('Assistant is waiting for your answer.');
    // While it is open nothing else goes out, and the page says why.
    expect(await page.evaluate(() => app.say('a table for four'))).toBe('asked');
    await expect(page.locator('#notice')).toHaveText('The assistant has a question. Answer it first.');
    await page.waitForTimeout(600);
    await form.getByRole('button', { name: 'Decline' }).click();
    await expect(form.locator('.a2ui-surface')).toHaveCount(0);
    expect(resumes(visited)).toEqual([[{ interruptId: 'q1', status: 'cancelled' }]]);
    expect(visited.asked).toEqual(['forms']);
    expect(problems).toEqual([]);
  });

  test('tells the person that the question cannot be shown when the file does not come, answers nothing, and offers to load the page again', async ({ page, problems }) => {
    const visited = await visit(page, 'never', 'again');
    const form = question(page);
    await expect(form).toHaveText('The question cannot be shown right now.Load the page again');
    await expect(form.locator('.a2ui-surface')).toHaveCount(0);
    expect(resumes(visited)).toEqual([]);
    // The question is still open on the server, and the page knows it.
    expect(await page.evaluate(() => app.say('a table for four'))).toBe('asked');
    expect(visited.requests).toHaveLength(1);
    // The application can still answer by itself, and the agent asks its next question. The file was asked for once: a
    // browser may keep a failed import, so nothing asks again, and the person reads the same sentence.
    expect(await page.evaluate(() => app.decline())).toBe('done');
    expect(resumes(visited)).toEqual([[{ interruptId: 'q1', status: 'cancelled' }]]);
    await page.waitForTimeout(1_000);
    await expect(form).toHaveText('The question cannot be shown right now.Load the page again');
    expect(visited.asked).toEqual(['forms']);
    // The developer hears of it, and the browser says of the file what it says of every file that is not there.
    expect(problems.some(problem => problem.startsWith('uncaught:'))).toBe(true);
    problems.length = 0;
    await form.getByRole('button', { name: 'Load the page again' }).click();
    await expect.poll(() => visited.loads()).toBe(2);
    await expect(form).toHaveText('The question cannot be shown right now.Load the page again');
    problems.length = 0;
  });
});

test.describe('a form for a question', () => {
  test.beforeAll(assertBuilt);

  test('has its no in sight on a phone with text of twice the size, and makes the page no wider', async ({ page, problems }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    // As the starter and the examples lay a page out, and as one that lays out nothing.
    for (const display of ['grid', 'block']) {
      await visit(page, 0);
      await page.evaluate(display => {
        document.documentElement.style.fontSize = '200%';
        document.querySelector('main')!.style.display = display;
      }, display);
      for (const name of ['Send', 'Decline']) {
        const button = question(page).getByRole('button', { name });
        await expect(button).toBeVisible();
        const { left, right, frame } = await button.evaluate(button => {
          const { left, right } = button.getBoundingClientRect();
          return { left, right, frame: button.closest('.a2ui-surface')!.getBoundingClientRect().right };
        });
        expect([left >= 0, right <= frame, frame <= 360], `${name}, ${display}`).toEqual([true, true, true]);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), display).toBe(360);
    }
    expect(problems).toEqual([]);
  });

  test('says once what is wrong with three empty fields, and not once more for each', async ({ page, problems }) => {
    await visit(page, 0);
    const form = question(page);
    await expect(form.getByRole('button', { name: 'Send' })).toBeVisible();
    await page.waitForTimeout(600);
    await form.getByRole('button', { name: 'Send' }).click();
    await expect(form.locator('.a2ui-surface-news')).toHaveText('Please answer this.');
    await expect(form.getByText('Please answer this.')).toHaveCount(4);
    expect(problems).toEqual([]);
  });
});

test.describe('a question that comes while a person is in a field', () => {
  test.beforeAll(assertBuilt);

  test('is told in a sentence that was live on the page before it had words, with the file there at once', async ({ page, problems }) => {
    await page.addInitScript(() => {
      // Each time that the sentence of the forms comes or changes, what it says and for how long it has been there.
      const seen: [string, number][] = [];
      let since: number | undefined;
      new MutationObserver(() => {
        const live = document.querySelector('.a2ui-questions-text[role=status]');
        if (!live) return;
        since ??= performance.now();
        if (seen.at(-1)?.[0] !== live.textContent) seen.push([live.textContent ?? '', performance.now() - since]);
      }).observe(document, { subtree: true, childList: true, characterData: true });
      Object.assign(globalThis, { seen });
    });
    await visit(page, 0, 'said');
    await page.locator('#words').fill('a table for four');
    expect(await page.evaluate(() => app.say('a table for four'))).toBe('done');
    await expect(question(page).getByRole('button', { name: 'Send' })).toBeVisible();
    await expect(page.locator('#words')).toBeFocused();
    const seen = await page.evaluate(() => (globalThis as unknown as { seen: [string, number][] }).seen);
    expect(seen.map(([words]) => words)).toEqual(['', 'Assistant is waiting for your answer.']);
    expect(seen[1]![1]).toBeGreaterThanOrEqual(100);
    expect(await page.evaluate(() => app.said)).toEqual([]);
    expect(problems).toEqual([]);
  });
});

test.describe('a page that is never asked', () => {
  test.beforeAll(assertBuilt);

  test('asks for nothing of the forms, whatever a person does on it, and keeps no room for them', async ({ page, problems }) => {
    const visited = await visit(page, 0, false);
    expect(await page.evaluate(() => app.say('a table for four'))).toBe('done');
    await page.waitForTimeout(1_000);
    // No file beside the page's own script: nothing is fetched ahead either.
    expect(visited.asked).toEqual([]);
    expect(await page.evaluate(() => [...document.querySelectorAll('link[rel=modulepreload], link[rel=preload], link[rel=prefetch]')].length)).toBe(0);
    const form = question(page);
    expect(await form.textContent()).toBe('');
    expect(await form.evaluate(element => element.getBoundingClientRect().height)).toBe(0);
    expect(await page.evaluate(() => [app.said, app.shown])).toEqual([[], 0]);
    expect(problems).toEqual([]);
  });
});

test.describe('an answer that did not come to its end', () => {
  test.beforeAll(assertBuilt);
  test.describe.configure({ timeout: 60_000 });

  const YES = { id: 'q1', reason: 'approval', message: 'Cancel the table?' };
  const UNTAKEN = 'Your answer was not taken.';
  const UNSURE = 'It is not certain that your answer arrived. Look at the page before you send it again.';
  const refuse = (status: number, code: string, headers: Record<string, string> = {}) => (route: Route): Promise<void> =>
    route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify({ error: 'no', code }) });
  /** What a browser says of an answer that is an error, and of a request that failed. It is no fault of the page. */
  const ofTheBrowser = /Failed to load resource|status of \d+|net::|NetworkError|Load failed|internet connection|could not connect|due to access control checks/i;

  /**
   * Goes to a page whose thread waits for a yes or a no, under the label that its server gave the surfaces. `answer`
   * is what the agent's route does with each answer. Gives how often the document was asked for.
   */
  async function asked(page: Page, answer: (route: Route) => Promise<void>, open: object = YES): Promise<() => number> {
    const own = await built();
    let loads = 0;
    await page.route(`${HERE}/agent`, route => {
      const { threadId, runId, resume } = JSON.parse(route.request().postData() ?? '{}') as { threadId: string; runId: string; resume?: unknown };
      if (resume) return answer(route);
      const events = [{ type: 'RUN_STARTED', threadId, runId }, { type: 'RUN_FINISHED', threadId, runId, outcome: { type: 'interrupt', interrupts: [open] } }];
      return route.fulfill({ contentType: 'text/event-stream', body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') });
    });
    await page.route(`${HERE}/app/**`, route => {
      const name = new URL(route.request().url()).pathname.replace('/app/', '');
      if (name !== '') return route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' });
      loads += 1;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: DOCUMENT.replace('data-label="Assistant"', 'data-label="Front desk"') });
    });
    await page.goto(`${HERE}/app/`);
    await expect(page.locator('body')).toHaveAttribute('data-opened', 'done');
    await expect(question(page).getByRole('button', { name: 'Approve' })).toBeVisible();
    // No form takes a press for half a second after it came.
    await page.waitForTimeout(600);
    return () => loads;
  }
  const notice = (page: Page) => page.locator('#notice');
  const above = (page: Page) => question(page).locator('.a2ui-questions-text');

  test('the form stands under the label that the server gave the surfaces, and its line is one that a screen reader reads out', async ({ page, problems }) => {
    await asked(page, route => route.abort());
    await expect(question(page).getByRole('region', { name: 'Front desk', exact: true })).toContainText('Cancel the table?');
    await expect(above(page)).toHaveText('Front desk is waiting for your answer.');
    await expect(above(page)).toHaveAttribute('role', 'status');
    expect(problems).toEqual([]);
  });

  test('a server that says how long to wait took nothing of the answer, and the time goes from the page when it is over', async ({ page, problems }) => {
    await asked(page, refuse(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '2' }));
    const began = Date.now();
    await question(page).getByRole('button', { name: 'Approve' }).click();
    await expect(notice(page)).toHaveText('Not right now. Try again in 2 seconds.');
    await expect(above(page)).toHaveText(UNTAKEN);
    // The sentence goes by itself. The form stays as it is, with what it said.
    await expect(notice(page)).toHaveText('', { timeout: 5_000 });
    expect(Date.now() - began).toBeGreaterThanOrEqual(1_900);
    await expect(above(page)).toHaveText(UNTAKEN);
    await expect(question(page).getByRole('button', { name: 'Approve' })).toBeVisible();
    expect(problems.splice(0).filter(problem => !ofTheBrowser.test(problem))).toEqual([]);
  });

  test('a server that is down, and a response that is lost: nobody is told that the agent did not get it, or to try again', async ({ page, problems }) => {
    const ends: ((route: Route) => Promise<void>)[] = [route => route.fulfill({ status: 502, body: 'Bad gateway' }), route => route.abort('connectionreset')];
    await asked(page, route => ends.shift()!(route));
    for (let turn = 0; turn < 2; turn += 1) {
      await question(page).getByRole('button', { name: 'Approve' }).click();
      await expect(notice(page)).toHaveText('The connection was lost. Look at the page before you try again.Load the page again');
      await expect(above(page)).toHaveText(UNSURE);
      expect(await page.evaluate(() => app.told.at(-1))).toBe('cut');
      await page.waitForTimeout(600);
    }
    expect(problems.splice(0).filter(problem => !ofTheBrowser.test(problem))).toEqual([]);
  });

  test('a response that is lost, and then a sign-in that has ended and a limit: the form goes on to say that the first answer may have arrived', async ({ page, problems }) => {
    const ends: [end: (route: Route) => Promise<void>, beside: string][] = [
      [route => route.abort('connectionreset'), 'The connection was lost. Look at the page before you try again.Load the page again'],
      [refuse(401, 'NO_OWNER'), 'You are signed out. Sign in to go on.'],
      [refuse(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '30' }), 'Not right now. Try again in 30 seconds.'],
    ];
    let turn = 0;
    await asked(page, route => ends[turn]![0](route));
    for (; turn < ends.length; turn += 1) {
      await question(page).getByRole('button', { name: 'Approve' }).click();
      await expect(notice(page)).toHaveText(ends[turn]![1]);
      await expect(above(page)).toHaveText(UNSURE);
      await page.waitForTimeout(600);
    }
    expect(problems.splice(0).filter(problem => !ofTheBrowser.test(problem))).toEqual([]);
  });

  /** Takes the network away, or gives it back. Not every engine of the test runner tells its page: there the page is told by hand. */
  async function reach(page: Page, context: BrowserContext, browserName: string, isThere: boolean): Promise<void> {
    await context.setOffline(!isThere);
    const isTold = await page.evaluate(() => navigator.onLine) === isThere;
    expect(isTold || browserName === 'webkit').toBe(true);
    if (!isTold) await page.evaluate(isThere => { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => isThere }); dispatchEvent(new Event(isThere ? 'online' : 'offline')); }, isThere);
  }

  test('without a network an answer is not certain either, and nothing offers to load the page until the network is back', async ({ page, context, browserName, problems }) => {
    const network = (isThere: boolean): Promise<void> => reach(page, context, browserName, isThere);
    // An answer: nobody knows whether it left, so it is not certain, and nothing says to try again.
    await asked(page, route => route.abort('internetdisconnected'));
    await network(false);
    await question(page).getByRole('button', { name: 'Approve' }).click();
    await expect(notice(page)).toHaveText('The connection was lost. Look at the page before you try again.');
    await expect(above(page)).toHaveText(UNSURE);
    await network(true);
    // What was said is as true as before, and now there is a page to load.
    await expect(notice(page)).toHaveText('The connection was lost. Look at the page before you try again.Load the page again');
    await expect(above(page)).toHaveText(UNSURE);
    expect(problems.splice(0).filter(problem => !ofTheBrowser.test(problem))).toEqual([]);
  });

  test('a sentence that did not leave the page for want of a network is told until the network is back', async ({ page, context, browserName, problems }) => {
    const network = (isThere: boolean): Promise<void> => reach(page, context, browserName, isThere);
    // A page that is asked nothing. The sentence is still the person's, and the page says why.
    await visit(page, 0, false);
    await page.route(`${HERE}/agent`, route => route.abort('internetdisconnected'));
    await network(false);
    expect(await page.evaluate(() => app.say('a table for four'))).toBe('failed');
    await expect(notice(page)).toHaveText('There is no network connection. What you typed is still here.');
    await page.waitForTimeout(1_000);
    await expect(notice(page)).toHaveText('There is no network connection. What you typed is still here.');
    await network(true);
    await expect(notice(page)).toHaveText('');
    expect(problems.splice(0).filter(problem => !ofTheBrowser.test(problem))).toEqual([]);
  });

  test('a question that another tab answered is closed, with the button that loads the page', async ({ page, problems }) => {
    const loads = await asked(page, refuse(409, 'INTERRUPT_ANSWERED'));
    await question(page).getByRole('button', { name: 'Approve' }).click();
    await expect(notice(page)).toHaveText('This question is not open any more.Load the page again');
    await expect(above(page)).toHaveText('This was answered already.');
    await expect(question(page).locator('.a2ui-surface')).toHaveCount(0);
    await notice(page).getByRole('button', { name: 'Load the page again' }).click();
    await expect.poll(loads).toBe(2);
    expect(problems.splice(0).filter(problem => !ofTheBrowser.test(problem))).toEqual([]);
  });

  test('when the time of a question ends, the line that is read out says so, and no longer that somebody is waited for', async ({ page, problems }) => {
    await asked(page, route => route.abort(), { ...YES, expiresAt: new Date(Date.now() + 4_000).toISOString() });
    await expect(above(page)).toHaveText('Front desk is waiting for your answer.');
    await expect(above(page)).toHaveText('The time to answer this is over.', { timeout: 5_000 });
    await expect(question(page).getByRole('button')).toHaveText(['Continue without an answer']);
    expect(problems).toEqual([]);
  });
});
