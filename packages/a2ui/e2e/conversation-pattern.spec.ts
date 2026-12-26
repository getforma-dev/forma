// A page that arrives drawn and holds its conversation with one call (`conversation` with `hydrate: hydrateWhenReady`),
// when a rule of its surface has a pattern. What reads a pattern is a file of its own, which comes here after a time
// that the test decides. The published files are in the chunks that an application's bundler makes of them.
import { resolve } from 'node:path';
import { build } from 'esbuild';
import type { Rig } from './pages/rig.js';
import { assertBuilt, expect, HERE, test, type Body } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';
declare const rig: Rig;

interface App { arrived: Element[]; told: string[]; errors: string[]; served(): unknown; kept(): boolean }
declare const app: App;

const SCRIPT = `
  import { hydrateWhenReady } from '@getforma/a2ui/adopt';
  import { basicCatalog } from '@getforma/a2ui/basic';
  import { conversation } from '@getforma/a2ui/conversation';
  const place = document.querySelector('[data-forma-place]');
  const app = globalThis.app = { arrived: [...place.querySelectorAll('section *')], told: [], errors: [] };
  const talk = conversation({ url: '/agent', catalogs: [basicCatalog], place, hydrate: hydrateWhenReady, tell: ({ kind }) => app.told.push(kind) });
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

let files: Promise<Map<string, string>> | undefined;
test.describe('a conversation on a page that arrived drawn with a pattern', () => {
  test.beforeAll(assertBuilt);
  test.describe.configure({ timeout: 60_000 });

  for (const coming of [10, 3_000, 'never'] as const) {
    test(coming === 'never' ? 'tells the person when the file does not come, because a right value is marked as wrong then' : `keeps every node, the focus and what was typed meanwhile, and the first press carries it, when the file comes after ${coming} ms`, async ({ page, problems }) => {
      const html = await page.evaluate(messages => rig.write(messages), [FORM]);
      files ??= build({
        stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
        conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
      }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));
      const built = await files;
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
        if (name === '') return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': `${SERVER_POLICY}; connect-src 'self'` }, body: `<!doctype html><html lang="en"><title>A2UI</title><body><main><div data-forma-place="form"><template data-forma-thread="form.1f"></template>${html}</div></main><script type="module" src="/app/main.js"></script>` });
        if (name !== 'main.js') asked.push(name.split('-')[0]!);
        if (name.startsWith('regex')) {
          if (coming === 'never') return route.fulfill({ status: 404, body: '' });
          await new Promise(done => setTimeout(done, coming));
        }
        return route.fulfill({ contentType: 'text/javascript', body: built.get(name) ?? '' }).catch(() => {});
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
        expect(problems.splice(0).filter(problem => !/404|Failed to load resource/.test(problem))).toEqual([]);
        return;
      }

      // The page is the server's until the file is there: it can be typed in.
      await page.getByLabel('ZIP').pressSequentially('1234');
      await expect(page.locator('body')).toHaveAttribute('data-opened', 'done', { timeout: coming + 10_000 });
      expect(await page.evaluate(() => [app.served(), app.kept(), app.told, app.errors])).toEqual([[null], true, [], []]);
      await expect(page.getByLabel('ZIP')).toBeFocused();
      await expect(page.getByLabel('ZIP')).toHaveValue('1234');
      expect(requests).toEqual([]);

      await page.keyboard.type('5');
      await page.getByRole('button', { name: 'Send' }).click();
      await expect.poll(() => page.evaluate(() => app.told)).toEqual(['done']);
      expect(requests).toHaveLength(1);
      expect(JSON.parse(requests[0]!)).toMatchObject({ threadId: 'form.1f' });
      expect(requests[0]).toContain('"zip":"12345"');
      expect(await page.evaluate(() => [app.kept(), app.errors])).toEqual([true, []]);
      expect(asked).toEqual(['regex']);
    });
  }
});
