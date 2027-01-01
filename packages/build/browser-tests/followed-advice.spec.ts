// Two refusals whose words are written into an application, word for word, and what a person then sees: the order of
// the layers (BUILD-828, FORMA-655), and a text of a catalog's component that may be missing (BUILD-615, FORMA-665).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { build } from '../dist/index.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
let app = '';
const write = (file: string, text: string): string => { mkdirSync(dirname(join(app, file)), { recursive: true }); writeFileSync(join(app, file), text); return join(app, file); };
const edit = (file: string, from: string, to: string): void => {
  const text = readFileSync(join(app, file), 'utf8');
  expect(text.split(from), from).toHaveLength(2);
  write(file, text.replace(from, () => to));
};
test.beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), 'forma-advice-browser-'));
  write('package.json', '{"type":"module"}');
  mkdirSync(join(app, 'node_modules/@getforma'), { recursive: true });
  // The packages of this repository as they are built.
  for (const name of ['core', 'a2ui', 'ag-ui']) symlinkSync(join(root, 'packages', name), join(app, 'node_modules/@getforma', name), 'junction');
});
test.afterEach(() => rmSync(app, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

test('the button of a surface beside a reset in a layer has its edge with the lines of the warning, and none without', async ({ page }) => {
  const config = {
    app: 'demo', outputDir: join(app, 'dist'), entryPoints: [{ entry: write('src/app.ts', "import '@getforma/a2ui/basic.css';\n"), outfile: 'app.js', ssr: false }],
    cssEntries: [{ input: write('src/styles/app.css', '@layer base { *, ::before, ::after { margin: 0; padding: 0; border: 0 solid; } button { border-radius: 0; } }\n@layer utilities { .p-4 { padding: 1rem; } }\n'), outfile: 'app.css' }],
    routes: { '/': { js: ['app'], css: ['app'] } },
  };
  const edge = async (): Promise<{ said: string[]; look: string[] }> => {
    const { manifest, warnings } = await build(config);
    const sheets = manifest.routes['/']!.css.map(file => `<style>${readFileSync(join(app, 'dist', file), 'utf8')}</style>`);
    await page.setContent(`${sheets.join('')}<div class="a2ui-surface"><button class="a2ui-button">Send</button></div>`);
    const look = await page.locator('button').evaluate(element => { const { borderTopWidth, paddingLeft, borderTopLeftRadius } = getComputedStyle(element); return [borderTopWidth, paddingLeft, borderTopLeftRadius]; });
    return { said: warnings.filter(warning => warning.startsWith('BUILD-828')), look };
  };
  const { said, look } = await edge();
  expect(said).toHaveLength(1);
  expect(look).toEqual(['0px', '0px', '0px']);
  const { order, before, line } = /write into \S*layers\.css:\n {6}(?<order>@layer .+;)\n {3}and in \S+app\.ts, before the line that imports '(?<before>.+)':\n {6}(?<line>import .+;)\n/.exec(said[0]!)!.groups!;
  write('src/layers.css', `${order}\n`);
  edit('src/app.ts', `import '${before}';\n`, `${line}\nimport '${before}';\n`);
  expect(await edge()).toEqual({ said: [], look: ['1px', '16px', '8px'] });
});

/** Draws the component with these settings in a page of its own, as the guide on tests does. */
async function goal(page: Page, settings: object): Promise<string> {
  write('src/page.ts', `import { basicCatalog } from '@getforma/a2ui/basic';
import { drawSurface } from '@getforma/a2ui/testing';
import { catalog } from './club/generated/page';
void drawSurface([catalog, basicCatalog], { components: [${JSON.stringify({ id: 'root', component: 'Goal', label: 'A new roof', raised: 1250, target: 5000, ...settings })}] }).then(screen => { document.title = 'drawn'; (window as any).reports = screen.reports(); });
`);
  const { manifest } = await build({ app: 'demo', outputDir: join(app, 'dist'), catalogs: [join(app, 'src/club/catalog.ts')], entryPoints: [{ entry: join(app, 'src/page.ts'), outfile: 'page.js', ssr: false }], routes: { '/': { js: ['page'], css: [], canvas: true } } });
  await page.setContent('<!doctype html><title></title><body></body>');
  await page.addScriptTag({ type: 'module', content: readFileSync(join(app, 'dist', manifest.routes['/']!.js[0]!), 'utf8') });
  await expect(page).toHaveTitle('drawn');
  expect(await page.evaluate(() => (window as unknown as { reports: unknown[] }).reports)).toEqual([]);
  return (await page.locator('.goal-thanks').allTextContents()).join('|');
}

test('the optional text of the guide, with the lines of the refusal: it is shown, and nothing where there is none', async ({ page }) => {
  for (const file of ['catalog.ts', 'Goal.tsx']) write(`src/club/${file}`, readFileSync(join(root, 'e2e/agent-ui/guides/components/src/catalogs/club', file), 'utf8').replaceAll('\r\n', '\n'));
  edit('src/club/catalog.ts', '    note: [', "    thanks: [optional(string), 'A line of thanks.'],\n    note: [");
  edit('src/club/Goal.tsx', '      {props.note}\n', '      {createShow(() => props.thanks, () => <p class="goal-thanks">{() => props.thanks}</p> as HTMLElement)}\n');
  const served = () => build({ app: 'demo', ssr: true, outputDir: join(app, 'served'), catalogs: [join(app, 'src/club/catalog.ts')], entryPoints: [], routes: {} });
  const refusal: string = await served().then(() => '', (error: Error) => error.message);
  expect(refusal).toContain('BUILD-615');
  const [, declared, worked, now, written] = /give Goal `derive: \{ (.+?) \}`.+?`export const derive: GoalDerive = \{ (.+?) \};`.+?Then write `(.+?)` here in place of `(.+?)`\./.exec(refusal)!;
  edit('src/club/catalog.ts', 'filled: inPage(0) }', `filled: inPage(0), ${declared} }`);
  edit('src/club/Goal.tsx', '/ target),\n};', `/ target),\n  ${worked},\n};`);
  edit('src/club/Goal.tsx', `createShow(() => ${written},`, `createShow(() => ${now},`);
  expect(Object.values((await served()).manifest.catalogs!)[0]!.views).toHaveProperty('Goal');
  expect(await goal(page, { thanks: 'Every gift is on the board.' })).toBe('Every gift is on the board.');
  expect(await goal(page, {})).toBe('');
});
