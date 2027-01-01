// A page that arrives drawn and holds its conversation with one call (`conversation` with `hydrate: hydrateWhenReady`),
// when a rule of its surface has a pattern. What reads a pattern is a file of its own, which comes here after a time
// that the test decides. And when its settings are the server's, or are not. The published files are in the chunks that an application's bundler makes of them.
import { resolve } from 'node:path';
import { build } from 'esbuild';
import type { Rig } from './pages/rig.js';
import { assertBuilt, expect, HERE, test, type Body } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';
declare const rig: Rig;

interface App { arrived: Element[]; told: string[]; errors: string[]; served(): unknown; kept(): boolean }
declare const app: App;

/** The script of the page. `options` are more of `conversation`, as an application writes them. */
const script = (options = '') => `
  import { hydrateWhenReady } from '@getforma/a2ui/adopt';
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { conversation } from '@getforma/a2ui/conversation';
  const place = document.querySelector('[data-forma-place]');
  const app = globalThis.app = { arrived: [...place.querySelectorAll('section *')], told: [], errors: [] };
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, hydrate: hydrateWhenReady, ${options} tell: ({ kind }) => app.told.push(kind) });
  talk.processor.onReport(({ code, message }) => app.errors.push(code + ': ' + message));
  app.served = () => talk.surfaces.served?.map(({ refusal }) => refusal ?? null);
  app.kept = () => app.arrived.length > 10 && app.arrived.every(node => node.isConnected);
  talk.opened.then(({ kind }) => { document.body.dataset.opened = kind; });`;

const ZIP = { '@call': 'regex', args: { value: { '@path': '/zip' }, pattern: '^[0-9]{5}$' } };
const RULE = [{ condition: ZIP, message: 'Five digits.' }];
const FORM: Body = { version: '1.0', createSurface: { surfaceId: 'form', catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', sendDataModel: true, dataModel: { zip: '' }, components: [
  { id: 'root', component: 'Column', children: ['zip', 'go'] },
  { id: 'zip', component: 'TextField', label: 'ZIP', value: { '@path': '/zip' }, '@checks': RULE },
  { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go', context: { zip: { '@path': '/zip' } } } }, '@checks': RULE },
  { id: 'label', component: 'Text', text: 'Send' },
] } };

/** As an application's bundler builds it. */
const built = (options?: string): Promise<Map<string, string>> => build({
  stdin: { contents: script(options), resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
  conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
}).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));
/** The document around what a server drew. */
const documentOf = (html: string): string => `<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><main><div data-forma-place="form"><template data-forma-thread="form.1f"></template>${html}</div></main><script type="module" src="/app/main.js"></script>`;

let files: Promise<Map<string, string>> | undefined;
test.describe('a conversation on a page that arrived drawn with a pattern', () => {
  test.beforeAll(assertBuilt);
  test.describe.configure({ timeout: 60_000 });

  for (const coming of [10, 3_000, 'never'] as const) {
    test(coming === 'never' ? 'tells the person when the file does not come, because a right value is marked as wrong then' : `keeps every node, the focus and what was typed meanwhile, and the first press carries it, when the file comes after ${coming} ms`, async ({ page, problems }) => {
      const html = await page.evaluate(messages => rig.write(messages), [FORM]);
      files ??= built();
      const own = await files;
      const requests: string[] = [];
      const asked: string[] = [];
      await page.route(`${HERE}/agent`, route => {
        const body = route.request().postData() ?? '';
        requests.push(body);
        const { threadId, runId } = JSON.parse(body) as { threadId: string; runId: string };
        return route.fulfill({ contentType: 'text/event-stream', body: ['RUN_STARTED', 'RUN_FINISHED'].map(type => `data: ${JSON.stringify({ type, threadId, runId })}\n\n`).join('') });
      });
      await page.route(`${HERE}/app/**`, async route => {
        const name = new URL(route.request().url()).pathname.replace('/app/', '');
        if (name === '') return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: documentOf(html) });
        if (name !== 'main.js') asked.push(name.split('-')[0]!);
        if (name.startsWith('regex')) {
          if (coming === 'never') return route.fulfill({ status: 404, body: '' });
          await new Promise(done => setTimeout(done, coming));
        }
        return route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' }).catch(() => {});
      });
      await page.goto(`${HERE}/app/`);
      await page.waitForFunction(() => 'app' in globalThis);

      if (coming === 'never') {
        await page.getByLabel('ZIP').fill('12345');
        await expect(page.getByRole('button', { name: 'Send' })).toHaveAttribute('aria-disabled', 'true');
        await expect.poll(() => page.evaluate(() => [...new Set(app.told)])).toEqual(['missing']);
        expect((await page.evaluate(() => app.errors))[0]).toBe('EXPRESSION_ERROR: Function "regex" could not be loaded.');
        expect(requests).toEqual([]);
        // The browser says of the file what it says of every file that is not there.
        expect(problems.splice(0).filter(problem => !/404|Failed to load resource|Loading failed for the module/.test(problem))).toEqual([]);
        return;
      }

      // The page is the server's until the file is there: it can be typed in.
      await page.getByLabel('ZIP').pressSequentially('1234');
      await expect(page.locator('body')).toHaveAttribute('data-opened', 'done', { timeout: coming + 10_000 });
      // The page hears that it is ready: what a press was told while it waited for the file goes then.
      expect(await page.evaluate(() => [app.served(), app.kept(), app.told, app.errors])).toEqual([[null], true, ['done'], []]);
      await expect(page.getByLabel('ZIP')).toBeFocused();
      await expect(page.getByLabel('ZIP')).toHaveValue('1234');
      expect(requests).toEqual([]);

      await page.keyboard.type('5');
      await page.getByRole('button', { name: 'Send' }).click();
      await expect.poll(() => page.evaluate(() => app.told)).toEqual(['done', 'sent', 'done']);
      expect(requests).toHaveLength(1);
      expect(JSON.parse(requests[0]!)).toMatchObject({ threadId: 'form.1f' });
      expect(requests[0]).toContain('"zip":"12345"');
      expect(await page.evaluate(() => [app.kept(), app.errors])).toEqual([true, []]);
      expect(asked).toEqual(['regex']);
    });
  }

  const CDN = 'https://pictures.example';
  const ALBUM: Body = { version: '1.0', createSurface: { surfaceId: 'album', catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', components: [
    { id: 'root', component: 'Column', children: ['picture', 'taken'] },
    { id: 'picture', component: 'Image', url: `${CDN}/lake.svg`, description: 'A lake' },
    { id: 'taken', component: 'Text', text: { '@call': 'formatDate', args: { value: '2026-12-25T23:30:00Z', format: 'd MMM HH:mm' } } },
  ] } };
  for (const [says, options, refusal] of [
    ['the same two settings as the server keeps', `mediaOrigins: [location.origin, '${CDN}'], timeZone: 'Asia/Tokyo',`, null],
    ['no list of origins draws anew, without', `timeZone: 'Asia/Tokyo',`, 'settings'],
    // A time zone that only the server names is the page's too (FORMA-639): nothing is drawn anew for it.
    ['no time zone takes the server\'s, and keeps', `mediaOrigins: [location.origin, '${CDN}'],`, null],
  ] as const) test(`a page that says ${says} the picture from another origin`, async ({ page, problems }) => {
    const html = await page.evaluate(([messages, drawing]) => rig.write(messages, drawing), [[ALBUM], { mediaOrigins: [HERE, CDN], timeZone: 'Asia/Tokyo' }] as const);
    expect(html).toContain(`src="${CDN}/lake.svg"`);
    const own = await built(options);
    await page.route(`${CDN}/**`, route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>' }));
    await page.route(`${HERE}/app/**`, route => {
      const name = new URL(route.request().url()).pathname.replace('/app/', '');
      return name === ''
        ? route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; img-src 'self' ${CDN}` }, body: documentOf(html) })
        : route.fulfill({ contentType: 'text/javascript', body: own.get(name) ?? '' });
    });
    await page.goto(`${HERE}/app/`);
    await expect(page.locator('body')).toHaveAttribute('data-opened', 'done');
    expect(await page.evaluate(() => app.served())).toEqual([refusal]);
    expect(await page.evaluate(() => app.arrived.length > 0 && app.arrived.every(node => node.isConnected))).toBe(refusal === null);
    const picture = page.locator('img[data-a2ui-id="picture"]');
    if (options.includes('mediaOrigins')) {
      await expect(picture).toHaveAttribute('src', `${CDN}/lake.svg`);
      await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(40);
    } else await expect(page.locator(`[src^="${CDN}"]`)).toHaveCount(0);
    // The date is in the server's time zone, whether or not the page named it.
    await expect(page.locator('[data-a2ui-id="taken"]')).toHaveText('26 Dec 08:30');
    expect(problems).toEqual([]);
  });
});
