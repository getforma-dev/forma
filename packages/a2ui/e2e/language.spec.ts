// A page in another language, written from right to left: the words that the package itself says come from the one
// option of `conversation`, `messages`, for the surfaces and for the forms of `askPerson`. The page has the published
// files, as an application's bundler builds them, and its words are the list of the package, `messages.json`, with
// every sentence replaced. So a sentence that the list does not have, or that does not go through the option, is
// read here in English, and fails the test.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import { assertBuilt, expect, HERE, test, type Body } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';

interface App { say(words: string): Promise<string> }
declare const app: App;
/** What the page said since it was opened: each text that came into the document, and each attribute that is read out. */
declare const said: string[];

const SCRIPT = `
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { askPerson, conversation, tellPerson } from '@getforma/a2ui/conversation';
  const main = document.querySelector('main');
  const words = JSON.parse(main.dataset.words);
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place: main.querySelector('[data-forma-place]'), messages: words.messages, tell: tellPerson(main.querySelector('#notice'), words.tell) });
  askPerson(talk, main.querySelector('#question'), { words: words.ask });
  globalThis.app = { say: async sentence => (await talk.say(sentence)).kind };`;

const LIST = JSON.parse(readFileSync(resolve(import.meta.dirname, '../messages.json'), 'utf8')) as Record<string, string> & { icons: Record<string, string> };
/** Another language: each word of a sentence in other letters, and what stands in braces as it is. */
const other = (text: string): string => text.replace(/[a-z]+(?![^{]*\})/gi, word => 'ש'.repeat(word.length));
const { lang: _, icons, ...sentences } = LIST;
/** The sentences of the page, by their names. */
const SAYS: Record<string, string> = Object.fromEntries(Object.entries(sentences).map(([name, text]) => [name, other(text)]));
const MESSAGES = { ...SAYS, icons: Object.fromEntries(Object.keys(icons).map(name => [name, 'סמל'])) };
/** The words of the two functions that take their own: what these tests make them say. */
const WORDS = { messages: MESSAGES, tell: { failed: 'לא התקבל. נסו שוב.', reload: 'טענו שוב', asked: 'ענו קודם.', stopped: 'לא הושלם.' }, ask: { coming: 'שאלה בדרך.', missing: 'אין שאלה.', reload: 'טענו שוב' } };

const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
/** A screen that makes the package speak: a dialog, a film and a sound that the page may not load, a filter, a button that is an icon, two rules without a sentence of the agent, and a part that never comes. */
const SCREEN: Body = { version: '1.0', createSurface: { surfaceId: 'list', catalogId: BASIC, dataModel: { size: ['s'], typed: '${no_such_function(value: 1)}' }, components: [
  { id: 'root', component: 'Column', children: ['title', 'dialog', 'film', 'sound', 'size', 'home', 'invite', 'agree', 'never'] },
  { id: 'title', component: 'Text', text: '## רשימה' },
  { id: 'dialog', component: 'Modal', trigger: 'open', content: 'inside' },
  { id: 'open', component: 'Text', text: 'פתח' },
  { id: 'inside', component: 'Text', text: 'בפנים' },
  { id: 'film', component: 'Video', url: 'https://elsewhere.example/film.mp4' },
  { id: 'sound', component: 'AudioPlayer', url: 'https://elsewhere.example/sound.mp3' },
  { id: 'size', component: 'ChoicePicker', options: [{ label: 'קטן', value: 's' }, { label: 'גדול', value: 'l' }], value: { '@path': '/size' }, filterable: true },
  { id: 'home', component: 'Button', child: 'home_icon', action: { event: { name: 'none' } } },
  { id: 'home_icon', component: 'Icon', name: 'home' },
  { id: 'invite', component: 'Button', child: 'invite_label', action: { event: { name: 'none' } }, '@checks': [{ condition: { '@call': 'email', args: { value: 'nobody' } } }] },
  { id: 'invite_label', component: 'Text', text: 'הזמן' },
  { id: 'agree', component: 'CheckBox', label: 'מסכים', value: true, '@checks': [{ condition: { '@call': 'formatString', args: { value: { '@path': '/typed' } } } }] },
] } };
/** A question with a field of each kind, and rules that an entry can break. */
const QUESTION = {
  id: 'q1', reason: 'input', message: 'למי השולחן?',
  responseSchema: { type: 'object', required: ['name', 'seats'], properties: {
    name: { type: 'string', title: 'שם', minLength: 3, maxLength: 5 }, seats: { type: 'integer', title: 'מקומות', minimum: 2, maximum: 4 }, price: { type: 'number', title: 'מחיר' },
    window: { type: 'boolean', title: 'ליד החלון' }, mail: { type: 'string', format: 'email', title: 'דואר' }, course: { type: 'string', enum: ['א', 'ב'], title: 'מנה' },
  } },
};

const DOCUMENT = `<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><title>שולחנות</title><link rel="stylesheet" href="/basic.css"><body><main data-words='${JSON.stringify(WORDS)}'><div data-forma-place="list"><template data-forma-thread="tables.1f" data-label="עוזר"></template></div><div id="question" role="group" aria-label="שאלה"></div><p id="notice" role="status"></p></main><script type="module" src="/app/main.js"></script>`;

let files: Promise<Map<string, string>> | undefined;
const built = (): Promise<Map<string, string>> => files ??= build({
  stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
  conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
}).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));

/** Two letters of the Latin script in a row: a word of English, or of a name that only a developer reads. */
const LATIN = /\p{Script=Latin}{2}/u;

test.describe('a page in another language, written from right to left', () => {
  test.beforeAll(assertBuilt);

  /** Opens the page. Its agent answers "screen" with the screen, "ask" with the question, "fail" with an error, and everything else with nothing. */
  async function open(page: Page, html = DOCUMENT): Promise<void> {
    const own = await built();
    // Before any script of the page: everything that comes into the document, and everything there that is read out.
    await page.addInitScript(() => {
      const heard = (globalThis as unknown as { said: string[] }).said = [] as string[];
      const READ_OUT = ['aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext', 'title', 'alt', 'placeholder'];
      const take = (node: Node): void => {
        if (node instanceof Element && node.closest('script, style, template')) return;
        if (node instanceof Text && node.parentElement?.closest('script, style, template')) return;
        if (node instanceof Text) heard.push(node.data);
        if (node instanceof Element) for (const name of READ_OUT) if (node.hasAttribute(name)) heard.push(node.getAttribute(name) ?? '');
        node.childNodes.forEach(take);
      };
      new MutationObserver(records => {
        for (const { type, target, addedNodes, attributeName } of records) {
          if (type === 'childList') addedNodes.forEach(take);
          else if (type === 'characterData') take(target);
          else if (attributeName && READ_OUT.includes(attributeName)) heard.push((target as Element).getAttribute(attributeName) ?? '');
        }
      }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await page.route(`${HERE}/agent`, route => {
      const { threadId, runId, messages, resume } = JSON.parse(route.request().postData() ?? '{}') as { threadId: string; runId: string; messages: { content?: unknown }[]; resume?: unknown };
      const last = resume ? '' : messages.at(-1)?.content;
      if (last === 'fail') return route.fulfill({ status: 503, body: '' });
      const events = last === 'screen' ? [{ type: 'ACTIVITY_SNAPSHOT', messageId: 'a2ui-surface-list', activityType: 'a2ui-surface', replace: true, content: { a2ui_operations: [SCREEN] } }] : [];
      const end = last === 'ask' ? { type: 'RUN_FINISHED', threadId, runId, outcome: { type: 'interrupt', interrupts: [QUESTION] } } : { type: 'RUN_FINISHED', threadId, runId };
      return route.fulfill({ contentType: 'text/event-stream', body: [{ type: 'RUN_STARTED', threadId, runId }, ...events, end].map(event => `data: ${JSON.stringify(event)}\n\n`).join('') });
    });
    await page.route(`${HERE}/app/**`, route => {
      const name = new URL(route.request().url()).pathname.replace('/app/', '');
      return name === ''
        ? route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: html })
        : route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' });
    });
    await page.goto(`${HERE}/app/`);
    await page.waitForFunction(() => 'app' in globalThis);
  }
  /** Every text of the page and everything that it had read out, now and since it was opened, that has a word in Latin letters. */
  const inLatin = async (page: Page): Promise<string[]> => [...new Set((await page.evaluate(() => said)).filter(text => LATIN.test(text)))];

  test('the surfaces, the forms of a question and what a person is told have no English word, in what is seen and in what is read out', async ({ page, problems }) => {
    await open(page);
    expect(await page.evaluate(() => app.say('screen'))).toBe('done');
    const frame = page.locator('section[data-a2ui-surface=list]');
    // The frame and its announcement have the label of the server, and the words of the page around it.
    await expect(frame).toHaveAttribute('aria-label', 'עוזר');
    // A part never came, a film and a sound have no address that the page may load, and two rules have no sentence of the agent.
    await expect(frame.locator('.a2ui-surface-notice')).toHaveText(SAYS.incomplete!);
    await expect(frame.locator('[data-a2ui-id=film] .a2ui-media-notice')).toHaveText(SAYS.video!);
    await expect(frame.locator('[data-a2ui-id=sound] .a2ui-media-notice')).toHaveText(SAYS.audio!);
    await expect(frame.locator('[data-a2ui-id=invite] .a2ui-error')).toHaveText(SAYS.email!);
    await expect(frame.locator('[data-a2ui-id=agree]')).toContainText(SAYS.unchecked!);
    // A button that is an icon says the word of the page for it, and the filter of a choice has its name.
    await expect(frame.locator('[data-a2ui-id=home]')).toHaveAccessibleName('סמל');
    await expect(frame.getByRole('searchbox')).toHaveAccessibleName(SAYS.filter!);
    await frame.getByRole('searchbox').fill('קטן');
    // The dialog has the name of what opened it, and its button to close it in the words of the page.
    await frame.locator('[data-a2ui-id=open]').click();
    await expect(page.getByRole('dialog')).toHaveAccessibleName('פתח');
    await expect(page.getByRole('dialog').getByRole('button', { name: SAYS.close!, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // What is read out when the agent has put something new on the screen: a second or so after it was quiet.
    await expect.poll(() => page.evaluate(() => said), { timeout: 10_000 }).toContain(SAYS.news!.replace('{label}', 'עוזר'));

    // A question: its frame, its fields, what is wrong with an entry, and its buttons.
    expect(await page.evaluate(() => app.say('ask'))).toBe('done');
    const question = page.locator('#question');
    await expect(question.getByRole('button', { name: SAYS.send!, exact: true })).toBeVisible();
    // The forms stand under the label of the conversation, which the server wrote into the place: one name on the page.
    await expect(question).toContainText(SAYS.asked!.replace('{label}', 'עוזר'));
    // A form takes no press for half a second after it came.
    await expect(async () => {
      await question.getByRole('button', { name: SAYS.send!, exact: true }).click();
      await expect(question).toContainText(SAYS.needed!, { timeout: 300 });
    }).toPass();
    await question.getByLabel('שם').fill('אב');
    await question.getByLabel('מקומות').fill('9');
    await question.getByLabel('מחיר').fill('-');
    await question.getByLabel('דואר').fill('אב');
    await question.getByRole('button', { name: SAYS.send!, exact: true }).click();
    for (const [name, limit] of [['shortest', 3], ['most', 4]] as const) await expect(question).toContainText(SAYS[name]!.replace('{limit}', String(limit)));
    await expect(question).toContainText(SAYS.email!);
    // While it is open, a sentence is not sent, and the person is told so in the words of the page.
    expect(await page.evaluate(() => app.say('more'))).toBe('asked');
    await expect(page.locator('#notice')).toHaveText(WORDS.tell.asked);
    await question.getByRole('button', { name: SAYS.decline!, exact: true }).click();
    await expect(question.getByRole('button')).toHaveCount(0);
    expect(await page.evaluate(() => app.say('fail'))).toBe('failed');
    await expect(page.locator('#notice')).toHaveText(`${WORDS.tell.failed}${WORDS.tell.reload}`);

    // Nothing that stood on the page or was read out has a word in Latin letters.
    expect(await inLatin(page)).toEqual([]);
    // What the browser says of an answer that is an error.
    expect(problems.splice(0).filter(problem => !/503|Failed to load resource/.test(problem))).toEqual([]);
  });

  test('a page that gives no words says the same things in English, so the check above can fail', async ({ page, problems }) => {
    await open(page, DOCUMENT.replace(JSON.stringify(WORDS), '{}'));
    expect(await page.evaluate(() => app.say('screen'))).toBe('done');
    await expect(page.locator('.a2ui-surface-notice')).toHaveText(LIST.incomplete!);
    expect(await inLatin(page)).toEqual(expect.arrayContaining([LIST.incomplete, LIST.video, LIST.audio, LIST.email, LIST.unchecked, LIST.filter]));
    problems.length = 0;
  });
});
