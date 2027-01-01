// A page that does not keep what a server drew says why, in a build for development: one warning on the console for
// each frame, with what happened and what to do, and the same words in the inspector. A production build says nothing
// and has none of the words. And what a page need not say a second time: a time zone that only the server names is
// the page's too. The page has the published files, as an application's bundler builds them.
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import type { Rig } from './pages/rig.js';
import type { Drawing } from './pages/served.js';
import { assertBuilt, CDN, expect, HERE, test, type Body } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';
declare const rig: Rig;

/** What the script of the page is told, in an attribute of its `<main>`. */
interface Says {
  readonly timeZone?: string;
  readonly mediaOrigins?: readonly string[];
  /** Changes the first text of the document before the page takes it over, as a script of the application might. */
  readonly changes?: boolean;
  readonly inspects?: boolean;
  /** The words of the page, as an application gives them to `conversation`. */
  readonly messages?: Readonly<Record<string, string>>;
}
interface App { served(): { refusal: string | null; why: string | null }[]; send(messages: Body[]): void; kept(): boolean; leave(): void }
declare const app: App;

const SCRIPT = `
  import { MessageProcessor } from '@getforma/a2ui';
  import { hydrateSurfaces } from '@getforma/a2ui/adopt';
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { inspect } from '@getforma/a2ui/inspector';
  const main = document.querySelector('main');
  const says = JSON.parse(main.dataset.says);
  const arrived = [...main.querySelectorAll('section *')];
  if (says.changes) main.querySelector('.a2ui-text').append(' (edited)');
  const processor = new MessageProcessor({ catalogs: [basicCatalog], ...(says.timeZone && { timeZone: says.timeZone }) });
  const taken = hydrateSurfaces(processor, main, { ...(says.mediaOrigins && { mediaOrigins: says.mediaOrigins }), ...(says.messages && { messages: says.messages }) });
  if (says.inspects) inspect({ processor, views: taken });
  globalThis.app = {
    served: () => taken.served.map(({ refusal = null, why = null }) => ({ refusal, why })),
    send: messages => processor.processMessages(messages),
    leave: () => taken.dispose(),
    kept: () => arrived.length > 3 && arrived.every(node => node.isConnected),
  };`;

const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const WHEN = { '@call': 'formatDate', args: { value: '2026-12-25T23:30:00Z', format: 'd MMM HH:mm' } };
const surface = (surfaceId: string, more: Body = {}): Body => ({ version: '1.0', createSurface: { surfaceId, catalogId: BASIC, dataModel: { name: '' }, components: [
  { id: 'root', component: 'Column', children: ['title', 'when', 'name'] },
  { id: 'title', component: 'Text', text: 'The dinner' },
  { id: 'when', component: 'Text', text: WHEN },
  { id: 'name', component: 'TextField', label: 'Your name', value: { '@path': '/name' } },
], ...more } });

type Mode = 'development' | 'production';
const files = new Map<Mode, Promise<Map<string, string>>>();
/** As an application's bundler builds the page: for development, with the condition and the flag of such a build. */
function built(mode: Mode): Promise<Map<string, string>> {
  let made = files.get(mode);
  if (!made) {
    made = build({
      stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
      conditions: [mode], define: { 'process.env.NODE_ENV': JSON.stringify(mode) }, minify: mode === 'production', logLevel: 'silent',
    }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));
    files.set(mode, made);
  }
  return made;
}

/** What only the reasons say. */
const WORDS = ['before the script ran is lost', 'Setup::origin', 'Options::media_origins', 'Options::time_zone', 'Options::messages', 'Setup::locale', 'usual reasons', 'as a server writes one', 'Say the same on both sides', 'an id of its own', 'from the same release', 'Let nothing but the page write'];

test.describe('a page that arrives drawn', () => {
  test.beforeAll(assertBuilt);

  /**
   * Opens the page with what a server drew of `surfaces`, each with its own settings, and gives what the console was
   * warned of. What core says of nodes that it does not take is an error of the console, and is not among them.
   */
  async function open(page: Page, problems: string[], mode: Mode, says: Says, surfaces: readonly (readonly [Body, Drawing?])[], lang = 'en', written: (html: string) => string = html => html): Promise<string[]> {
    const html = written((await Promise.all(surfaces.map(([message, drawing = {}]) => page.evaluate(([message, drawing]) => rig.write([message], drawing), [message, drawing] as const)))).join(''));
    const own = await built(mode);
    await page.route(`${HERE}/app/**`, route => {
      const name = new URL(route.request().url()).pathname.replace('/app/', '');
      return name === ''
        ? route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': SERVER_POLICY }, body: `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>A2UI</title><body><main data-says='${JSON.stringify(says)}'>${html}</main><script type="module" src="/app/main.js"></script>` })
        : route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' });
    });
    problems.length = 0;
    await page.goto(`${HERE}/app/`);
    await page.waitForFunction(() => 'app' in globalThis);
    const warned = problems.filter(problem => problem.startsWith('console: [forma] ') && !/^console: \[forma\] (?:FORMA_E|hydration)/.test(problem)).map(problem => problem.replace('console: [forma] ', ''));
    problems.length = 0;
    return warned;
  }
  const served = (page: Page): Promise<ReturnType<App['served']>> => page.evaluate(() => app.served());
  const LOST = 'The page drew the surface "dinner" again, so what a person typed there before the script ran is lost.';

  for (const [setting, drawing, says, lang, line] of [
    ['the media origins', { mediaOrigins: [HERE, CDN] }, {}, 'en',
      `- the media origins: the server drew with ["${HERE}","${CDN}"], and the page has ["${HERE}"]. The server has them from \`Options::media_origins\`, and without it from \`Setup::origin\` alone. The page has them from \`mediaOrigins\` of \`conversation\`, and without it its own origin alone.`],
    ['the time zone', { timeZone: 'Asia/Tokyo' }, { timeZone: 'Europe/Berlin' }, 'en',
      '- the time zone: the server drew with "Asia/Tokyo", and the page has "Europe/Berlin". The server has it from `Options::time_zone`, and the page from `timeZone` of `conversation`. A page that names none takes the server\'s.'],
    ['the language', { locale: 'de' }, {}, 'en',
      '- the language: the server drew with "de", and the page has "en". The server has it from `Setup::locale`, and the page from the `lang` of its `<html>`.'],
  ] as const) {
    test(`says in one warning which setting differs, with both values and where each side sets it: ${setting}`, async ({ page, problems }) => {
      const warned = await open(page, problems, 'development', says, [[surface('dinner'), drawing]], lang);
      expect(warned).toEqual([`${LOST} The server and the page do not say the same:\n${line}\nSay the same on both sides.`]);
      expect(await served(page)).toEqual([{ refusal: 'settings', why: warned[0] }]);
    });
  }

  test('names every setting that differs in the one warning of its frame, and none for a frame that it keeps', async ({ page, problems }) => {
    const warned = await open(page, problems, 'development', { timeZone: 'Europe/Berlin' }, [[surface('dinner'), { mediaOrigins: [CDN], timeZone: 'Asia/Tokyo', locale: 'de' }], [surface('kept'), { timeZone: 'Europe/Berlin' }]]);
    expect(warned).toHaveLength(1);
    expect(warned[0]!.split('\n').map(line => line.slice(0, 22))).toEqual([LOST.slice(0, 22), '- the media origins: t', '- the time zone: the s', '- the language: the se', 'Say the same on both s']);
    expect((await served(page)).map(({ refusal }) => refusal)).toEqual(['settings', null]);
  });

  test('says what core found where it expected something else, and the two usual reasons, when the HTML is not what the page draws', async ({ page, problems }) => {
    const [warned, ...more] = await open(page, problems, 'development', { changes: true }, [[surface('dinner')]]);
    expect(more).toEqual([]);
    expect(warned).toMatch(new RegExp(`^${LOST.replaceAll('.', '\\.')} The HTML of the server is not what the page draws: [a-z][^(]+ \\(\\[forma\\] FORMA_E_HYDRATE_[A-Z_]+[^)]*\\)\\. `));
    expect(warned).toContain('The two usual reasons are a script of the page that is of another build than the server\'s views, and a script that changed the HTML before the page took it over.');
    expect(warned).toContain('Build both from one source, and let nothing write into the surface before the page has it.');
    expect(await served(page)).toEqual([{ refusal: 'html', why: warned }]);
    // The page's own drawing stands there, with the text that it draws.
    await expect(page.locator('[data-a2ui-id=title]')).toHaveText('The dinner');
  });

  // A button that a rule holds back, and no sentence of the agent for it: the function `email` says its own.
  const INVITATION: Body = { version: '1.0', createSurface: { surfaceId: 'dinner', catalogId: BASIC, components: [
    { id: 'root', component: 'Button', child: 'send', action: { event: { name: 'send' } }, '@checks': [{ condition: { '@call': 'email', args: { value: 'nobody' } } }] },
    { id: 'send', component: 'Text', text: 'שלח' },
  ] } };
  const ENGLISH = 'Please enter a valid email address (e.g. user@example.com).';
  const OWN = 'נא להזין כתובת דואר.';
  /** As a server writes it that was given the same words as `Options::messages`. */
  const inWords = (html: string): string => {
    expect(html.split(ENGLISH)).toHaveLength(2);
    return html.replace(ENGLISH, OWN);
  };
  const SAME_FILE = 'A page with words of its own gives the server the same ones: `messages` of `conversation` and `Options::messages` are one file.';

  test('keeps what a server drew in the words of the application when it has the same words', async ({ page, problems }) => {
    expect(await open(page, problems, 'development', { messages: { email: OWN } }, [[INVITATION, { locale: 'he' }]], 'he', inWords)).toEqual([]);
    expect([await served(page), await page.evaluate(() => app.kept())]).toEqual([[{ refusal: null, why: null }], true]);
    await expect(page.locator('.a2ui-error')).toHaveText(OWN);
  });

  for (const [name, says, written, reads] of [
    ['a server without them and a page with them', { messages: { email: OWN } }, undefined, OWN],
    ['a server with them and a page without them', {}, inWords, ENGLISH],
  ] as const) {
    test(`draws a surface again in its own words when the two sides have other words, and says where both get them: ${name}`, async ({ page, problems }) => {
      const [warned, ...more] = await open(page, problems, 'development', says, [[INVITATION, { locale: 'he' }]], 'he', written);
      expect(more).toEqual([]);
      expect(warned).toContain('The HTML of the server is not what the page draws: ');
      expect(warned).toContain(SAME_FILE);
      expect(await served(page)).toEqual([{ refusal: 'html', why: warned }]);
      await expect(page.locator('.a2ui-error')).toHaveText(reads);
    });
  }

  test('says so when it has to draw a surface again that it had taken over, once, with the same words in the inspector, and not for a surface that an agent or the page takes away', async ({ page, problems }) => {
    expect(await open(page, problems, 'development', { inspects: true }, [[surface('dinner')], [surface('other')]])).toEqual([]);
    expect([await served(page), await page.evaluate(() => app.kept())]).toEqual([[{ refusal: null, why: null }, { refusal: null, why: null }], true]);
    const update = (surfaceId: string, text: string): Body => ({ version: '1.0', updateComponents: { surfaceId, components: [{ id: 'title', component: 'Text', text }] } });
    const warnings = (): string[] => problems.filter(problem => problem.startsWith('console: [forma] The page'));

    // A script of the page takes away a mark that core writes through, and the next message of the agent meets that.
    await page.evaluate(() => document.querySelector('[data-a2ui-surface=dinner] [data-a2ui-id=title]')!.firstChild!.remove());
    await page.evaluate(messages => app.send(messages), [update('dinner', 'The supper')]);
    await expect(page.locator('[data-a2ui-surface=dinner] [data-a2ui-id=title]')).toHaveText('The supper');
    const line = 'The page had taken over the surface "dinner" from the server, and had to draw it again later with new elements, because something in it failed. The error on the console just before this says what. The two usual reasons are a script that changed the HTML of the surface after the page took it over, and a component of your own that failed. Let nothing but the page write into the surface.';
    expect(warnings()).toEqual([`console: [forma] ${line}`]);
    // What core found stands before it, as the sentence says.
    expect(problems.findIndex(problem => problem.includes('FORMA_E_HYDRATE_STRUCTURE'))).toBe(0);
    expect(await served(page)).toEqual([{ refusal: null, why: line }, { refusal: null, why: null }]);
    await page.getByRole('button', { name: /^Inspector/ }).click();
    await page.getByRole('tab', { name: 'Surfaces' }).click();
    await expect(page.getByRole('tabpanel')).toContainText(`Not kept from the server: 4 built anew. ${line}`);

    // The page's own drawing goes on, and nothing else that takes a surface away is a failure.
    await page.evaluate(messages => app.send(messages), [update('dinner', 'The feast'), { version: '1.0', deleteSurface: { surfaceId: 'other' } }]);
    await expect(page.locator('[data-a2ui-surface=dinner] [data-a2ui-id=title]')).toHaveText('The feast');
    await page.evaluate(() => app.leave());
    await expect(page.locator('section[data-a2ui-surface]')).toHaveCount(0);
    expect(warnings()).toHaveLength(1);
    problems.length = 0;
  });

  test('has one sentence for each other reason: an id twice, a block that cannot be read or is of another version, and messages that the page refuses', async ({ page, problems }) => {
    const unknown = { ...surface('refused'), createSurface: { ...(surface('refused').createSurface as Body), catalogId: 'https://catalogs.example/none.json' } };
    const warned = await open(page, problems, 'development', {}, [
      [surface('dinner')], [surface('dinner')], [surface('cut'), { block: { messages: 'none' } }], [surface('newer'), { block: { v: 2 } }], [surface('refused'), { block: { messages: [unknown] } }],
    ]);
    expect(warned).toEqual([
      'Two frames of the document have the id of the surface "dinner", and the page removed the second. Give each surface of a page an id of its own.',
      'The page cannot read what the server wrote beside the surface "cut", so it left the surface as it is, and nothing in it can be used. Something changed the document on its way: look for a proxy or a script that rewrites it.',
      'The server wrote the surface "newer" in a form that this page does not read, so the page left it as it is, and nothing in it can be used. Build the page and the server from the same release.',
      'The page refused the messages that the server drew the surface "refused" from, as it refuses them from an agent, and drew what it could use of them. The reports of the page say what is wrong with them. Most often the page was built with other catalogs than the server.',
    ]);
    expect(await served(page)).toEqual([{ refusal: null, why: null }, ...['repeated', 'block', 'version', 'messages'].map((refusal, at) => ({ refusal, why: warned[at] }))]);
  });

  test('says nothing in a production build, which has none of the words, and refuses the same', async ({ page, problems }) => {
    const [production, development] = await Promise.all([built('production'), built('development')]);
    const has = (files: Map<string, string>): string[] => WORDS.filter(word => [...files.values()].some(text => text.includes(word)));
    expect(has(production)).toEqual([]);
    expect(has(development)).toEqual(WORDS);
    const warned = await open(page, problems, 'production', { timeZone: 'Europe/Berlin', changes: true }, [[surface('other'), { timeZone: 'Europe/Berlin' }], [surface('dinner'), { timeZone: 'Asia/Tokyo' }], [surface('other')]]);
    expect(warned).toEqual([]);
    expect(await served(page)).toEqual([{ refusal: 'html', why: null }, { refusal: 'settings', why: null }, { refusal: 'repeated', why: null }]);
  });

  test('takes the time zone of the server where its script names none, also for a surface that comes later, and keeps every node', async ({ page, problems }) => {
    expect(await open(page, problems, 'development', {}, [[surface('dinner'), { timeZone: 'Asia/Tokyo' }]])).toEqual([]);
    expect([await served(page), await page.evaluate(() => app.kept())]).toEqual([[{ refusal: null, why: null }], true]);
    await expect(page.locator('[data-a2ui-id=when]')).toHaveText('26 Dec 08:30');
    // A surface of the same processor that an agent sends afterwards is in the server's time zone too.
    await page.evaluate(messages => app.send(messages), [surface('later')]);
    await expect(page.locator('[data-a2ui-surface=later] [data-a2ui-id=when]')).toHaveText('26 Dec 08:30');
    expect(problems).toEqual([]);
  });

  test('keeps what a server drew without a time zone when only the page names one, and shows the date in it', async ({ page, problems }) => {
    expect(await open(page, problems, 'development', { timeZone: 'Asia/Tokyo' }, [[surface('dinner')]])).toEqual([]);
    expect([await served(page), await page.evaluate(() => app.kept())]).toEqual([[{ refusal: null, why: null }], true]);
    await expect(page.locator('[data-a2ui-id=when]')).toHaveText('26 Dec 08:30');
    expect(problems).toEqual([]);
  });

  test('shows the same reason at the surface in the inspector, and counts its components as built anew', async ({ page, problems }) => {
    const [warned] = await open(page, problems, 'development', { timeZone: 'Europe/Berlin', inspects: true }, [[surface('dinner'), { timeZone: 'Asia/Tokyo' }]]);
    await page.getByRole('button', { name: /^Inspector/ }).click();
    await page.getByRole('tab', { name: 'Surfaces' }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel).toContainText('4 components, 0 not on the page.');
    await expect(panel).toContainText(`Not kept from the server: 4 built anew. ${warned!.replaceAll('\n', ' ').slice(0, 120)}`);
    await expect(panel).toContainText('Say the same on both sides.');
    problems.length = 0;
  });
});
