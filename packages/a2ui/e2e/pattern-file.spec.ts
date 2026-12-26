// What reads a pattern is a file of its own, which a page asks for with its first pattern (src/basic/regex.ts). Here a
// page has the published files in the chunks that an application's bundler makes of them, and each test decides how
// the file comes: after 10 ms, after 3 s, or not at all. A page that draws in the browser, and one that takes over
// what a server drew.
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { build } from 'esbuild';
import type { Rig } from './pages/rig.js';
import { assertBuilt, expect, HERE, test, type Body } from './support/page.js';
import { SERVER_POLICY } from './support/served.js';
import { LINE_END } from './support/engine.js';
declare const rig: Rig;

/** What the page of these tests keeps for them. */
interface App {
  reports: string[];
  actions: string[];
  /** Every text that was written below a field or into a button since the page drew. */
  written: string[];
  mount(messages: Body[]): void;
  takeOver(wait: boolean): Promise<{ refusal: string | null; nodes: number; kept: number }>;
  /** What became of every frame, after `takeOver`. */
  refusals: (string | null)[];
  state(): { wrong: string | null; problem: string; quiet: string; disabled: string | null; why: string; value: string; data: unknown };
}
declare const app: App;

const SCRIPT = `
  import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
  import { hydrateSurfaces, hydrateWhenReady } from '@getforma/a2ui/adopt';
  import { basicCatalog } from '@getforma/a2ui/basic';
  const processor = new MessageProcessor({ catalogs: [basicCatalog] });
  const main = document.querySelector('main');
  const app = globalThis.app = { reports: [], actions: [], written: [] };
  processor.onReport(({ level, code, componentId, message }) => app.reports.push(level + ' ' + code + ' ' + componentId + ': ' + message));
  processor.onAction(({ name }) => app.actions.push(name));
  const watch = () => new MutationObserver(records => {
    for (const { target } of records) {
      const note = (target instanceof Element ? target : target.parentElement)?.closest('.a2ui-error, .a2ui-hint');
      if (note && note.textContent) app.written.push((note.closest('.a2ui-button') ? 'button' : 'field') + (note.hasAttribute('aria-live') ? ' (read out)' : '') + ': ' + note.textContent);
    }
  }).observe(main, { subtree: true, childList: true, characterData: true });
  app.mount = messages => {
    renderSurfaces(processor, main);
    processor.processMessages(messages);
    processor.complete();
    watch();
  };
  // A page that arrived drawn. With \`wait\` it calls what docs/design/agent-ui/SSR.md section 4.2 says, and without it
  // the takeover alone.
  app.takeOver = async wait => {
    const arrived = [...main.querySelectorAll('*')];
    const { served } = wait ? await hydrateWhenReady(processor, main) : hydrateSurfaces(processor, main);
    watch();
    app.refusals = served.map(({ refusal }) => refusal ?? null);
    return { refusal: served[0].refusal ?? null, nodes: arrived.length, kept: arrived.filter(node => node.isConnected).length };
  };
  app.state = () => {
    const field = main.querySelector('.a2ui-text-field input');
    const text = selector => main.querySelector(selector)?.textContent.replaceAll('\\u200b', '') ?? '';
    return {
      wrong: field.getAttribute('aria-invalid'), problem: text('.a2ui-text-field .a2ui-error'), quiet: text('.a2ui-text-field .a2ui-hint:not([aria-live])'),
      disabled: main.querySelector('.a2ui-button').getAttribute('aria-disabled'), why: text('.a2ui-button .a2ui-error'),
      value: field.value, data: processor.surface('form')?.dataModel.get('/zip'),
    };
  };`;

const BASIC = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const ZIP = { '@call': 'regex', args: { value: { '@path': '/zip' }, pattern: '^[0-9]{5}$' } };
const RULE = [{ condition: ZIP, message: 'Five digits.' }];
/** A field and a button, each with the rule. */
const form = (zip: string, more: Body = {}): Body[] => [{ version: '1.0', createSurface: { surfaceId: 'form', catalogId: BASIC, dataModel: { zip }, components: [
  { id: 'root', component: 'Column', children: ['zip', 'go'] },
  { id: 'zip', component: 'TextField', label: 'ZIP', value: { '@path': '/zip' }, '@checks': RULE },
  { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } }, '@checks': RULE, ...more },
  { id: 'label', component: 'Text', text: 'Send' },
] } }];
/** A pattern that only a template names, with a line break before its bracket: what the message check does not see as a call. */
const TEMPLATE = { '@call': 'formatString', args: { value: "Bad: ${not(value: ${regex\n(value: ${/zip}, pattern: '^[0-9]{5}$')})}" } };
const templated = (zip: string): Body[] => [{ version: '1.0', createSurface: { surfaceId: 'form', catalogId: BASIC, dataModel: { zip }, components: [
  { id: 'root', component: 'Column', children: ['zip', 'said', 'go'] },
  { id: 'zip', component: 'TextField', label: 'ZIP', value: { '@path': '/zip' } },
  { id: 'said', component: 'Text', text: TEMPLATE },
  { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go', context: { said: TEMPLATE } } } },
  { id: 'label', component: 'Text', text: 'Send' },
] } }];
/** The same without a pattern: other rules, a date, and a text that has the name of the function in it. */
const PLAIN: Body[] = [{ version: '1.0', createSurface: { surfaceId: 'form', catalogId: BASIC, dataModel: { zip: 'ada@example.com' }, components: [
  { id: 'root', component: 'Column', children: ['zip', 'go', 'when', 'icon'] },
  { id: 'zip', component: 'TextField', label: 'ZIP', value: { '@path': '/zip' }, '@checks': [{ condition: { '@call': 'email', args: { value: { '@path': '/zip' } } } }, { condition: { '@call': 'required', args: { value: { '@path': '/zip' } } } }] },
  { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } }, '@checks': [{ condition: { '@call': 'length', args: { value: { '@path': '/zip' }, min: 3 } } }] },
  { id: 'label', component: 'Text', text: { '@call': 'formatString', args: { value: 'Send ${/regex}' } } },
  { id: 'when', component: 'Text', text: { '@call': 'formatDate', args: { value: '2026-12-25T10:00:00Z', format: 'yyyy' } } },
  { id: 'icon', component: 'Icon', name: 'check' },
] } }];

type Coming = 10 | 300 | 3_000 | 'never';
let files: Promise<Map<string, string>> | undefined;

test.describe('what reads a pattern', () => {
  test.beforeAll(assertBuilt);
  test.describe.configure({ timeout: 60_000 });

  /**
   * Opens the page with `surfaces` in its document, as a server writes them. The file with the matcher comes after
   * `coming` ms, or is not there. Gives the files that the page asked for after its own script, by the start of their names.
   */
  async function open(page: Page, coming: Coming, surfaces = '', policy = SERVER_POLICY, nonce = ''): Promise<string[]> {
    files ??= build({
      stdin: { contents: SCRIPT, resolveDir: resolve(import.meta.dirname, '..') }, bundle: true, splitting: true, write: false, outdir: '/app', entryNames: 'main', format: 'esm', target: 'es2022',
      conditions: ['production'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
    }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path.slice(path.lastIndexOf('/') + 1), text])));
    const built = await files;
    const asked: string[] = [];
    await page.route(`${HERE}/app/**`, async route => {
      const name = new URL(route.request().url()).pathname.replace('/app/', '');
      if (name === '') return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': policy }, body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>A2UI</title><body><main>${surfaces}</main><script type="module"${nonce && ` nonce="${nonce}"`} src="/app/main.js"></script>` });
      if (name !== 'main.js') asked.push(name.split('-')[0]!);
      if (name.startsWith('regex')) {
        if (coming === 'never') return route.fulfill({ status: 404, body: '' });
        await new Promise(resolve => setTimeout(resolve, coming));
      }
      return route.fulfill({ contentType: 'text/javascript', body: built.get(name) ?? '' }).catch(() => {});
    });
    await page.goto(`${HERE}/app/`);
    await page.waitForFunction(() => 'app' in globalThis);
    return asked;
  }
  const state = (page: Page): Promise<ReturnType<App['state']>> => page.evaluate(() => app.state());
  /** The HTML of these surfaces as a server writes it, with what it worked out of each rule. The first page of each test makes it. */
  const served = (page: Page, messages: Body[]): Promise<string> => page.evaluate(messages => rig.write(messages), messages);

  test('is in none of the files that a page loads first, and a page without a pattern never asks for it', async ({ page }) => {
    const built = await (await open(page, 10), files!);
    const first = [...built].filter(([name]) => !/^(?:regex|date|icons|catalog)-/.test(name)).map(([, text]) => text).join('');
    const later = [...built].find(([name]) => name.startsWith('regex-'))?.[1] ?? '';
    // What only the matcher has: the standard's words for a pattern that it refuses.
    for (const word of ['NESTED_QUANTIFIER', 'UNSUPPORTED_SYNTAX', 'refuses its pattern']) expect([word, first.includes(word), later.includes(word)]).toEqual([word, false, true]);
    // It is all of its file: nothing that it shares with the page is a second file for every page.
    expect(later).not.toMatch(/\bimport\b/);
    // What writes a date is such a file too, which a page asks for with its first date.
    const dates = [...built].find(([name]) => name.startsWith('date-'))?.[1] ?? '';
    expect(['dayPeriod', first.includes('dayPeriod'), dates.includes('dayPeriod')]).toEqual(['dayPeriod', false, true]);
    expect(dates).not.toMatch(/\bimport\b/);
    expect([...built.keys()].filter(name => name.startsWith('chunk'))).toEqual([]);

    const asked = await open(page, 10);
    await page.evaluate(messages => app.mount(messages), PLAIN);
    await expect(page.locator('[data-a2ui-id=when]')).toHaveText('2026');
    await page.getByLabel('ZIP').fill('ada');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect.poll(() => page.evaluate(() => app.actions)).toEqual(['go']);
    await expect(page.locator('svg path').last()).toHaveAttribute('d', /^M/);
    // The page has a date and an icon, and asks for what writes the one and draws the other.
    expect(asked).toEqual(['date', 'icons']);
  });

  test('is let in by the policy of a forma-server page, whose scripts carry a nonce', async ({ page, problems }) => {
    const nonce = 'test-nonce-value-0123456789';
    // `build_csp_header` of crates/forma-server/src/csp.rs.
    const policy = `default-src 'none'; script-src 'nonce-${nonce}' 'strict-dynamic' 'self'; style-src 'nonce-${nonce}' 'self'; style-src-attr 'unsafe-inline'; worker-src 'self'; object-src 'none'; connect-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; require-trusted-types-for 'script'; trusted-types forma forma-runtime`;
    const asked = await open(page, 10, '', policy, nonce);
    await page.evaluate(messages => app.mount(messages), form('1234'));
    await expect.poll(() => state(page)).toMatchObject({ disabled: 'true', why: 'Five digits.', problem: 'Five digits.' });
    expect([asked, problems, await page.evaluate(() => app.reports)]).toEqual([['regex'], [], []]);
  });

  for (const coming of [10, 3_000] as const) {
    test(`that comes after ${coming} ms: what a person types at once is kept, nothing is marked or said before the rule is known, and then it is said once`, async ({ page }) => {
      const asked = await open(page, coming);
      // In one turn, so that the file cannot be there: the page draws, and the person is in the field and types.
      const before = await page.evaluate(messages => {
        app.mount(messages);
        const field = document.querySelector<HTMLInputElement>('.a2ui-text-field input')!;
        field.focus();
        for (const text of ['1', '12', '123', '1234']) {
          field.value = text;
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return app.state();
      }, form(''));
      expect(before).toEqual({ wrong: null, problem: '', quiet: '', disabled: 'true', why: '', value: '1234', data: '1234' });
      // Typing is never talked over: when the rule is known its sentence stands there, and is read with the field.
      await expect.poll(() => state(page), { timeout: coming + 10_000 }).toEqual({ wrong: null, problem: '', quiet: 'Five digits.', disabled: 'true', why: 'Five digits.', value: '1234', data: '1234' });
      // The person goes on to the button: the field is marked, and the sentence is read out, once.
      await page.keyboard.press('Tab');
      await expect.poll(() => state(page)).toMatchObject({ wrong: 'true', problem: 'Five digits.', quiet: '' });
      await page.keyboard.press('Enter');
      expect(await page.evaluate(() => [app.actions, app.reports])).toEqual([[], []]);
      // They put it right, and may go on.
      await page.getByLabel('ZIP').press(LINE_END);
      await page.keyboard.type('5');
      await expect.poll(() => state(page)).toEqual({ wrong: null, problem: '', quiet: '', disabled: null, why: '', value: '12345', data: '12345' });
      await page.getByRole('button', { name: 'Send' }).click();
      expect(await page.evaluate(() => [app.actions, app.reports, app.written.filter(text => text.includes('(read out)'))])).toEqual([['go'], [], ['field (read out): Five digits.']]);
      expect(asked).toEqual(['regex']);
    });

    test(`that comes after ${coming} ms: a value that fits writes nothing anywhere, and the button is held back for that long and no longer`, async ({ page }) => {
      const asked = await open(page, coming);
      const before = await page.evaluate(messages => {
        app.mount(messages);
        document.querySelector<HTMLElement>('.a2ui-button')!.click();
        return [app.state(), app.actions];
      }, form('12345'));
      expect(before).toEqual([{ wrong: null, problem: '', quiet: '', disabled: 'true', why: '', value: '12345', data: '12345' }, []]);
      await expect.poll(() => state(page), { timeout: coming + 10_000 }).toMatchObject({ wrong: null, disabled: null });
      await page.getByRole('button', { name: 'Send' }).click();
      expect(await page.evaluate(() => [app.actions, app.reports, app.written])).toEqual([['go'], [], []]);
      // Two components, two rules, three presses, one request.
      expect(asked).toEqual(['regex']);
    });
  }

  test('that comes after 3 s: a person who types and leaves the field meanwhile hears the sentence once, when the rule is known', async ({ page }) => {
    await open(page, 3_000);
    await page.evaluate(messages => app.mount(messages), form(''));
    await page.getByLabel('ZIP').pressSequentially('1234');
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => [app.state(), app.written])).toEqual([{ wrong: null, problem: '', quiet: '', disabled: 'true', why: '', value: '1234', data: '1234' }, []]);
    await expect(page.getByRole('button', { name: 'Send' })).toBeFocused();
    await expect.poll(() => state(page), { timeout: 15_000 }).toMatchObject({ wrong: 'true', problem: 'Five digits.', quiet: '', disabled: 'true', why: 'Five digits.' });
    expect(await page.evaluate(() => app.written)).toEqual(['field (read out): Five digits.', 'button: Five digits.']);
  });

  test(`that is not there: each component reports it once, the button stays held back, and a person gets the rule's sentence or the words for a rule that could not run`, async ({ page, problems }) => {
    const asked = await open(page, 'never');
    await page.evaluate(messages => app.mount(messages), form('12345', { '@checks': [{ condition: ZIP }] }));
    const gone = ['error EXPRESSION_ERROR zip: Function "regex" could not be loaded.', 'error EXPRESSION_ERROR go: Function "regex" could not be loaded.'];
    await expect.poll(() => page.evaluate(() => app.reports)).toEqual(gone);
    expect(await state(page)).toEqual({ wrong: 'true', problem: 'Five digits.', quiet: '', disabled: 'true', why: 'This could not be checked.', value: '12345', data: '12345' });
    await page.getByLabel('ZIP').fill('54321');
    await page.getByRole('button', { name: 'Send' }).click({ force: true });
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => [app.actions, app.reports, app.state().disabled])).toEqual([[], gone, 'true']);
    expect(asked).toEqual(['regex']);
    // The browser says of the file what it says of every file that is not there.
    expect(problems.splice(0).filter(problem => !/404|Failed to load resource|Loading failed for the module/.test(problem))).toEqual([]);
  });

  for (const coming of [10, 3_000] as const) {
    test(`a page that arrived drawn asks for it before it takes over, and keeps every node and what was typed meanwhile, when it comes after ${coming} ms`, async ({ page }) => {
      const html = await served(page, form(''));
      // The server worked the rule out: the button is held back in the first HTML, with the reason.
      expect(html).toContain('aria-disabled="true"');
      expect(html).toContain('Five digits.');
      const asked = await open(page, coming, html);
      await page.getByLabel('ZIP').pressSequentially('123');
      const taking = page.evaluate(() => app.takeOver(true));
      // Until then the page is the server's: it can be read and typed in.
      await page.getByLabel('ZIP').pressSequentially('4');
      const taken = await taking;
      expect(taken).toEqual({ refusal: null, nodes: taken.kept, kept: taken.kept });
      expect(taken.nodes).toBeGreaterThan(10);
      await expect.poll(() => state(page)).toEqual({ wrong: null, problem: '', quiet: 'Five digits.', disabled: 'true', why: 'Five digits.', value: '1234', data: '1234' });
      await expect(page.getByLabel('ZIP')).toBeFocused();
      await page.keyboard.type('5');
      await page.getByRole('button', { name: 'Send' }).click();
      expect(await page.evaluate(() => [app.actions, app.reports, app.state().disabled])).toEqual([['go'], [], null]);
      expect(asked).toEqual(['regex']);
    });
  }

  for (const coming of [10, 3_000] as const) {
    test(`a page that arrived drawn waits for it too when only a template names the function, and nothing that a person has goes, when it comes after ${coming} ms`, async ({ page }) => {
      const html = await served(page, templated('1'));
      expect(html).toContain('Bad: true');
      const asked = await open(page, coming, html);
      await page.getByLabel('ZIP').press(LINE_END);
      await page.keyboard.type('234');
      await page.evaluate(() => {
        const said = document.querySelector('[data-a2ui-id=said]')!;
        new MutationObserver(() => app.written.push(said.textContent!)).observe(said, { subtree: true, childList: true, characterData: true });
      });
      const taken = await page.evaluate(() => app.takeOver(true));
      expect(taken).toEqual({ refusal: null, nodes: taken.kept, kept: taken.kept });
      expect(await state(page)).toMatchObject({ value: '1234', data: '1234' });
      await expect(page.getByLabel('ZIP')).toBeFocused();
      await page.keyboard.type('5');
      await expect(page.locator('[data-a2ui-id=said]')).toHaveText('Bad: false');
      // The first press goes out, and the text was never empty in between.
      await page.getByRole('button', { name: 'Send' }).click();
      expect(await page.evaluate(() => [app.actions, app.reports, app.written.filter(text => !text.startsWith('Bad: '))])).toEqual([['go'], [], []]);
      expect(asked).toEqual(['regex']);
    });
  }

  test('a page that arrived drawn with a value that fits never holds the button back, and a press goes out', async ({ page }) => {
    const asked = await open(page, 300, await served(page, form('12345')));
    await page.evaluate(() => {
      const button = document.querySelector('.a2ui-button')!;
      new MutationObserver(() => app.written.push(`aria-disabled ${button.getAttribute('aria-disabled')}`)).observe(button, { attributeFilter: ['aria-disabled'] });
    });
    expect(await page.evaluate(() => app.takeOver(true))).toMatchObject({ refusal: null });
    await page.getByRole('button', { name: 'Send' }).click();
    expect(await page.evaluate(() => [app.actions, app.reports, app.written])).toEqual([['go'], [], []]);
    expect(asked).toEqual(['regex']);
  });

  test('a page that arrived drawn and does not wait for it draws the surface itself, and shows the same when the rule is known', async ({ page, problems }) => {
    const asked = await open(page, 10, await served(page, form('')));
    const taken = await page.evaluate(() => app.takeOver(false));
    expect(taken.refusal).toBe('html');
    // Core says in the console why it took nothing over, as for every refusal.
    expect(problems.splice(0)).toEqual(['console: [forma] FORMA_E_HYDRATE_VALUE']);
    await expect.poll(() => state(page)).toEqual({ wrong: null, problem: '', quiet: 'Five digits.', disabled: 'true', why: 'Five digits.', value: '', data: '' });
    expect(await page.evaluate(() => app.reports)).toEqual([]);
    expect(asked).toEqual(['regex']);
  });

  test('a page that arrived drawn without a pattern takes over without it, and asks for nothing of a pattern', async ({ page }) => {
    const asked = await open(page, 'never', await served(page, PLAIN));
    // The same call: no surface names the function, so it waits for what writes the date of this one alone.
    const taken = await page.evaluate(() => app.takeOver(true));
    expect(taken).toEqual({ refusal: null, nodes: taken.kept, kept: taken.kept });
    await expect(page.locator('[data-a2ui-id=when]')).toHaveText('2026');
    await expect(page.locator('svg path').last()).toHaveAttribute('d', /^M/);
    expect(asked).toEqual(['date', 'icons']);
  });

  test('a page that arrived drawn with one block that nests too deep refuses that frame alone, asks for nothing on its account, and takes the others over', async ({ page }) => {
    const [plain, ruled] = [await served(page, PLAIN), await served(page, form('12345'))];
    // As in Firefox and WebKit, where a deep value is too much for `JSON.stringify`. Chrome writes one of any depth.
    await page.addInitScript(() => {
      const { stringify } = JSON;
      JSON.stringify = ((...of: Parameters<typeof stringify>) => {
        let layer: unknown[] = [of[0]];
        for (let depth = 0; layer.length > 0; depth += 1) {
          if (depth > 1_000) throw new RangeError('Maximum call stack size exceeded.');
          layer = layer.flatMap(value => (typeof value === 'object' && value !== null ? Object.values(value) : []));
        }
        return stringify(...of);
      }) as typeof stringify;
    });
    const deep = `${'['.repeat(5_000)}${JSON.stringify(ZIP)}${']'.repeat(5_000)}`;
    const frame = `<section class="a2ui-surface" data-a2ui-surface="deep"><p class="a2ui-surface-label">A2UI</p><div class="a2ui-surface-content"></div><script type="application/json">{"v":1,"messages":[{"version":"1.0","createSurface":{"surfaceId":"deep","catalogId":"${BASIC}","dataModel":${deep}}}]}</script></section>`;
    for (const [html, files] of [[plain, ['date', 'icons']], [ruled, ['regex']]] as const) {
      const asked = await open(page, 10, frame + html);
      await page.evaluate(() => app.takeOver(true));
      expect(await page.evaluate(() => app.refusals)).toEqual(['messages', null]);
      await page.getByRole('button', { name: 'Send' }).click();
      expect(await page.evaluate(() => app.actions)).toEqual(['go']);
      expect(asked).toEqual(files);
    }
  });

  test('a page that arrived drawn, when the file is not there: the button stays held back with the sentence that the server wrote, and it is reported once', async ({ page, problems }) => {
    const asked = await open(page, 'never', await served(page, form('')));
    const taken = await page.evaluate(() => app.takeOver(true));
    // The rule could not run in the page, and says what the server said of it: the rule's own sentence.
    expect(taken).toEqual({ refusal: null, nodes: taken.kept, kept: taken.kept });
    await expect.poll(() => page.evaluate(() => app.reports.toSorted())).toEqual(['error EXPRESSION_ERROR go: Function "regex" could not be loaded.', 'error EXPRESSION_ERROR zip: Function "regex" could not be loaded.']);
    expect(await state(page)).toMatchObject({ disabled: 'true', why: 'Five digits.', quiet: 'Five digits.' });
    expect(asked).toEqual(['regex']);
    expect(problems.splice(0).filter(problem => !/404|Failed to load resource|Loading failed for the module/.test(problem))).toEqual([]);
  });
});
